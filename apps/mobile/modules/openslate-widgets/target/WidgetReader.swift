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

  /// What the widgets read of the file. A field that none of them knows is passed over.
  struct Snapshot: Decodable, Equatable {
    let version: Int
    /// Seconds since 1970, as `until` and `from`.
    let builtAt: Double
    let until: Double
    let events: [Event]
    let states: [State]
    /// The part that only the chore widget draws. Nil without one.
    var chores: Part<[Chores]>? = nil

    /// The chores of each day of the file. Nil when the file has none that can be used: only the chore widget is then
    /// without a file, and the calendar widgets go on (section 2.4).
    var choreDays: [Chores]? { chores?.value.flatMap { Self.areWhole($0, until: until) ? $0 : nil } }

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

    /// No day is longer: a clock change makes 25 hours, and 26 in Antarctica/Troll.
    static let longestDay: Double = 26 * 60 * 60

    /// False for days that the builder cannot have written: none, out of order, with a day missing before the next one or
    /// before `until`, one with neither a row nor the words for that, or a count that cannot be. With a day missing, the
    /// counts of the day before would be shown as its own.
    static func areWhole(_ days: [Chores], until: Double) -> Bool {
      guard let last = days.last else { return false }
      return until - last.from <= longestDay
        && zip(days, days.dropFirst()).allSatisfy { $0.from < $1.from && $1.from - $0.from <= longestDay }
        && days.allSatisfy { day in
          day.more >= 0 && (!day.rows.isEmpty || day.text != nil)
            && day.rows.allSatisfy { $0.total > 0 && $0.done >= 0 && $0.done <= $0.total }
        }
    }
  }

  /// A part of the file that is read for itself: when it cannot be read, the rest of the file stays.
  struct Part<Value: Decodable & Equatable>: Decodable, Equatable {
    let value: Value?
    init(_ value: Value) { self.value = value }
    init(from decoder: any Decoder) { value = try? Value(from: decoder) }
  }

  /// One person's chores on one day, or those of "Anyone".
  struct ChoreRow: Decodable, Equatable {
    let name: String
    /// The letter in the circle; nil for "Anyone".
    let mark: String?
    /// "#RRGGBB", or nil for the accent of the widget.
    let color: String?
    let done: Int
    let total: Int
    let say: String
    let link: String
  }

  /// The chores of one day.
  struct Chores: Decodable, Equatable {
    let from: Double
    /// "As of 3:40 PM", or "As of Tuesday".
    let note: String
    let rows: [ChoreRow]
    /// People who have chores and no row.
    let more: Int
    /// "No chores today" without rows.
    let text: String?
    /// The chore wall.
    let link: String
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
