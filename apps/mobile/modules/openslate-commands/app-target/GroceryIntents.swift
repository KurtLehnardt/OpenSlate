import AppIntents
import OpenSlateCommands
import UIKit

/// Adds to the grocery list by voice, in the Shortcuts app and in an own shortcut (issue #560). It decides nothing: the
/// command layer (lib/commands) does the work and writes the sentence that is said.
@available(iOS 17.0, *)
struct AddGroceriesIntent: AppIntent {
  static let title: LocalizedStringResource = "Add to Groceries"
  static let description = IntentDescription("Adds items to your grocery list in OpenSlate.")
  static let openAppWhenRun = false
  static let authenticationPolicy = IntentAuthenticationPolicy.alwaysAllowed

  /// Without a value, which is always so for a phrase said to Siri, iOS asks for it.
  @Parameter(title: "Items", description: "One thing to buy, or several in one sentence, such as milk, eggs and bread.", requestValueDialog: "What should I add?")
  var items: String

  static var parameterSummary: some ParameterSummary {
    Summary("Add \(\.$items) to Groceries")
  }

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let sentence = await said(SpokenCommand("grocery.add", ["items": items], adds: true))
    return .result(dialog: "\(sentence)")
  }
}

/// Says what is on the grocery list. The sentence is also the result, so that a shortcut can use it.
@available(iOS 17.0, *)
struct ReadGroceriesIntent: AppIntent {
  static let title: LocalizedStringResource = "Read Groceries"
  static let description = IntentDescription("Says what is on your grocery list in OpenSlate.")
  static let openAppWhenRun = false
  static let authenticationPolicy = IntentAuthenticationPolicy.alwaysAllowed

  @MainActor
  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let sentence = await said(SpokenCommand("grocery.read", adds: false))
    return .result(value: sentence, dialog: "\(sentence)")
  }
}

/// Runs the command, after starting JavaScript when iOS started the app for it.
@MainActor
func said(_ command: SpokenCommand) async -> String {
  await command.answer(start: { _ = (UIApplication.shared.delegate as? AppDelegate)?.startReactHost() })
}
