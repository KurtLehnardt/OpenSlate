import Foundation

/// Reads the file that the app writes into the App Group (docs/specs/widgets.md, sections 2.2 to 2.4). The key, the
/// path and the limit are those of ../ios/WidgetFile.swift, and the fields those of lib/widgets/snapshot.ts. It needs
/// only Foundation, so that ../swift.test.ts can run it.
struct WidgetReader {
  static let groupKey = "OpenSlateAppGroup"
  static let path = "Library/Application Support/widgets/snapshot.json"
  static let limit = 64 * 1024
  /// The one version that this build understands.
  static let version = 1

  /// What the calendar widgets read of the file. Other fields, such as `chores`, are passed over.
  struct Snapshot: Decodable, Equatable {
    let version: Int
    /// Seconds since 1970, as `until` and `from`.
    let builtAt: Double
    let until: Double
    let events: [Event]
    let states: [State]

    /// Nil for an index that the file does not have.
    func event(_ index: Int) -> Event? { events.indices.contains(index) ? events[index] : nil }

    /// A file that the builder cannot have written: no state, or an index without its event.
    var isWhole: Bool {
      !states.isEmpty
        && states.allSatisfy { state in
          let used = state.allDay + state.running + state.later + (state.after?.events ?? []) + [state.card.event].compactMap { $0 }
          return used.allSatisfy(events.indices.contains)
        }
    }
  }

  /// One event as one line says it. All of it is finished text.
  struct Event: Decodable, Equatable {
    let title: String
    let lead: String
    let time: String
    /// "#RRGGBB", or nil for the accent of the widget.
    let color: String?
    let say: String
    let link: String
  }

  struct Card: Decodable, Equatable {
    /// "next", "now", "over" or "empty".
    let kind: String
    let label: String?
    let event: Int?
    let text: String?
  }

  struct After: Decodable, Equatable {
    let day: String
    let dayLink: String
    let events: [Int]
    let more: Int
  }

  struct State: Decodable, Equatable {
    let from: Double
    let day: String
    let dayLink: String
    let note: String?
    let unread: String?
    let card: Card
    let allDay: [Int]
    let running: [Int]
    let later: [Int]
    let more: Int
    let after: After?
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
    return Self.parse(data)
  }

  static func parse(_ data: Data) -> Result {
    guard data.count <= limit,
      let snapshot = try? JSONDecoder().decode(Snapshot.self, from: data),
      snapshot.version == version,
      snapshot.isWhole
    else { return .nothing }
    return .snapshot(snapshot)
  }
}
