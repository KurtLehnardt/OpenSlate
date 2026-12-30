import AppIntents
import OpenSlateCommands
import UIKit

/// Proves that an intent starts the app's JavaScript without a screen and gets an answer back (issue #556).
/// Only a build with OPENSLATE_TEST_INTENT=1 contains this file (modules/openslate-commands/app.plugin.js).
///
/// Shortcuts lists it as "OpenSlate start test". The answer says the word that JavaScript returned, how
/// long that took, and in which state the app was.
@available(iOS 17.0, *)
struct OpenSlateTestIntent: AppIntent {
  static let title: LocalizedStringResource = "OpenSlate start test"
  static let description = IntentDescription("Asks OpenSlate for a test word and measures the time.")
  static let openAppWhenRun = false
  static let authenticationPolicy = IntentAuthenticationPolicy.alwaysAllowed

  /// "word", or "throw" and "late" to test a failure and an answer after the time limit.
  @Parameter(title: "Question", default: "word")
  var question: String

  @MainActor
  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let asked = Date()
    let app = UIApplication.shared
    let delegate = app.delegate as? AppDelegate
    let scene = app.connectedScenes.isEmpty ? "no scene" : "scene in background"
    let screen = app.applicationState == .active ? "app open" : "\(delegate?.window == nil ? "no view" : "app in background"), \(scene)"
    let locked = app.isProtectedDataAvailable ? "unlocked" : "locked"
    let cold = delegate?.startReactHost() ?? false

    let outcome = await CommandBridge.shared.ask("test.\(question)", limit: question == "late" ? 2 : 25)

    let answer: String
    switch outcome {
    case .answered(let word): answer = word
    case .failed(let code): answer = "failed (\(code))"
    case .timedOut: answer = "no answer in time"
    }
    var parts = [answer, "\(Self.milliseconds(since: asked)) ms", cold ? "cold start" : "warm", screen, locked]
    if cold, let launched = Self.processStart() {
      parts.append("\(Self.milliseconds(since: launched)) ms since the app process began")
    }
    let text = parts.joined(separator: ", ")
    return .result(value: text, dialog: "\(text)")
  }

  private static func milliseconds(since date: Date) -> Int {
    Int(Date().timeIntervalSince(date) * 1000)
  }

  /// When iOS created the process, which is before any code of the app runs.
  private static func processStart() -> Date? {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    guard sysctl(&name, UInt32(name.count), &info, &size, nil, 0) == 0 else { return nil }
    let start = info.kp_proc.p_starttime
    return Date(timeIntervalSince1970: Double(start.tv_sec) + Double(start.tv_usec) / 1_000_000)
  }
}
