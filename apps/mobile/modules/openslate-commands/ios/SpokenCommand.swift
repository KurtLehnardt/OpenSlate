import Foundation

#if canImport(UIKit)
  import UIKit
#endif

/// One command from an App Intent to the command layer (lib/commands), with its answer in words. An intent collects the
/// values, calls `answer` and says what comes back. It decides nothing itself.
public struct SpokenCommand {
  /// The longest time that a person waits, a start of the app included. iOS ends an intent after 30 seconds.
  /// Measured in the simulator: 1.2 to 1.6 seconds for a start (issue #556).
  public static let limit: TimeInterval = 10

  public enum Source: String { case siri, shortcuts, widget, app }

  /// Only for what JavaScript cannot say itself, because it did not answer. Everything else is said by the command layer.
  enum Say {
    /// The same words as SAY.saved in lib/commands/sentences.ts.
    static let saved = "I saved that. OpenSlate will add it when it opens next."
    /// SAY.savedToAsk: for an event without a yes, which is not added when the app opens. A person is asked then.
    static let savedToAsk = "I saved that. OpenSlate will ask you about it when it opens next."
    static let noAnswer = "OpenSlate didn't answer. Nothing was changed."
    static let unsure = "I'm not sure that worked. Please check in OpenSlate."
    static let locked = "Please unlock your device once, then ask again."
  }

  let id = UUID().uuidString
  let kind: String
  let values: [String: Any]
  let adds: Bool
  let source: Source

  /// `kind` and `values` are a Command of lib/commands/types.ts. `adds` is true for what only adds something: such a
  /// command is saved first, and is done later when it cannot be done now.
  public init(_ kind: String, _ values: [String: Any] = [:], adds: Bool, source: Source = .siri) {
    self.kind = kind
    self.values = values
    self.adds = adds
    self.source = source
  }

  /// Something that a person has to confirm and has not confirmed yet (lib/commands/rules.ts, `confirm`).
  private var asks: Bool { kind == "event.add" && !(values["confirmed"] is String) }

  /// The Envelope of lib/commands/types.ts, as JSON.
  func envelope(locked: Bool?, now: Date = Date()) -> String? {
    var command = values
    command["kind"] = kind
    let envelope: [String: Any] = [
      "version": 1,
      "id": id,
      "command": command,
      "createdAt": ISO8601DateFormatter().string(from: now),
      "timeZone": TimeZone.current.identifier,
      "source": source.rawValue,
      "locked": locked.map { $0 as Any } ?? NSNull(),
      "voiceOnly": NSNull(),
    ]
    guard JSONSerialization.isValidJSONObject(envelope), let data = try? JSONSerialization.data(withJSONObject: envelope) else { return nil }
    return String(data: data, encoding: .utf8)
  }

  /// `start` starts JavaScript when it does not run yet (AppDelegate.startReactHost).
  @MainActor
  public func answer(limit: TimeInterval = SpokenCommand.limit, start: @MainActor () -> Void) async -> String {
    var locked: Bool?
    #if canImport(UIKit)
      locked = !UIApplication.shared.isProtectedDataAvailable
    #endif
    return await answer(on: .shared, locked: locked, limit: limit, start: start)
  }

  @MainActor
  func answer(on bridge: CommandBridge, locked: Bool?, limit: TimeInterval, start: @MainActor () -> Void) async -> String {
    // JavaScript is not even started then: it would find a database that it cannot open.
    guard bridge.queue.isReadable() else { return Say.locked }
    guard let envelope = envelope(locked: locked) else { return Say.noAnswer }
    // In this order: a pass over the queue that finds the file must also find that it is in the hands of this run.
    let request = bridge.begin(id, payload: envelope)
    if adds { _ = bridge.queue.add(id, envelope) }
    start()
    switch await bridge.ask(request, limit: limit) {
    case .answered(let sentence): return sentence
    case .unsure: return Say.unsure
    case .timedOut(let saved), .failed(_, let saved): return !saved ? Say.noAnswer : asks ? Say.savedToAsk : Say.saved
    }
  }
}
