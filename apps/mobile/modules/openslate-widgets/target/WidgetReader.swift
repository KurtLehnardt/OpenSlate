import Foundation

/// Reads the file that the app writes into the App Group (docs/specs/widgets.md, sections 2.2 and 2.4). The key, the
/// path and the limit are those of ../ios/WidgetFile.swift. It needs only Foundation, so that ../swift.test.ts can run it.
struct WidgetReader {
  static let groupKey = "OpenSlateAppGroup"
  static let path = "Library/Application Support/widgets/snapshot.json"
  static let limit = 64 * 1024
  /// The one version that this build understands.
  static let version = 1

  struct Snapshot: Decodable, Equatable {
    let version: Int
    /// Seconds since 1970.
    let builtAt: Double
  }

  enum Result: Equatable {
    case snapshot(Snapshot)
    /// No file, or one that this build cannot use: the app has to be opened.
    case nothing
    /// There is a file, but iOS does not hand it out: before the first unlock after a restart.
    case unreadable
  }

  let container: URL?

  static func inAppGroup(of bundle: Bundle = .main) -> WidgetReader {
    let group = bundle.object(forInfoDictionaryKey: groupKey) as? String
    return WidgetReader(container: group.flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) })
  }

  func read() -> Result {
    guard let container else { return .nothing }
    let data: Data
    do {
      data = try Data(contentsOf: container.appendingPathComponent(Self.path))
    } catch CocoaError.fileReadNoSuchFile {
      return .nothing
    } catch {
      return .unreadable
    }
    guard data.count <= Self.limit,
      let snapshot = try? JSONDecoder().decode(Snapshot.self, from: data),
      snapshot.version == Self.version
    else { return .nothing }
    return .snapshot(snapshot)
  }
}
