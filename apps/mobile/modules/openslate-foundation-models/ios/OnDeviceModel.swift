import Foundation
#if compiler(>=6.4) && canImport(FoundationModels)
import FoundationModels
#endif

/// Asks Apple's language model on this device for a recipe.
///
/// What `on-device.test.ts` checks in this source:
/// - Only `SystemLanguageModel.default` is used, which runs on the device. Private Cloud Compute, Apple's
///   model on a server, is never named.
/// - Nothing is logged, stored or sent, and an error leaves this file as a code. Apple's error texts can
///   hold words of the request, so nobody reads them.
/// - Every use of the framework is behind a check of the system version. The app also starts on iPadOS 17.
///
/// Everything runs on `queue`, which is why it may call itself Sendable.
/// One request at a time. A request ends with its answer, on `cancel`, at the time limit and when the module goes.
/// It does not know what the family may eat: the check in TypeScript decides about every answer.
final class OnDeviceModel: @unchecked Sendable {
  /// The raw values are what JavaScript reads.
  enum State: String {
    case available
    case unsupported
    case notEligible
    case notEnabled
    case notReady
  }

  enum Failure: String {
    case busy
    case cancelled
    case timeout
    case tooLong
    case refused
    case language
    case notAvailable
    case invalid
    case failed
  }

  enum Outcome {
    /// The answer as JSON in the form of the schema.
    case answer(String)
    case failure(Failure)
  }

  struct Status {
    let state: State
    /// The model knows the language this app runs in.
    var language = false
    /// Tokens for the question and the answer together.
    var contextSize = 0
    /// Apple's name of the model, for the measurement.
    var variant: String?
  }

  private final class Request: @unchecked Sendable {
    let id: Int
    var task: Task<Void, Never>?
    /// Nil once somebody has been told the outcome. An answer after that is late and is dropped.
    var done: ((Outcome) -> Void)?

    init(id: Int, done: @escaping (Outcome) -> Void) {
      self.id = id
      self.done = done
    }
  }

  let queue = DispatchQueue(label: "com.openslate.foundation-models", qos: .userInitiated)
  /// The request the model works on. After a cancel it stays here until the model has really stopped.
  private var current: Request?

  /// The least room for an answer that makes a request worth while, and the most an answer may take.
  static let leastAnswer = 900
  static let mostAnswer = 1800

  // MARK: - What this device can do

  /// Call on `queue`.
  func status() -> Status {
    #if compiler(>=6.4) && canImport(FoundationModels)
    if #available(iOS 26.0, macOS 26.0, *) {
      let model = SystemLanguageModel.default
      let state = Self.state(of: model.availability)
      guard state == .available else { return Status(state: state) }
      var variant: String?
      if #available(iOS 27.0, macOS 27.0, *) { variant = model.variant.displayName }
      return Status(state: state, language: model.supportsLocale(), contextSize: model.contextSize, variant: variant)
    }
    #endif
    return Status(state: .unsupported)
  }

  // MARK: - Requests

  /// Call on `queue`. `done` is called once, on `queue`.
  func writeRecipe(id: Int, instructions: String, prompt: String, limit: TimeInterval, done: @escaping (Outcome) -> Void) {
    dispatchPrecondition(condition: .onQueue(queue))
    guard current == nil else { return done(.failure(.busy)) }
    #if compiler(>=6.4) && canImport(FoundationModels)
    if #available(iOS 26.0, macOS 26.0, *) {
      let request = Request(id: id, done: done)
      current = request
      request.task = Task { [weak self] in
        let outcome = await Self.recipe(instructions: instructions, prompt: prompt)
        self?.queue.async { [weak self] in
          self?.settle(request, outcome)
          if self?.current === request { self?.current = nil }
        }
      }
      queue.asyncAfter(deadline: .now() + limit) { [weak self] in self?.stop(request, .timeout) }
      return
    }
    #endif
    done(.failure(.notAvailable))
  }

  /// Nobody wants the answer any more. The outcome is told at once.
  func cancel(id: Int) {
    dispatchPrecondition(condition: .onQueue(queue))
    if let request = current, request.id == id { stop(request, .cancelled) }
  }

  func cancelAll() {
    dispatchPrecondition(condition: .onQueue(queue))
    if let request = current { stop(request, .cancelled) }
  }

  private func stop(_ request: Request, _ failure: Failure) {
    guard request.done != nil else { return }
    request.task?.cancel()
    settle(request, .failure(failure))
  }

  private func settle(_ request: Request, _ outcome: Outcome) {
    let done = request.done
    request.done = nil
    done?(outcome)
  }
}
