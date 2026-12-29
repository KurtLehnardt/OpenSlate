#if compiler(>=6.4) && canImport(FoundationModels)
import Foundation
import FoundationModels

/// The one request of `OnDeviceModel`: the form of a recipe, the room for it, and what can go wrong.
@available(iOS 26.0, macOS 26.0, *)
extension OnDeviceModel {
  static func state(of availability: SystemLanguageModel.Availability) -> State {
    switch availability {
    case .available: return .available
    case .unavailable(.deviceNotEligible): return .notEligible
    case .unavailable(.appleIntelligenceNotEnabled): return .notEnabled
    case .unavailable(.modelNotReady): return .notReady
    // A reason that a later system adds. Nobody can be told what to do about it.
    default: return .notEligible
    }
  }

  /// Never throws, and never hands on the text of an error.
  static func recipe(instructions: String, prompt: String) async -> Outcome {
    let model = SystemLanguageModel.default
    guard model.isAvailable else { return .failure(.notAvailable) }
    do {
      let schema = try recipeSchema()
      let room = try await model.contextSize - tokens(model, instructions, prompt, schema)
      guard room >= leastAnswer else { return .failure(.tooLong) }
      let session = LanguageModelSession(model: model, instructions: instructions)
      let options = GenerationOptions(maximumResponseTokens: min(room, mostAnswer))
      let answer = try await session.respond(to: prompt, schema: schema, options: options).content
      // At its limit the model stops in the middle of the recipe without an error, and `isComplete` is true all the
      // same. Only the last property, `end`, shows that the recipe was finished: lib/ai/apple.ts asks for it.
      return answer.isComplete ? .answer(answer.jsonString) : .failure(.invalid)
    } catch {
      return .failure(failure(for: error))
    }
  }

  /// The names and descriptions are read by the model. The order is the order in which it writes.
  private static func recipeSchema() throws -> GenerationSchema {
    let text = DynamicGenerationSchema(type: String.self)
    let ingredient = DynamicGenerationSchema(name: "Ingredient", properties: [
      .init(name: "amount", description: "For all servings, such as 2 or 1/2. Empty for salt and pepper", schema: text),
      .init(name: "unit", description: "cups, tbsp, tsp, pounds, cloves, cans. Empty when the food is counted, such as 4 eggs", schema: text),
      .init(name: "item", description: "The name of the food only", schema: text),
    ])
    let recipe = DynamicGenerationSchema(name: "Recipe", properties: [
      .init(name: "title", description: "The name of the dish", schema: text),
      .init(name: "description", description: "One short sentence", schema: text),
      .init(name: "servings", schema: DynamicGenerationSchema(type: Int.self, guides: [.range(1...12)])),
      .init(name: "ingredients", description: "Every food that a step uses, also oil, salt and spices", schema: DynamicGenerationSchema(
        arrayOf: DynamicGenerationSchema(referenceTo: "Ingredient"), minimumElements: 3, maximumElements: 15)),
      .init(name: "steps", description: "Full sentences with the heat, the minutes and how to see that it is done", schema: DynamicGenerationSchema(
        arrayOf: text, minimumElements: 4, maximumElements: 10)),
      // Stays last, because the model writes in this order. An answer that was cut does not have it.
      .init(name: "end", schema: DynamicGenerationSchema(name: "End", anyOf: ["end"])),
    ])
    return try GenerationSchema(root: recipe, dependencies: [ingredient])
  }

  /// What the question takes of the context. Before iOS 26.4 nobody counts, so three letters are one token: a
  /// little more than Apple gives for English.
  private static func tokens(_ model: SystemLanguageModel, _ instructions: String, _ prompt: String, _ schema: GenerationSchema) async throws -> Int {
    if #available(iOS 26.4, macOS 26.4, *) {
      let asked = try await model.tokenCount(for: Instructions(instructions)) + model.tokenCount(for: prompt)
      return try await asked + model.tokenCount(for: schema)
    }
    return (instructions.count + prompt.count + schema.debugDescription.count) / 3
  }

  /// Which kind of error it was, and nothing else of it. iOS 27 has new types; the older ones come from iOS 26.
  private static func failure(for error: Error) -> Failure {
    if error is CancellationError { return .cancelled }
    if #available(iOS 27.0, macOS 27.0, *) {
      if let error = error as? LanguageModelError {
        switch error {
        case .contextSizeExceeded: return .tooLong
        case .guardrailViolation, .refusal: return .refused
        case .unsupportedLanguageOrLocale: return .language
        case .rateLimited: return .busy
        case .timeout: return .timeout
        default: return .failed
        }
      }
      if error is SystemLanguageModel.Error { return .notAvailable }
      if error is LanguageModelSession.Error { return .busy }
      if error is GeneratedContent.ParsingError { return .invalid }
    }
    guard let error = error as? LanguageModelSession.GenerationError else { return .failed }
    switch error {
    case .exceededContextWindowSize: return .tooLong
    case .guardrailViolation, .refusal: return .refused
    case .unsupportedLanguageOrLocale: return .language
    case .rateLimited, .concurrentRequests: return .busy
    case .assetsUnavailable: return .notAvailable
    case .decodingFailure: return .invalid
    default: return .failed
    }
  }
}
#endif
