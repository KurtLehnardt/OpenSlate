import Foundation

/// The commands that wait on this device, one small file each (docs/specs/smart-home.md, 4.2 and 4.4).
///
/// Three folders: `waiting` holds what is to be done at the next chance, `ask` what a person has to decide about in the
/// app, and `aside` what can never be done. A name is `<number>-<id of the command>-<tries>.json`: the number keeps the
/// order, and nothing that was said is ever in a name.
///
/// The folder lies in Application Support, is left out of device backups, and its files are readable after the first
/// unlock since the device was started, like the database. Nothing in it is trusted: what does not belong there goes to
/// `aside`, and no file can stop the others.
public final class CommandQueue: @unchecked Sendable {
  enum Place: String, CaseIterable { case waiting, ask, aside }

  /// What the command layer says about a command that was run (QueueAdvice in lib/commands/types.ts).
  enum Advice: String { case delete, keep, ask, aside }

  struct Entry {
    let number: Int
    let id: String
    let tries: Int
    let place: Place
    let url: URL
  }

  /// Many times the longest command.
  static let maxBytes = 64 * 1024
  /// Commands in `waiting` and `ask` together. A new one that finds no room is not saved, and the answer says so.
  static let maxFiles = 200
  static let maxAside = 20
  /// Starts of a command from the queue that never ended, because the app ended each time. Then a person is asked.
  static let maxTries = 2
  private static let lastNumber = 999_999_999_999

  private let root: URL
  private let files = FileManager.default
  /// Recursive, because the steps below use each other.
  private let lock = NSRecursiveLock()
  private var prepared = false

  init(root: URL) {
    self.root = root
  }

  convenience init() {
    let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
    self.init(root: support.appendingPathComponent("openslate-commands", isDirectory: true))
  }

  // MARK: - Folders

  private func folder(_ place: Place) -> URL { root.appendingPathComponent(place.rawValue, isDirectory: true) }
  /// A file is written here first and then moved, so that a half-written one never waits.
  private var drafts: URL { root.appendingPathComponent("drafts", isDirectory: true) }

  /// Makes the folders. Once per start of the app it also empties the drafts and sets the backup mark, which iOS can lose.
  private func prepare() {
    let first = !prepared
    if first { try? files.removeItem(at: drafts) }
    var made = true
    for url in Place.allCases.map(folder) + [drafts] where !files.fileExists(atPath: url.path) {
      do {
        try files.createDirectory(
          at: url, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
      } catch {
        made = false
      }
    }
    guard first, made else { return }
    var mark = URLResourceValues()
    mark.isExcludedFromBackup = true
    var target = root
    prepared = (try? target.setResourceValues(mark)) != nil
  }

  /// False before the first unlock since the device was started: then neither these files nor the database can be read.
  func isReadable() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    prepare()
    let probe = open(root.appendingPathComponent("probe").path, O_RDWR | O_CREAT, 0o600)
    if probe >= 0 {
      close(probe)
      return true
    }
    // ENOENT: the folder is not there and could not be made, so nothing can be saved in it either. Any other reason, such
    // as a full disk, is not the lock.
    return ![EPERM, EACCES, ENOENT].contains(errno)
  }

  // MARK: - Names

  private static func name(_ number: Int, _ id: String, _ tries: Int) -> String {
    String(format: "%012ld-%@-%d.json", number, id, tries)
  }

  private static func entry(_ name: String, in folder: URL, _ place: Place) -> Entry? {
    let parts = name.split(separator: "-", omittingEmptySubsequences: false)
    guard parts.count == 7, let number = Int(parts[0]), let tries = Int(parts[6].dropLast(5)) else { return nil }
    let id = parts[1...5].joined(separator: "-")
    // Written again it must be the same name: this leaves out signs, other digits and small letters.
    guard UUID(uuidString: id) != nil, number >= 0, 0...9 ~= tries, name == Self.name(number, id.uppercased(), tries) else { return nil }
    return Entry(number: number, id: id, tries: tries, place: place, url: folder.appendingPathComponent(name))
  }

  private func names(_ place: Place) -> [String] {
    (try? files.contentsOfDirectory(atPath: folder(place).path)) ?? []
  }

  /// In order. What does not have a name of the queue is set aside.
  private func entries(_ place: Place) -> [Entry] {
    prepare()
    let folder = folder(place)
    var found: [Entry] = []
    var strange: [String] = []
    for name in names(place) {
      if let entry = Self.entry(name, in: folder, place) { found.append(entry) } else { strange.append(name) }
    }
    for name in strange {
      if let moved = move(folder.appendingPathComponent(name), id: UUID().uuidString, to: .aside), place == .aside { found.append(moved) }
    }
    return found.sorted { ($0.number, $0.id) < ($1.number, $1.id) }
  }

  private func find(_ id: String) -> Entry? {
    for place in Place.allCases {
      if let entry = entries(place).first(where: { $0.id == id }) { return entry }
    }
    return nil
  }

  private func nextNumber() -> Int {
    let last = Place.allCases.flatMap { place in names(place).compactMap { Self.entry($0, in: root, place)?.number } }.max() ?? 0
    return min(last + 1, Self.lastNumber)
  }

  @discardableResult
  private func move(_ url: URL, id: String, to place: Place) -> Entry? {
    let name = Self.name(nextNumber(), id, 0)
    let target = folder(place).appendingPathComponent(name)
    guard (try? files.moveItem(at: url, to: target)) != nil else { return nil }
    if place == .aside {
      let all = names(.aside).compactMap { Self.entry($0, in: folder(.aside), .aside) }.sorted { $0.number < $1.number }
      for old in all.dropLast(Self.maxAside) { try? files.removeItem(at: old.url) }
    }
    return Self.entry(name, in: folder(place), place)
  }

