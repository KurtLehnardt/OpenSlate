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

  private let folder: URL
  /// A write and an erase never overlap.
  private let lock = NSLock()

  init(container: URL) {
    folder = container.appendingPathComponent(Self.folder, isDirectory: true)
  }

  /// Nil in a build without OPENSLATE_WIDGETS=1, which has no such key, and in one that was signed without the group.
  static func inAppGroup(of bundle: Bundle = .main) -> WidgetFile? {
    guard let group = bundle.object(forInfoDictionaryKey: groupKey) as? String,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return WidgetFile(container: container)
  }

  /// False when nothing was written. A reader sees the old file or the new one, never a part of one.
  func write(_ text: String) -> Bool {
    let data = Data(text.utf8)
    guard data.count <= Self.limit else { return false }
    lock.lock()
    defer { lock.unlock() }
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      // The folder and not the file: every atomic write makes a new file.
      var place = folder
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try place.setResourceValues(values)
      // Readable after the first unlock: the app also writes on a locked device, after a Siri command.
      try data.write(to: folder.appendingPathComponent(Self.name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return true
    } catch {
      return false
    }
  }

  /// True when there is no file afterwards, also when there was none.
  func clear() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    do {
      try FileManager.default.removeItem(at: folder.appendingPathComponent(Self.name))
      return true
    } catch CocoaError.fileNoSuchFile {
      return true
    } catch {
      return false
    }
  }
}
