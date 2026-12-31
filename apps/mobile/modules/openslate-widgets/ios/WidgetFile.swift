import Foundation

/// The one file that the app shares with its widgets (docs/specs/widgets.md, section 2.2). The app writes it, the
/// widgets only read it (../target/WidgetReader.swift, which has the same key, path and limit).
///
/// It needs only Foundation, so that ../swift.test.ts can run it. Nothing here logs, and no error leaves it: an error
/// of iOS can name a path, and the caller only needs to know whether it worked.
final class WidgetFile: @unchecked Sendable {
  static let groupKey = "OpenSlateAppGroup"
  static let folder = "Library/Application Support/widgets"
  static let name = "snapshot.json"
  static let limit = 64 * 1024
  /// In the app's own storage, beside nothing of the family: the shared file was written and not deleted since. A later
  /// build without the App Group cannot see the shared file, and this is how it knows that there may be one (section 2.5).
  static let note = "openslate-widget-file"

  private let folder: URL
  private let note: URL
  /// A write and an erase never overlap.
  private let lock = NSLock()

  init(container: URL, own: URL) {
    folder = container.appendingPathComponent(Self.folder, isDirectory: true)
    note = own.appendingPathComponent(Self.note)
  }

  /// The app's own storage.
  static var own: URL { URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true).appendingPathComponent("Library/Application Support", isDirectory: true) }

  /// Nil in a build without OPENSLATE_WIDGETS=1, which has no such key, and in one that was signed without the group.
  static func inAppGroup(of bundle: Bundle = .main) -> WidgetFile? {
    guard let group = bundle.object(forInfoDictionaryKey: groupKey) as? String,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return WidgetFile(container: container, own: own)
  }

  /// For a build that cannot reach the shared file: an earlier one wrote it, and nobody has deleted it since.
  static func mayBeLeft(own: URL = WidgetFile.own) -> Bool {
    FileManager.default.fileExists(atPath: own.appendingPathComponent(note).path)
  }

  /// Nil when there is no file, or iOS does not hand it out.
  func read() -> String? {
    lock.lock()
    defer { lock.unlock() }
    return try? String(contentsOf: folder.appendingPathComponent(Self.name), encoding: .utf8)
  }

  /// False when nothing was written. A reader sees the old file or the new one, never a part of one.
  func write(_ text: String) -> Bool {
    let data = Data(text.utf8)
    guard data.count <= Self.limit else { return false }
    lock.lock()
    defer { lock.unlock() }
    do {
      // First, so that there is never a file without it.
      try writeNote()
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      // The folder and not the file: every atomic write makes a new file.
      try Self.keepOutOfBackups(folder)
      // Readable after the first unlock: the app also writes on a locked device, after a Siri command.
      try data.write(to: folder.appendingPathComponent(Self.name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return true
    } catch {
      return false
    }
  }

  /// True when there is no file afterwards, also when there was none. The app waits for the answer on its JavaScript
  /// thread, so a write that hangs must not hold this up for long.
  func clear() -> Bool {
    guard lock.lock(before: Date(timeIntervalSinceNow: 1)) else { return false }
    defer { lock.unlock() }
    do {
      try FileManager.default.removeItem(at: folder.appendingPathComponent(Self.name))
    } catch CocoaError.fileNoSuchFile {
      // There was none.
    } catch {
      return false
    }
    // When only this fails, a later build says that a file may be left. That is the safe side.
    try? FileManager.default.removeItem(at: note)
    return true
  }

  private func writeNote() throws {
    guard !FileManager.default.fileExists(atPath: note.path) else { return }
    try FileManager.default.createDirectory(at: note.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data().write(to: note, options: [.completeFileProtectionUntilFirstUserAuthentication])
    // On another device there is no shared file, because that is in no backup either.
    try Self.keepOutOfBackups(note)
  }

  private static func keepOutOfBackups(_ url: URL) throws {
    var place = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try place.setResourceValues(values)
  }
}
