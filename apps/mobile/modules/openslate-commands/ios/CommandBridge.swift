import Foundation

/// What became of a command. `failed` carries a code, never the text of an error, which could hold
/// words of the household. `saved` says whether the command was in the queue when Swift stopped waiting for it. It is read
/// before another run can take the command, because that run could be done with it before anybody asks.
public enum CommandOutcome: Equatable, Sendable {
  case answered(String)
  /// Nothing was written yet: the sentence asks a person something. `dropped`: there was nothing in the command yet that a
  /// card could show, so the command layer had its file deleted. Nobody else has decided about it.
  case asks(String, CommandQuestion, dropped: Bool)
  case failed(String, saved: Bool)
  /// JavaScript did not answer in time and had not claimed the command: from now on it cannot. An answer that comes
  /// later is dropped.
  case timedOut(saved: Bool)
  /// JavaScript had claimed the command and did not say in time what became of it.
  case unsure
}

/// What a person has to say before the command can be done (`confirm` and `missing` of Outcome in lib/commands/types.ts).
public enum CommandQuestion: Equatable, Sendable {
  /// Yes or no. `token` stands for exactly the event that was read out, and `event` is that event as JSON, for the form.
  case confirm(token: String, event: String?)
  /// Something was not said. The answer is added to the text, or takes its place (`again`).
  case missing(again: Bool)

  /// The fields as JavaScript sends them (QueueQuestion in lib/commands/bridge.ts).
  init?(_ fields: [String: String]?) {
    switch fields?["kind"] {
    case "confirm":
      guard let token = fields?["token"], !token.isEmpty else { return nil }
      self = .confirm(token: token, event: fields?["event"])
    case "missing": self = .missing(again: fields?["what"] == "again")
    default: return nil
    }
  }
}

/// Hands commands from Swift (an App Intent) to JavaScript and waits for the answers.
///
/// A command may be asked before JavaScript runs: it waits here until the bundle has registered
/// its listener (index.ts, startCommands). Every request has its own id, so several can wait at
/// the same time, and each is settled exactly once: by the first answer or by its time limit.
///
/// It is also the only referee of the writes (docs/specs/smart-home.md, 4.2 and 4.4). Each time a command is handed to
/// JavaScript, by an intent or out of the queue, is a run. A run claims its command directly before it writes. That
/// works once, for one run at a time, and never after Swift has given up on the run. `finish` ends the run and with it
/// the claim, so a command that was kept can be claimed by a later run.
///
/// This class does not start JavaScript. The caller does, with AppDelegate.startReactHost()
/// (modules/openslate-scene-delegate).
public final class CommandBridge: @unchecked Sendable {
  public static let shared = CommandBridge(queue: CommandQueue())

  struct Request: Sendable {
    let id = UUID().uuidString
    let kind: String
    let payload: String
  }

  private struct Waiting {
    let continuation: CheckedContinuation<CommandOutcome, Never>
    var timer: Task<Void, Never>?
    /// The time after the limit in which a claimed command may still answer has begun.
    var inGrace = false
  }

  private struct Run {
    let command: String
    /// An intent has registered it and does not wait for its answer yet.
    var starting = false
    var claimed = false
    /// Swift has given up on it.
    var over = false
  }

  /// After the claim only the write is left. So a claimed command gets this much more before the answer is "not sure".
  static let grace: TimeInterval = 2
  /// How long after the last step Siri is believed to be still talking with a person about a command.
  static let talkTime: TimeInterval = 120

  let queue: CommandQueue
  private let lock = NSLock()
  // Guarded by `lock`.
  private var waiting: [String: Waiting] = [:]
  private var runs: [String: Run] = [:]
  /// The runs whose command is done and whose intent has not asked about it yet (`wasDone`).
  private var done: Set<String> = []
  /// The commands about which Siri is talking with a person, and until when that is believed.
  private var talks: [String: Date] = [:]
  /// Asked while JavaScript did not listen yet.
  private var undelivered: [Request] = []
  private var listener: (owner: ObjectIdentifier, deliver: (Request) -> Void)?

