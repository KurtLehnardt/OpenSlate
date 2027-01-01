import Foundation

/// When the chore widget shows what, and which rows each size lists (docs/specs/widgets.md, sections 2.3 and 5). The
/// counts are those of the file, which the app works out as the Today screen does. It needs only Foundation, so that
/// ../swift.test.ts can run it.

/// The chores of one day of the file.
struct ChoreDay: Equatable {
  typealias Row = WidgetReader.ChoreRow

  /// How many rows each size has at most.
  static let smallRows = 3
  static let mediumRows = 4
  static let largeRows = 8

  /// "As of 3:40 PM", or "As of Tuesday".
  let note: String
  /// Everybody with chores, then "Anyone", in the order of the Today screen.
  let rows: [Row]
  /// People who have chores and no row in the file.
  let more: Int
  /// "No chores today".
  let calm: String?
  /// The chore wall.
  let link: String

  init(_ day: WidgetReader.Chores) {
    self.init(note: day.note, rows: day.rows, more: day.more, calm: day.rows.isEmpty ? day.text : nil, link: day.link)
  }

  init(note: String, rows: [Row], more: Int = 0, calm: String? = nil, link: String) {
    self.note = note
    self.rows = rows
    self.more = bounded(more)
    self.calm = calm
    self.link = link
  }

  struct List: Equatable {
    let rows: [Row]
    /// People with chores who are not shown.
    let hidden: Int
  }

  func list(_ limit: Int) -> List {
    let shown = Array(rows.prefix(max(0, limit)))
    return List(rows: shown, hidden: more + rows.count - shown.count)
  }

  /// What VoiceOver reads where the whole widget is one element.
  func say(_ list: List) -> [String] {
    let counted = list.hidden > 0 ? [WidgetWords.more(list.hidden)] : []
    return (calm.map { [$0] } ?? list.rows.map(\.say) + counted) + [note]
  }
}

extension WidgetReader.ChoreRow {
  /// All of the day's chores are done: a check mark beside the count.
  var isDone: Bool { done >= total }
  /// "2 of 5".
  var count: String { WidgetWords.count(done: done, of: total) }
  /// How much of the bar is filled.
  var share: Double { total > 0 ? min(max(Double(done) / Double(total), 0), 1) : 0 }
}

typealias ChoreMoment = WidgetState<ChoreDay>
typealias ChorePlan = Plan<ChoreDay>

extension Plan where Content == ChoreDay {
  /// The timeline of the chore widget: one entry for each chore day of the file, and its end. Each day begins at a
  /// midnight, so the counts of yesterday are never shown as those of today, however late iOS asks.
  static func of(_ result: WidgetReader.Result, now: Double) -> Plan {
    switch result {
    case .nothing: return noFile(now: now)
    case .unreadable: return notYet(now: now)
    case .snapshot(let snapshot):
      guard let days = snapshot.choreDays else { return noFile(now: now) }
      return of(froms: days.map(\.from), until: snapshot.until, now: now, beginsDay: { _ in true }) { ChoreDay(days[$0]) }
    }
  }
}

extension ChoreDay: FileContent {
  static func plan(_ result: WidgetReader.Result, now: Double) -> ChorePlan { ChorePlan.of(result, now: now) }

  /// An invented family.
  static let sample = ChoreDay(
    note: "As of 3:40 PM",
    rows: [
      row("Mia", "M", "#2E7D32", 5, 5),
      row("Leo", "L", "#1565C0", 2, 5),
      row("Ada", "A", "#8E24AA", 1, 3),
      row("Anyone", nil, nil, 0, 2),
    ],
    link: ""
  )

  private static func row(_ name: String, _ mark: String?, _ color: String?, _ done: Int, _ total: Int) -> Row {
    Row(name: name, mark: mark, color: color, done: done, total: total, say: "\(name): \(done) of \(total) chores done", link: "")
  }
}
