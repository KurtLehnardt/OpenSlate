import Foundation

/// "Add an event", from the first words to the yes (docs/specs/smart-home.md, 5.3 and 5.6). The command layer reads the
/// words, asks for what is missing, and reads the event back. This is only the way there and back: it says what comes from
/// JavaScript and sends the answers on. An intent gives it the words of Siri (`Person`).
///
/// ONE EVENT AT MOST. Every step has the same id. Between the steps the file of the command waits for a person, so an app
/// that ends in the middle leaves a question on the card and never an event. The yes is written into that file before the
/// event is, so it is not asked for again when the time runs out or the app ends after it.
public enum SpokenEvent {
  /// `unclear`: there was an answer, and it is none of the others.
  public enum Reply: Sendable { case yes, no, change, unclear }

  /// How a person is asked. Each of them throws when there is no answer. Siri does not tell why: "no", "cancel", a closed
  /// Siri and silence can all look like that.
  public struct Person {
    let tell: @MainActor (String) async throws -> String
    let decide: @MainActor (String) async throws -> Reply
    let open: @MainActor () async throws -> Void

    /// `tell` asks for words, `decide` for the yes, and `open` brings the app to the screen.
    public init(
      tell: @escaping @MainActor (String) async throws -> String,
      decide: @escaping @MainActor (String) async throws -> Reply,
      open: @escaping @MainActor () async throws -> Void
    ) {
      self.tell = tell
      self.decide = decide
      self.open = open
    }
  }

  /// More questions than this help nobody. The event then waits for a person in the app.
  static let maxQuestions = 8
  /// No person answers a question in less time. So a question that ends sooner without an answer was never asked, because
  /// Siri cannot ask it where it is.
  static let asked: TimeInterval = 1

  /// Resolves the last sentence. `start` starts JavaScript when it does not run yet (AppDelegate.startReactHost).
  @MainActor
  public static func add(_ text: String, asking person: Person, start: @MainActor () -> Void) async -> String {
    await add(text, asking: person, on: .shared, locked: SpokenCommand.isLocked, limit: SpokenCommand.limit, start: start)
  }

  @MainActor
  static func add(
    _ said: String, asking person: Person, on bridge: CommandBridge, locked: @MainActor () -> Bool?, limit: TimeInterval,
    start: @MainActor () -> Void
  ) async -> String {
    let command = SpokenCommand("event.add", ["text": said], adds: true)
    defer { end(command.id, bridge) }
    var text = said
    var saved = false
    var turn = SpokenCommand.Turn.first
    var values: [String: Any] = [:]
    // One step more than questions: the answer to the last question is sent too, because it can be the yes.
    talk: for questions in 0...maxQuestions {
      bridge.talk(command.id)
      let step = await command.send(turn, with: values, saved: &saved, on: bridge, locked: locked(), limit: limit, start: start)
      bridge.talk(command.id)
      if questions == maxQuestions, case .asks = step { break talk }
      switch step {
      case .did(let sentence), .says(let sentence): return sentence
      case .asks(let sentence, .missing(let again)):
        let since = now()
        guard let answer = try? await person.tell(sentence) else { return noAnswer(command.id, bridge, since) }
        text = again ? answer : "\(text), \(answer)"
        turn = .answer
        values = ["text": text]
      case .asks(let sentence, .confirm(let token, let event)):
        let since = now()
        guard let reply = try? await person.decide(sentence) else { return noAnswer(command.id, bridge, since) }
        switch reply {
        case .yes:
          turn = .yes
          values = ["text": text, "confirmed": token]
        case .no: return drop(command.id, bridge)
        case .change: return await change(command.id, event, person, bridge, limit)
        // Neither added nor lost.
        case .unclear: return waits(command.id, bridge, SpokenCommand.Say.savedToAsk)
        }
      }
    }
    return waits(command.id, bridge, SpokenCommand.Say.savedToAsk)
  }

  /// The event form with what was read out. The file waits until the form is saved, so a form that is closed loses nothing.
  @MainActor
  private static func change(_ id: String, _ event: String?, _ person: Person, _ bridge: CommandBridge, _ limit: TimeInterval) async -> String {
    guard let event, let data = try? JSONSerialization.data(withJSONObject: ["id": id, "event": event]), (try? await person.open()) != nil
    else { return waits(id, bridge, SpokenCommand.Say.openToChange) }
    // Without an answer nobody knows whether the form is there. The card has the event in any case.
    guard case .answered = await bridge.ask("event.form", payload: String(decoding: data, as: UTF8.self), limit: limit)
    else { return waits(id, bridge, SpokenCommand.Say.openToChange) }
    return SpokenCommand.Say.opened
  }

  /// Seconds since the start of the device. The time of day can jump while a question is open.
  private static func now() -> TimeInterval { ProcessInfo.processInfo.systemUptime }

  /// No answer counts as a no. But when nobody was asked, the event is not lost: the card in the app asks.
  private static func noAnswer(_ id: String, _ bridge: CommandBridge, _ since: TimeInterval) -> String {
    now() - since < asked ? waits(id, bridge, SpokenCommand.Say.savedToAsk) : drop(id, bridge)
  }

  /// A no leaves nothing behind.
  private static func drop(_ id: String, _ bridge: CommandBridge) -> String {
    _ = bridge.queue.clear([id])
    return SpokenCommand.Say.notAdded
  }

  /// Nobody hears that something waits when it could not be saved.
  private static func waits(_ id: String, _ bridge: CommandBridge, _ sentence: String) -> String {
    bridge.queue.holds(id) ? sentence : SpokenCommand.Say.notAdded
  }

  /// The card may show the command again, when it still has something to ask or to tell.
  private static func end(_ id: String, _ bridge: CommandBridge) {
    bridge.endTalk(id)
    guard bridge.queue.held().contains(where: { $0.id == id }) else { return }
    Task { _ = await bridge.ask("queue.changed", limit: SpokenCommand.limit) }
  }
}