  init(queue: CommandQueue) {
    self.queue = queue
  }

  // MARK: - For Swift

  /// Asks JavaScript and waits at most `limit` seconds. `payload` is JSON or empty.
  public func ask(_ kind: String, payload: String = "", limit: TimeInterval) async -> CommandOutcome {
    await ask(Request(kind: kind, payload: payload), limit: limit)
  }

  /// Registers the run of a command that an intent is about to save and to ask for. From here on no pass over the queue
  /// can take the command, so the intent is the one that hears what became of it. `ask` has to follow.
  func begin(_ command: String, payload: String) -> Request {
    let request = Request(kind: "command", payload: payload)
    lock.lock()
    runs[request.id] = Run(command: command, starting: true)
    lock.unlock()
    return request
  }

  /// The run may not write any more, whatever JavaScript finds: a person has decided about the command elsewhere.
  func forbid(_ request: Request) {
    lock.lock()
    runs[request.id]?.over = true
    lock.unlock()
  }

  /// Siri talks with a person about this command from now on, or still does. Its card is not shown meanwhile: the person
  /// is being asked already.
  func talk(_ command: String, now: Date = Date()) {
    lock.lock()
    talks[command] = now.addingTimeInterval(Self.talkTime)
    lock.unlock()
  }

  func endTalk(_ command: String) {
    lock.lock()
    talks[command] = nil
    lock.unlock()
  }

  /// What a person has to see in the app (CommandQueue.held), without what Siri is asking right now.
  func held(now: Date = Date()) -> [(id: String, place: CommandQueue.Place, text: String?)] {
    let all = queue.held()
    lock.lock()
    defer { lock.unlock() }
    return all.filter { (talks[$0.id] ?? .distantPast) <= now }
  }

  func ask(_ request: Request, limit: TimeInterval) async -> CommandOutcome {
    await withCheckedContinuation { continuation in
      lock.lock()
      waiting[request.id] = Waiting(continuation: continuation)
      runs[request.id]?.starting = false
      let deliver = listener?.deliver
      if deliver == nil { undelivered.append(request) }
      lock.unlock()
      deliver?(request)
      startTimer(request.id, limit)
    }
  }

  private func startTimer(_ id: String, _ limit: TimeInterval) {
    let timer = Task { [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(max(0, limit) * 1_000_000_000))
      guard !Task.isCancelled else { return }
      self?.giveUp(id)
    }
    lock.lock()
    let known = waiting[id] != nil
    waiting[id]?.timer = timer
    lock.unlock()
    if !known { timer.cancel() }  // Already answered.
  }

  /// The time limit. In one step with the end of the wait the run loses its right to claim.
  private func giveUp(_ id: String) {
    lock.lock()
    let claimed = runs[id]?.claimed == true
    if claimed, waiting[id]?.inGrace == false {
      waiting[id]?.inGrace = true
      lock.unlock()
      startTimer(id, Self.grace)
      return
    }
    let saved = isSaved(id)
    let command = waiting.removeValue(forKey: id)
    if undelivered.contains(where: { $0.id == id }) {
      undelivered.removeAll { $0.id == id }
      runs[id] = nil
    } else {
      runs[id]?.over = !claimed
    }
    lock.unlock()
    command?.continuation.resume(returning: claimed ? .unsure : .timedOut(saved: saved))
  }

  /// Whether the command of a run is in the queue. Under `lock`, and before the run is over: until then nobody else can
  /// take the command, so the queue says what is true.
  private func isSaved(_ id: String) -> Bool {
    runs[id].map { queue.holds($0.command) } ?? false
  }

  // MARK: - For JavaScript

  /// The answer to a request that has no command of the queue. False when it was settled before or is not known: the
  /// answer came too late.
  @discardableResult
  func answer(_ id: String, _ text: String) -> Bool {
    settle(id) { _ in .answered(text) }
  }

