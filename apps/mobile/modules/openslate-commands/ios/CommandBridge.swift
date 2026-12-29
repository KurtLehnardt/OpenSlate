import Foundation

/// What became of a command. `failed` carries a code, never the text of an error, which could hold
/// words of the household.
public enum CommandOutcome: Equatable, Sendable {
  case answered(String)
  case failed(String)
  /// JavaScript did not answer in time. An answer that comes later is dropped.
  case timedOut
}

/// Hands commands from Swift (an App Intent) to JavaScript and waits for the answers.
///
/// A command may be asked before JavaScript runs: it waits here until the bundle has registered
/// its listener (index.ts, startCommands). Every command has its own id, so several can wait at
/// the same time, and each is settled exactly once: by the first answer or by its time limit.
///
/// This class does not start JavaScript. The caller does, with AppDelegate.startReactHost()
/// (modules/openslate-scene-delegate).
public final class CommandBridge: @unchecked Sendable {
  public static let shared = CommandBridge()

  struct Request: Sendable {
    let id = UUID().uuidString
    let kind: String
    let payload: String
  }

  private struct Waiting {
    let continuation: CheckedContinuation<CommandOutcome, Never>
    var timer: Task<Void, Never>?
  }

  private let lock = NSLock()
  // Guarded by `lock`.
  private var waiting: [String: Waiting] = [:]
  /// Asked while JavaScript did not listen yet.
  private var undelivered: [Request] = []
  private var listener: (owner: ObjectIdentifier, deliver: (Request) -> Void)?

  init() {}

  /// Asks JavaScript and waits at most `limit` seconds. `payload` is JSON or empty.
  public func ask(_ kind: String, payload: String = "", limit: TimeInterval) async -> CommandOutcome {
    let request = Request(kind: kind, payload: payload)
    return await withCheckedContinuation { continuation in
      lock.lock()
      waiting[request.id] = Waiting(continuation: continuation)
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
      self?.settle(id, .timedOut)
    }
    lock.lock()
    let known = waiting[id] != nil
    waiting[id]?.timer = timer
    lock.unlock()
    if !known { timer.cancel() }  // Already answered.
  }

  /// Settles a command. False when it was settled before or is not known: the answer came too late.
  @discardableResult
  func settle(_ id: String, _ outcome: CommandOutcome) -> Bool {
    lock.lock()
    let command = waiting.removeValue(forKey: id)
    undelivered.removeAll { $0.id == id }
    lock.unlock()
    guard let command else { return false }
    command.timer?.cancel()
    command.continuation.resume(returning: outcome)
    return true
  }

  /// JavaScript listens from now on, and gets what was asked before.
  func attach(_ owner: AnyObject, deliver: @escaping (Request) -> Void) {
    lock.lock()
    listener = (ObjectIdentifier(owner), deliver)
    let requests = undelivered
    undelivered = []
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
