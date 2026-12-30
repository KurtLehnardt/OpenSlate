import Foundation

/// What became of a command. `failed` carries a code, never the text of an error, which could hold
/// words of the household.
public enum CommandOutcome: Equatable, Sendable {
  case answered(String)
  case failed(String)
  /// JavaScript did not answer in time and had not claimed the command: from now on it cannot. An answer that comes
  /// later is dropped.
  case timedOut
  /// JavaScript had claimed the command and did not say in time what became of it.
  case unsure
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
    var claimed = false
    /// Swift has given up on it.
    var over = false
  }

  /// After the claim only the write is left. So a claimed command gets this much more before the answer is "not sure".
  static let grace: TimeInterval = 2

  let queue: CommandQueue
  private let lock = NSLock()
  // Guarded by `lock`.
  private var waiting: [String: Waiting] = [:]
  private var runs: [String: Run] = [:]
  /// Asked while JavaScript did not listen yet.
  private var undelivered: [Request] = []
  private var listener: (owner: ObjectIdentifier, deliver: (Request) -> Void)?

  init(queue: CommandQueue) {
    self.queue = queue
  }

  // MARK: - For Swift

  /// Asks JavaScript and waits at most `limit` seconds. `payload` is JSON or empty. `command` is the id of the command
  /// in it that may be claimed.
  public func ask(_ kind: String, payload: String = "", command: String? = nil, limit: TimeInterval) async -> CommandOutcome {
    let request = Request(kind: kind, payload: payload)
    return await withCheckedContinuation { continuation in
      lock.lock()
      waiting[request.id] = Waiting(continuation: continuation)
      if let command { runs[request.id] = Run(command: command) }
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
    let command = waiting.removeValue(forKey: id)
    if undelivered.contains(where: { $0.id == id }) {
      undelivered.removeAll { $0.id == id }
      runs[id] = nil
    } else {
      runs[id]?.over = !claimed
    }
    lock.unlock()
    command?.continuation.resume(returning: claimed ? .unsure : .timedOut)
  }

  // MARK: - For JavaScript

  /// Settles a request that has no command of the queue. False when it was settled before or is not known: the answer
  /// came too late.
  @discardableResult
  func settle(_ id: String, _ outcome: CommandOutcome) -> Bool {
    lock.lock()
    let command = waiting.removeValue(forKey: id)
    runs[id] = nil
    undelivered.removeAll { $0.id == id }
    lock.unlock()
    guard let command else { return false }
    command.timer?.cancel()
    command.continuation.resume(returning: outcome)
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
  /// the queue (it could not be saved, or the queue was emptied), nobody may hear that it was saved: `lost` is said.
  /// False when nobody waits for the answer any more.
  @discardableResult
  func finish(_ id: String, _ advice: CommandQueue.Advice, _ sentence: String, lost: String) -> Bool {
    lock.lock()
    // Out of the reach of the time limit from here on.
    let command = waiting.removeValue(forKey: id)
    let run = runs[id]
    lock.unlock()
    command?.timer?.cancel()
    var said = sentence
    if let run {
      queue.file(run.command, advice)
      if advice == .keep, !queue.holds(run.command) { said = lost }
    }
    lock.lock()
    runs[id] = nil
    lock.unlock()
    command?.continuation.resume(returning: .answered(said))
    return command != nil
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
    runs = runs.filter { waiting[$0.key] != nil }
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
