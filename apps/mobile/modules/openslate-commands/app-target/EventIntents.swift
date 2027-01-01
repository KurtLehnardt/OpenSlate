import AppIntents
import OpenSlateCommands
import UIKit

/// Adds an event after it was read back and a person said yes (issue #562). The conversation is SpokenEvent of the module.
/// Here is only how Siri asks.
@available(iOS 17.0, *)
struct AddEventIntent: AppIntent {
  static let title: LocalizedStringResource = "Add an Event"
  static let description = IntentDescription("Adds an event to your calendar in OpenSlate, after reading it back to you.")
  static let openAppWhenRun = false
  static let authenticationPolicy = IntentAuthenticationPolicy.alwaysAllowed

  /// It runs without a screen. Only "Change it" brings the app to the front.
  @available(iOS 26.0, *)
  static var supportedModes: IntentModes { [.background, .foreground(.dynamic)] }

  /// Without a value, which is always so for a phrase said to Siri, iOS asks for it.
  @Parameter(title: "What and when", description: "The name of one event with its day and time, such as dentist tomorrow at three.", requestValueDialog: "What and when?")
  var event: String

  static var parameterSummary: some ParameterSummary {
    Summary("Add \(\.$event) to the calendar")
  }

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let person = SpokenEvent.Person(
      tell: { try await $event.requestValue("\($0)") },
      decide: { try await decide($0) },
      open: { try await open() }
    )
    let sentence = await SpokenEvent.add(event, asking: person, start: { _ = (UIApplication.shared.delegate as? AppDelegate)?.startReactHost() })
    return .result(dialog: "\(sentence)")
  }

  /// "Change it" needs a choice of three, which iOS has from 26 on. Before, Siri asks for a yes or a no.
  @MainActor
  private func decide(_ sentence: String) async throws -> SpokenEvent.Reply {
    guard #available(iOS 26.0, *) else {
      return try await $event.requestConfirmation(for: event, dialog: "\(sentence)") ? .yes : .no
    }
    let yes = IntentChoiceOption(title: "Yes"), change = IntentChoiceOption(title: "Change it"), no = IntentChoiceOption(title: "No", style: .cancel)
    switch try await requestChoice(between: [yes, change, no], dialog: "\(sentence)") {
    case yes: return .yes
    case change: return .change
    case no: return .no
    // Should iOS ever give back something else, the event is not lost: the card in the app asks.
    default: return .unclear
    }
  }

  @MainActor
  private func open() async throws {
    guard #available(iOS 26.0, *) else { throw CancellationError() }
    try await continueInForeground(alwaysConfirm: false)
  }
}