  /// The text, or nil for what is no plain file (a link is not followed), is too large or is no text.
  private func text(_ entry: Entry) -> String? {
    guard let about = try? files.attributesOfItem(atPath: entry.url.path), about[.type] as? FileAttributeType == .typeRegular,
      let size = (about[.size] as? NSNumber)?.intValue, 1...Self.maxBytes ~= size, let data = try? Data(contentsOf: entry.url)
    else { return nil }
    return String(data: data, encoding: .utf8)
  }

  // MARK: - What the bridge uses

  /// Saves a new command. False when there is no room, when it cannot be written, or when its id is there already (see
  /// `replace`): then it is not saved.
  func add(_ id: String, _ text: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard entries(.waiting).count + entries(.ask).count < Self.maxFiles, find(id) == nil, let draft = draft(id, text) else { return false }
    if move(draft, id: id, to: .waiting) != nil { return true }
    try? files.removeItem(at: draft)
    return false
  }

  /// What `replace` did. `gone`: there is no file with this id any more, and none was made.
  enum Replaced { case stored, failed, gone }

  /// Gives the command with this id a new text and puts it into `place`: the answer to a question, or the yes of a person.
  /// The file system exchanges the text in one step, so an app that ends in between leaves the old text or the new one,
  /// and never two files of one id. After `failed` the file is where it was.
  func replace(_ id: String, _ text: String, to place: Place) -> Replaced {
    lock.lock()
    defer { lock.unlock() }
    guard let entry = find(id), entry.place != .aside else { return .gone }
    guard let draft = draft(id, text) else { return .failed }
    guard Foundation.rename(draft.path, entry.url.path) == 0 else {
      try? files.removeItem(at: draft)
      return .failed
    }
    guard entry.place != place else { return .stored }
    return move(entry.url, id: id, to: place) != nil ? .stored : .failed
  }

  /// The text as a complete file outside of the folders of the queue. Nil when it is too large or cannot be written.
  private func draft(_ id: String, _ text: String) -> URL? {
    let data = Data(text.utf8)
    guard 1...Self.maxBytes ~= data.count else { return nil }
    let draft = drafts.appendingPathComponent(id)
    do {
      try data.write(to: draft, options: .completeFileProtectionUntilFirstUserAuthentication)
      let handle = try FileHandle(forWritingTo: draft)
      try handle.synchronize()
      try handle.close()
      return draft
    } catch {
      try? files.removeItem(at: draft)
      return nil
    }
  }

  /// The commands to do now, in the order in which they were said.
  func waiting() -> [String] {
    lock.lock()
    defer { lock.unlock() }
    return entries(.waiting).map(\.id)
  }

  /// The first command that waits and whose text fits. It only looks: no try is counted, and nothing is set aside.
  func waiting(where fits: (String) -> Bool) -> String? {
    lock.lock()
    defer { lock.unlock() }
    return entries(.waiting).first { text($0).map(fits) ?? false }?.id
  }

  /// True while the command is still to be done, now or after a person was asked.
  func holds(_ id: String) -> Bool { [.waiting, .ask].contains(place(id)) }

  func place(_ id: String) -> Place? {
    lock.lock()
    defer { lock.unlock() }
    return find(id)?.place
  }

  /// The text of a command that is about to be run. Nil when it is not there or cannot be read; then it is set aside.
  func read(_ id: String) -> String? {
    lock.lock()
    defer { lock.unlock() }
    guard let entry = find(id), entry.place != .aside else { return nil }
    guard let text = text(entry) else {
      move(entry.url, id: id, to: .aside)
      return nil
    }
    // A person asked for it: no limit.
    if entry.place == .ask { return text }
    if entry.tries >= Self.maxTries {
      move(entry.url, id: id, to: .ask)
      return nil
    }
    rename(entry, tries: entry.tries + 1)
    return text
  }

  private func rename(_ entry: Entry, tries: Int) {
    guard entry.tries != tries else { return }
    try? files.moveItem(at: entry.url, to: folder(entry.place).appendingPathComponent(Self.name(entry.number, entry.id, tries)))
  }

  /// Does with the file what the command layer said. Only `delete` deletes it. True when this call deleted it, and false
  /// when somebody else had done so before.
  @discardableResult
  func file(_ id: String, _ advice: Advice) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let entry = find(id) else { return false }
    switch advice {
    case .delete: return (try? files.removeItem(at: entry.url)) != nil
    case .keep: rename(entry, tries: 0)
    case .ask: if entry.place != .ask { move(entry.url, id: id, to: .ask) }
    case .aside: if entry.place != .aside { move(entry.url, id: id, to: .aside) }
    }
    return false
  }

  /// What a person has to see: the ones to decide about, then the ones that cannot be done.
  func held() -> [(id: String, place: Place, text: String?)] {
    lock.lock()
    defer { lock.unlock() }
    return (entries(.ask) + entries(.aside)).map { ($0.id, $0.place, text($0)) }
  }

  /// A person does not want it.
  func discard(_ id: String) {
    lock.lock()
    defer { lock.unlock() }
    if let entry = find(id), entry.place != .waiting { try? files.removeItem(at: entry.url) }
  }

  /// The commands that would still be done, now or after a person was asked.
  func undone() -> [String] {
    lock.lock()
    defer { lock.unlock() }
    return (entries(.waiting) + entries(.ask)).map(\.id)
  }

  /// Deletes these commands, wherever they are, because the household that they were said about is replaced or erased.
  /// Any other command stays. False when one of them is still there.
  func clear(_ ids: [String]) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    let gone = Set(ids)
    let all = Place.allCases.flatMap(entries).filter { gone.contains($0.id) }
    return all.reduce(true) { done, entry in (try? files.removeItem(at: entry.url)) != nil && done }
  }
}
