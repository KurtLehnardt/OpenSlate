import Foundation

/// What was shared to OpenSlate and waits for the app (docs/specs/share-extension.md, section 2). The Share extension
/// writes it, the app takes it. The plugin compiles this one file into both, so they cannot disagree.
///
/// Each item is a folder of its own in the App Group. Its name begins with the time, so the names are the order:
///   <13 digits: milliseconds since 1970>-<identifier>/item.json   what was shared
///   <the same>/1.jpg, 2.jpg, ...                                  the files of its parts, by the place of the part
/// It is made as draft-<name> and then renamed, so nobody ever sees a part of one.
///
/// Nothing in the folder is trusted. A name that does not have this form is not used, item.json names no file, and a link
/// is not followed. It needs only Foundation, so that ../swift.test.ts can run it. Nothing here logs.
final class SharedItems: @unchecked Sendable {
  /// A key of its own, not the one of the widgets: each of the two can be in a build without the other.
  static let groupKey = "OpenSlateShareGroup"
  static let folder = "Library/Application Support/shared-items"
  static let content = "item.json"
  static let version = 1
  /// Of item.json, in bytes. The longest text (ShareInput.maxText) fits with its escapes.
  static let maxContent = 1024 * 1024
  /// Of one file, in bytes. That is the largest PDF. Pictures are far smaller after they were reduced.
  static let maxFile = 20 * 1024 * 1024
  static let maxWaiting = 20
  /// In milliseconds: seven days. Also for a time that lies ahead, after the clock was set back.
  static let maxAge = 7 * 24 * 60 * 60 * 1000
  /// The kinds of files, and the endings they have in the folder (FILE_ENDINGS in ../index.ts).
  static let endings = ["image/jpeg": "jpg", "application/pdf": "pdf", "text/calendar": "ics"]
  /// In the app's caches: what a screen has taken over. Only the app that took it uses it.
  static let taken = "shared-items"
  /// In the app's own storage and empty, or with one byte: there may be items, or they still have to be erased.
  static let note = "openslate-shared-items"

  enum Part {
    case link(String)
    /// `fromFile`: it was the content of a text file, and not words that somebody marked.
    case text(String, fromFile: Bool = false)
    /// The file is in the draft already, at `place(in:part:type:)`.
    case file(type: String)
  }
  enum Problem: Error { case full, tooLong, failed }

  private let root: URL
  private let takenRoot: URL
  private let noteFile: URL
  private let files = FileManager.default
  private let lock = NSLock()
  private var started = false
  private var prepared = false

  /// `own`: the Library folder of the app. The extension passes its own one and never uses it.
  init(container: URL, own: URL) {
    root = container.appendingPathComponent(Self.folder, isDirectory: true)
    takenRoot = own.appendingPathComponent("Caches/\(Self.taken)", isDirectory: true)
    noteFile = Self.noteFile(own)
  }