  /// JavaScript could not run it. `code` never holds words of a person.
  @discardableResult
  func fail(_ id: String, _ code: String) -> Bool {
    settle(id) { .failed(code, saved: $0) }
  }

  private func settle(_ id: String, _ outcome: (_ saved: Bool) -> CommandOutcome) -> Bool {
    lock.lock()
    let saved = isSaved(id)
    let command = waiting.removeValue(forKey: id)
    runs[id] = nil
    undelivered.removeAll { $0.id == id }
    lock.unlock()
    guard let command else { return false }
    command.timer?.cancel()
    command.continuation.resume(returning: outcome(saved))
    return true
  }

  /// Directly before the write. True for one run of a command, and only while somebody still waits for that run.
  func claim(_ id: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let run = runs[id], !run.over, !run.claimed else { return false }
    guard !runs.values.contains(where: { $0.command == run.command && $0.claimed }) else { return false }
    runs[id]?.claimed = true
    return true
  }

  /// The end of a run: the file first, then the claim, then the answer. When the command should be kept and is not in
  /// the queue (it could not be saved, or the queue was emptied), nobody may hear that it was saved: `lost` is said. When
  /// it is there but only a person can go on with it, nobody may hear that it will be added by itself. `question` is what
  /// the sentence asks. `done`: the command is done, now or in an earlier run. False when nobody waits for the answer any
  /// more.
  @discardableResult
  func finish(_ id: String, _ advice: CommandQueue.Advice, _ sentence: String, lost: String, question: CommandQuestion? = nil, done: Bool = false) -> Bool {
    lock.lock()
    // Out of the reach of the time limit from here on.
    let command = waiting.removeValue(forKey: id)
    let run = runs[id]
    lock.unlock()
    command?.timer?.cancel()
    var said = sentence
    var dropped = false
    if let run {
      dropped = queue.file(run.command, advice)
      if advice == .keep {
        switch queue.place(run.command) {
        case .waiting: break
        case .ask: said = SpokenCommand.Say.savedToAsk
        case .aside, nil: said = lost
        }
      }
    }
    lock.lock()
    runs[id] = nil
    if done, command != nil { self.done.insert(id) }
    lock.unlock()
    command?.continuation.resume(returning: question.map { .asks(said, $0, dropped: dropped) } ?? .answered(said))
    return command != nil
  }

  /// Whether the command of an answer is done. Asked once, directly after the answer.
  func wasDone(_ request: Request) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return done.remove(request.id) != nil
  }

  /// Begins a run for a command of the queue, to be ended with `finish`. Nil when it is not there, cannot be read, or is
  /// in the hands of another run.
  func take(_ command: String) -> (run: String, text: String)? {
    let id = UUID().uuidString
    lock.lock()
    let busy = runs.values.contains { $0.command == command && !$0.over }
    if !busy { runs[id] = Run(command: command) }
    lock.unlock()
    guard !busy else { return nil }
    if let text = queue.read(command) { return (id, text) }
    lock.lock()
    runs[id] = nil
    lock.unlock()
    return nil
  }

  /// JavaScript listens from now on, and gets what was asked before.
  func attach(_ owner: AnyObject, deliver: @escaping (Request) -> Void) {
    lock.lock()
    listener = (ObjectIdentifier(owner), deliver)
    let requests = undelivered
    undelivered = []
    // After a reload in development nobody finishes the runs of the JavaScript before.
    runs = runs.filter { waiting[$0.key] != nil || $0.value.starting }
    lock.unlock()
    requests.forEach(deliver)
  }

  /// The module goes away (a reload in development). A newer one may already listen: then nothing changes.
  func detach(_ owner: AnyObject) {
    lock.lock()
    if listener?.owner == ObjectIdentifier(owner) { listener = nil }
    lock.unlock()
  }
}
