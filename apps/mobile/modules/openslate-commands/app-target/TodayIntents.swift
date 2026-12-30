import AppIntents
import OpenSlateCommands

/// Says what is on today, as the Today screen shows it (issue #562). Whether a locked device may say it is decided by the
/// command layer: the setting "Say calendar and meals out loud" (lib/commands/rules.ts). So the intent itself is allowed on
/// a locked device, and a person hears why there is no answer.
@available(iOS 17.0, *)
struct ReadTodayIntent: AppIntent {
  static let title: LocalizedStringResource = "What's on Today"
  static let description = IntentDescription("Says what is on your calendar in OpenSlate today.")
  static let openAppWhenRun = false
  static let authenticationPolicy = IntentAuthenticationPolicy.alwaysAllowed

  @MainActor
  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let sentence = await said(SpokenCommand("agenda.read", adds: false))
    return .result(value: sentence, dialog: "\(sentence)")
  }
}

/// Says what is for dinner today. The same rule for a locked device as above.
@available(iOS 17.0, *)
struct ReadDinnerIntent: AppIntent {
  static let title: LocalizedStringResource = "What's for Dinner"
  static let description = IntentDescription("Says what is planned for dinner in OpenSlate today.")
  static let openAppWhenRun = false
  static let authenticationPolicy = IntentAuthenticationPolicy.alwaysAllowed

  @MainActor
  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let sentence = await said(SpokenCommand("dinner.read", adds: false))
    return .result(value: sentence, dialog: "\(sentence)")
  }
}