  static var own: URL { URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true).appendingPathComponent("Library", isDirectory: true) }

  private static func noteFile(_ own: URL) -> URL { own.appendingPathComponent("Application Support/\(note)") }

  /// Nil in a build without OPENSLATE_SHARE=1, which has no such key, and in one that was signed without the group.
  static func inAppGroup(of bundle: Bundle = .main) -> SharedItems? {
    guard let group = bundle.object(forInfoDictionaryKey: groupKey) as? String,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return SharedItems(container: container, own: own)
  }

  /// For a build that cannot reach the folder: an earlier one could, and nobody has emptied it since.
  static func mayBeLeft(own: URL = SharedItems.own) -> Bool { FileManager.default.fileExists(atPath: noteFile(own).path) }

  /// Erase all data in such a build. False: something may be left. Then the next build that can reach it deletes it first.
  static func clearLater(own: URL = SharedItems.own) -> Bool {
    guard mayBeLeft(own: own) else { return true }
    _ = write(Data([1]), to: noteFile(own))
    return false
  }

  // MARK: - Names

  private static func milliseconds(_ now: Date) -> Int { Int(now.timeIntervalSince1970 * 1000) }

  /// The time in a name, or nil for a name that is none of ours. Written again it must be the same, which leaves out
  /// signs, other digits, small letters and every path.
  static func time(of name: String) -> Int? {
    let parts = name.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
    guard parts.count == 2, let time = Int(parts[0]), time >= 0, let id = UUID(uuidString: String(parts[1])) else { return nil }
    return Self.name(time, id) == name ? time : nil
  }

  private static func name(_ time: Int, _ id: UUID) -> String { String(format: "%013ld-%@", time, id.uuidString) }

  private static func isOld(_ name: String, _ now: Date) -> Bool {
    guard let time = time(of: name) else { return true }
    return abs(milliseconds(now) - time) > maxAge
  }

  /// Deletes what has expired and what is none of ours, and gives the names of the rest in order. Drafts stay for an
  /// hour: the extension may be at work, and one that iOS ended leaves its draft behind.
  private func sweep(_ now: Date) -> [String] {
    var names: [String] = []
    for name in (try? files.contentsOfDirectory(atPath: root.path)) ?? [] {
      if name.hasPrefix(Self.draft) {
        let time = Self.time(of: String(name.dropFirst(Self.draft.count)))
        if time.map({ abs(Self.milliseconds(now) - $0) > 60 * 60 * 1000 }) ?? true { remove(name) }
      } else if Self.isOld(name, now) {
        remove(name)
      } else {
        names.append(name)
      }
    }
    return names.sorted()
  }

  private func remove(_ name: String) { try? files.removeItem(at: root.appendingPathComponent(name)) }

  // MARK: - The extension

  private static let draft = "draft-"
  /// Readable only while the device is unlocked. What is made in such a folder is protected like it.
  #if os(iOS)
    private static let locked: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.complete]
  #else
    /// The checks on a Mac, which may run behind its lock screen.
    private static let locked: [FileAttributeKey: Any] = [:]
  #endif

  /// A new item that nobody sees yet.
  func begin(now: Date = Date()) throws -> URL {
    do {
      // By itself, because the folder of the widgets stands beside this one and has a protection of its own.
      try files.createDirectory(at: root.deletingLastPathComponent(), withIntermediateDirectories: true)
      try files.createDirectory(at: root, withIntermediateDirectories: true, attributes: Self.locked)
      try Self.keepOutOfBackups(root)
    } catch {
      throw Problem.failed
    }
    guard sweep(now).count < Self.maxWaiting else { throw Problem.full }
    let url = root.appendingPathComponent(Self.draft + Self.name(Self.milliseconds(now), UUID()), isDirectory: true)
    do {
      try files.createDirectory(at: url, withIntermediateDirectories: false, attributes: Self.locked)
    } catch {
      throw Problem.failed
    }
    return url
  }

  /// Where the file of a part belongs, or nil for a kind that the app does not know.
  static func place(in draft: URL, part: Int, type: String) -> URL? {
    endings[type].map { draft.appendingPathComponent("\(part + 1).\($0)") }
  }

  /// Copies a file into a draft without reading it into memory. A copy can bring the protection of the original along, so
  /// it gets that of the folder.
  static func copy(_ file: URL, to place: URL) throws {
    try FileManager.default.copyItem(at: file, to: place)
    try FileManager.default.setAttributes(locked, ofItemAtPath: place.path)
  }

  /// Now the app sees it, whole.
  func finish(_ draft: URL, _ parts: [Part]) throws {
    let list = parts.map { part -> [String: String] in
      switch part {
      case .link(let url): return ["kind": "link", "url": url]
      case .text(let text, let fromFile): return fromFile ? ["kind": "text", "text": text, "from": "file"] : ["kind": "text", "text": text]
      case .file(let type): return ["kind": "file", "type": type]
      }
    }
    guard let data = try? JSONSerialization.data(withJSONObject: ["version": Self.version, "parts": list]) else { throw Problem.failed }
    guard data.count <= Self.maxContent else { throw Problem.tooLong }
    do {
      #if os(iOS)
        try data.write(to: draft.appendingPathComponent(Self.content), options: [.atomic, .completeFileProtection])
      #else
        try data.write(to: draft.appendingPathComponent(Self.content), options: [.atomic])
      #endif
      try files.moveItem(at: draft, to: root.appendingPathComponent(String(draft.lastPathComponent.dropFirst(Self.draft.count)), isDirectory: true))
    } catch {
      throw Problem.failed
    }
  }

  func cancel(_ draft: URL) { try? files.removeItem(at: draft) }

  // MARK: - The app

  /// The names of the items that wait, the oldest first.
  func waiting(now: Date = Date()) -> [String] {
    lock.lock()
    defer { lock.unlock() }
    // What an earlier run of the app had taken over and not deleted. Once, because a screen may use its files later.
    if !started { try? files.removeItem(at: takenRoot) }
    started = true
    if !prepared {
      // An erase that could not delete everything. Nothing from before it may come back.
      if let note = try? Data(contentsOf: noteFile), !note.isEmpty, !empty() { return [] }
      prepared = Self.write(Data(), to: noteFile)
    }
    return sweep(now)
  }

  /// item.json. Nil: it cannot be read now, or the item is gone. Empty: there is nothing that can be used.
  func read(_ name: String) -> String? {
    lock.lock()
    defer { lock.unlock() }
    guard Self.time(of: name) != nil else { return "" }
    let item = root.appendingPathComponent(name, isDirectory: true)
    guard files.fileExists(atPath: item.path) else { return nil }
    let url = item.appendingPathComponent(Self.content)
    guard Self.isFile(item, .isDirectoryKey), Self.isFile(url, .isRegularFileKey), let size = Self.size(url), size <= Self.maxContent else { return "" }
    guard let data = try? Data(contentsOf: url) else { return nil }
    return String(data: data, encoding: .utf8) ?? ""
  }

  /// Takes the item out of the folder in one step, and gives the folder in the app's caches where its files are now. Nil
  /// when it is no longer there: whoever gets it is the only one. After an end of the app in between it is either still
  /// waiting or taken.
  func take(_ name: String) -> URL? {
    lock.lock()
    defer { lock.unlock() }
    let from = root.appendingPathComponent(name, isDirectory: true)
    guard Self.time(of: name) != nil, Self.isFile(from, .isDirectoryKey) else { return nil }
    let to = takenRoot.appendingPathComponent(name, isDirectory: true)
    do {
      try files.createDirectory(at: takenRoot, withIntermediateDirectories: true)
      try files.moveItem(at: from, to: to)
    } catch {
      return nil
    }
    for file in (try? files.contentsOfDirectory(atPath: to.path)) ?? [] {
      let url = to.appendingPathComponent(file)
      let known = Self.endings.values.contains(url.pathExtension)
      if !known || !Self.isFile(url, .isRegularFileKey) || Self.size(url) ?? .max > Self.maxFile { try? files.removeItem(at: url) }
    }
    return to
  }

  func drop(_ name: String) {
    lock.lock()
    defer { lock.unlock() }
    if Self.time(of: name) != nil { remove(name) }
  }

  /// For Erase all data. False when something is left: then the next start of the app deletes it before it looks.
  func clear() -> Bool {
    guard lock.lock(before: Date(timeIntervalSinceNow: 1)) else { return false }
    defer { lock.unlock() }
    try? files.removeItem(at: takenRoot)
    guard empty(), !files.fileExists(atPath: takenRoot.path) else {
      prepared = false
      _ = Self.write(Data([1]), to: noteFile)
      return false
    }
    try? files.removeItem(at: noteFile)
    prepared = false
    return true
  }

  // MARK: - Files

  private func empty() -> Bool {
    try? files.removeItem(at: root)
    return !files.fileExists(atPath: root.path)
  }

  private static func write(_ data: Data, to noteFile: URL) -> Bool {
    do {
      try FileManager.default.createDirectory(at: noteFile.deletingLastPathComponent(), withIntermediateDirectories: true)
      try data.write(to: noteFile)
      // On another device there is no shared folder, because that is in no backup either.
      try keepOutOfBackups(noteFile)
      return true
    } catch {
      return false
    }
  }

  /// These two look at the thing itself: a link is neither a file nor a folder.
  private static func isFile(_ url: URL, _ key: URLResourceKey) -> Bool {
    let values = try? url.resourceValues(forKeys: [key])
    return (key == .isDirectoryKey ? values?.isDirectory : values?.isRegularFile) == true
  }
  private static func size(_ url: URL) -> Int? { (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize }

  private static func keepOutOfBackups(_ url: URL) throws {
    var place = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try place.setResourceValues(values)
  }
}
