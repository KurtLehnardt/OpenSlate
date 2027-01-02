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
    /// After a no.
    static let notAdded = "OK, I didn't add it."
    /// "Change it" where the app cannot be opened, as from a HomePod. The card in the app has a button for it.
    static let openToChange = "Please open OpenSlate to change it."
    static let opened = "Here it is."
  }

  /// The same in every step of a conversation, and so is the time: "tomorrow" is the day after the one when it was said.
  public private(set) var id = UUID().uuidString
  let createdAt = Date()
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

  /// The same wish again. Siri AI may repeat a request after an error, and "saved for later" is one for it. While a command
  /// with the same words still waits, this one takes its id, so that the command layer writes once. Without one, or when
  /// that one is done, this is a wish of its own.
  public func orWaiting() -> SpokenCommand { orWaiting(in: CommandBridge.shared.queue) }

  func orWaiting(in queue: CommandQueue) -> SpokenCommand {
    guard let waiting = queue.waiting(where: isSaid(in:)) else { return self }
    var same = self
    same.id = waiting
    return same
  }

  /// Whether an envelope holds this kind of command with the same words, apart from capitals and spaces around them.
  private func isSaid(in envelope: String) -> Bool {
    guard let fields = try? JSONSerialization.jsonObject(with: Data(envelope.utf8)) as? [String: Any], var command = fields["command"] as? [String: Any],
      command.removeValue(forKey: "kind") as? String == kind, command.count == values.count
    else { return false }
    func plain(_ value: Any?) -> String? { (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    return values.allSatisfy { key, value in plain(value).map { $0 == plain(command[key]) } ?? false }
  }

  /// The Envelope of lib/commands/types.ts, as JSON. `more` are values of this step.
  func envelope(locked: Bool?, with more: [String: Any] = [:]) -> String? {
    var command = values.merging(more) { _, new in new }
    command["kind"] = kind
    let envelope: [String: Any] = [
      "version": 1,
      "id": id,
      "command": command,
      "createdAt": ISO8601DateFormatter().string(from: createdAt),
      "timeZone": TimeZone.current.identifier,
      "source": source.rawValue,
      "locked": locked.map { $0 as Any } ?? NSNull(),
      "voiceOnly": NSNull(),
    ]
    guard JSONSerialization.isValidJSONObject(envelope), let data = try? JSONSerialization.data(withJSONObject: envelope) else { return nil }
    return String(data: data, encoding: .utf8)
  }

  /// Whether this device is locked. iOS tells it by the files that it protects while the device is locked. Nil when that
  /// is not known, which the command layer takes for locked (placeOf in lib/commands/rules.ts).
  @MainActor
  static func isLocked() -> Bool? {
    #if canImport(UIKit)
      return !UIApplication.shared.isProtectedDataAvailable
    #else
      return nil
    #endif
  }

  /// `start` starts JavaScript when it does not run yet (AppDelegate.startReactHost).
  @MainActor
  public func answer(limit: TimeInterval = SpokenCommand.limit, start: @MainActor () -> Void) async -> String {
    await answer(on: .shared, locked: Self.isLocked(), limit: limit, start: start)
  }

  @MainActor
  func answer(on bridge: CommandBridge, locked: Bool?, limit: TimeInterval, start: @MainActor () -> Void) async -> String {
    await end(on: bridge, locked: locked, limit: limit, start: start).sentence
  }

  /// The sentence, and whether the command is done. What waits in the queue is not done, and neither is what nobody knows.
  public struct Ending: Equatable, Sendable {
    public let sentence: String
    public let done: Bool
  }

  /// For an intent that has to give back what it added, and not only a sentence.
  @MainActor
  public func end(limit: TimeInterval = SpokenCommand.limit, start: @MainActor () -> Void) async -> Ending {
    await end(on: .shared, locked: Self.isLocked(), limit: limit, start: start)
  }

  @MainActor
  func end(on bridge: CommandBridge, locked: Bool?, limit: TimeInterval, start: @MainActor () -> Void) async -> Ending {
    var saved = false
    switch await send(.first, saved: &saved, on: bridge, locked: locked, limit: limit, start: start) {
    case .did(let sentence): return Ending(sentence: sentence, done: true)
    case .says(let sentence), .asks(let sentence, _): return Ending(sentence: sentence, done: false)
    }
  }

  /// What came of one step: something to say, which is the end, or something to ask a person. `did`: the command is done,
  /// now or in an earlier run.
  enum Step: Equatable { case did(String), says(String), asks(String, CommandQuestion) }

  /// Which step it is, for the file in the queue. `more` are the values that it adds to the command.
  enum Turn {
    case first
    /// A question was answered. The file still waits for a person.
    case answer
    /// A person said yes. From now on the file may be done without another question.
    case yes
  }

  /// Hands the command to JavaScript once, and waits. Every step is a run of its own, with the same id and the same time.
  /// `saved` is whether there is a file of this command, as far as the steps before know. When it is gone all the same,
  /// somebody took it away: a person on the card, or a flow that replaced the data of the app.
  @MainActor
  func send(_ turn: Turn, with more: [String: Any] = [:], saved: inout Bool, on bridge: CommandBridge, locked: Bool?, limit: TimeInterval, start: @MainActor () -> Void) async -> Step {
    // JavaScript is not even started then: it would find a database that it cannot open.
    guard bridge.queue.isReadable() else { return .says(Say.locked) }
    guard let envelope = envelope(locked: locked, with: more) else { return .says(Say.noAnswer) }
    // In this order: a pass over the queue that finds the file must also find that it is in the hands of this run.
    let request = bridge.begin(id, payload: envelope)
    /// Without a yes in the file, an event is not added when the app opens. A person is asked then.
    var later = kind == "event.add" && !(values["confirmed"] is String) ? Say.savedToAsk : Say.saved
    switch turn {
    case .first: saved = adds && bridge.queue.add(id, envelope)
    // Without a file it is made now, because there is more to keep. One that somebody took away is never made again.
    case .answer: if saved { _ = bridge.queue.replace(id, envelope, to: .ask) } else { saved = bridge.queue.add(id, envelope) }
    case .yes:
      switch bridge.queue.replace(id, envelope, to: .waiting) {
      case .stored: later = Say.saved
      case .failed: break
      // Somebody added or discarded it on the card in the meantime, or the data of the app was replaced. JavaScript still
      // says what became of it, but nothing is written.
      case .gone: if saved { bridge.forbid(request) }
      }
    }
    start()
    switch await bridge.ask(request, limit: limit) {
    case .answered(let sentence): return bridge.wasDone(request) ? .did(sentence) : .says(sentence)
    case .asks(let sentence, let question, let dropped):
      if dropped { saved = false }
      return .asks(sentence, question)
    case .unsure: return .says(Say.unsure)
    case .timedOut(let waits), .failed(_, let waits): return .says(waits ? later : Say.noAnswer)
    }
  }
}
