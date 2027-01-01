import SwiftUI
import WidgetKit

/// How the chore widget looks (docs/specs/widgets.md, sections 5 and 6). A row is the mark of the person, the name, the
/// bar (not on the small size) and the count, with a check mark when all are done. The count is never cut.

enum ChoreSize {
  case small, medium, large

  var rows: Int {
    switch self {
    case .small: return ChoreDay.smallRows
    case .medium: return ChoreDay.mediumRows
    case .large: return ChoreDay.largeRows
    }
  }
}

struct ChoresView: View {
  let moment: ChoreMoment
  let size: ChoreSize

  var body: some View {
    if case .day(let day) = moment {
      Group {
        if size == .small {
          SmallChores(day: day)
        } else {
          ChoreList(day: day, size: size)
        }
      }
      // The only place that a tap on the small size opens, and what a tap beside a row of the others opens.
      .widgetURL(WidgetLink.url(day.link, or: day.link))
    } else {
      Notice(moment, symbol: "checklist")
    }
  }
}

/// The numbers of rows to try, the most first. Two people stay before the text grows further, so that the widget does
/// not become one person's; `last` is for when not even that fits at the smallest of these sizes of text.
private func rowCounts(upTo limit: Int) -> (first: [Int], last: [Int]) {
  let most = max(limit, 1), fewest = min(most, 2)
  return (Array(stride(from: most, through: fewest, by: -1)), fewest > 1 ? [1] : [])
}

/// How many rows to draw, and whether the widget's name stands above them. The name gives way before a row does.
private struct ChoreOption {
  let rows: Int
  let heading: Bool

  static func of(_ rows: [Int]) -> [ChoreOption] {
    rows.flatMap { [ChoreOption(rows: $0, heading: true), ChoreOption(rows: $0, heading: false)] }
  }
}

private struct SmallChores: View {
  let day: ChoreDay
  private var colors = WidgetColors()
  @Environment(\.redactionReasons) private var redaction

  init(day: ChoreDay) { self.day = day }

  private var spoken: String {
    let list = day.list(ChoreSize.small.rows)
    let words = redaction.contains(.privacy) ? [WidgetWords.hidden, day.note] : day.say(list)
    return words.joined(separator: ". ")
  }

  var body: some View {
    let counts = rowCounts(upTo: min(day.rows.count, ChoreSize.small.rows))
    Fitting(options: ChoreOption.of(counts.first), otherwise: ChoreOption.of(counts.last)) { option in
      let list = day.list(option.rows)
      // A calm day has no row to make room for.
      VStack(alignment: .leading, spacing: 3) {
        // The name of the widget stops growing early, so that it does not stand huge above small rows.
        if option.heading { Heading(WidgetWords.chores).dynamicTypeSize(...DynamicTypeSize.accessibility1) }
        if let calm = day.calm {
          Text(calm).font(.headline).foregroundStyle(colors.text).fixedSize(horizontal: false, vertical: true)
        } else {
          let widest = Widest(list.rows)
          ForEach(list.rows.indices, id: \.self) { PersonRow(list.rows[$0], widest: widest, bar: false) }
          More(list.hidden)
        }
        // The note stops growing early, as the header of the other sizes does: the rows need the room.
        Footer([day.note], lines: 1).dynamicTypeSize(...DynamicTypeSize.accessibility1).frame(maxHeight: .infinity, alignment: .bottom)
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(spoken)
    .accessibilityHint(WidgetWords.opensChores)
  }
}

/// The medium and the large size: each row leads to that person on the chore wall.
private struct ChoreList: View {
  let day: ChoreDay
  let size: ChoreSize
  private var colors = WidgetColors()

  init(day: ChoreDay, size: ChoreSize) {
    self.day = day
    self.size = size
  }

  /// The name of the widget, the note and, on the medium size, which has no room for a line of its own, the rest.
  private func header(name: Bool, hidden: Int) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      if name { Heading(WidgetWords.chores).fixedSize() }
      Spacer(minLength: 0)
      Text(day.note).font(.caption2).foregroundStyle(colors.secondary).lineLimit(1).minimumScaleFactor(0.7)
      if size == .medium { More(hidden).fixedSize().layoutPriority(3) }
    }
  }

  var body: some View {
    let counts = rowCounts(upTo: min(day.rows.count, size.rows))
    Fitting(options: counts.first, otherwise: counts.last) { rows in
      let list = day.list(rows)
      let widest = Widest(list.rows)
      VStack(alignment: .leading, spacing: size == .large ? 9 : 4) {
        // Without the width for both, the name of the widget is left out and not cut. The header stops growing early:
        // the rows need the room.
        ViewThatFits(in: .horizontal) {
          header(name: true, hidden: list.hidden)
          header(name: false, hidden: list.hidden)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        if let calm = day.calm {
          HStack(spacing: 6) {
            Image(systemName: "checklist").foregroundStyle(colors.label).accessibilityHidden(true)
            Text(calm).font(.headline).foregroundStyle(colors.text).fixedSize(horizontal: false, vertical: true)
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .accessibilityElement(children: .combine)
        } else {
          ForEach(list.rows.indices, id: \.self) { i in
            Spoken(say: list.rows[i].say, link: list.rows[i].link, day: day.link, hint: WidgetWords.opensChores) {
              PersonRow(list.rows[i], widest: widest, bar: true)
            }
          }
          if size == .large { More(list.hidden) }
        }
      }
      .frame(maxHeight: .infinity, alignment: .top)
    }
  }
}

/// The longest counts of a list, with and without the check mark. Every row keeps the room of both, so that the counts
/// and the bars stand under each other and all rows take the same layout.
private struct Widest {
  let done: String?
  let open: String?

  init(_ rows: [ChoreDay.Row]) {
    let longest = { (rows: [ChoreDay.Row]) in rows.map(\.count).max { $0.count < $1.count } }
    done = longest(rows.filter(\.isDone))
    open = longest(rows.filter { !$0.isDone })
  }
}

/// One person. The first layout that fits in the width is taken, so that the count is whole at every size of text. With
/// less room the bar goes first, then the mark, and then the count moves under the name.
private struct PersonRow: View {
  let row: ChoreDay.Row
  let widest: Widest
  let bar: Bool
  private var colors = WidgetColors()
  @ScaledMetric(relativeTo: .footnote) private var nameWidth = 78.0
  /// The width of a few letters of a name, at the size of the text.
  @ScaledMetric(relativeTo: .footnote) private var fewLetters = 28.0

  init(_ row: ChoreDay.Row, widest: Widest, bar: Bool) {
    self.row = row
    self.widest = widest
    self.bar = bar
  }

  private var name: some View {
    Text(row.name).font(.footnote).foregroundStyle(colors.text).lineLimit(1).privacySensitive()
  }

  /// As much of the name as there is room for, and at least a few letters.
  private var shortName: some View {
    name.frame(minWidth: fewLetters, idealWidth: fewLetters, maxWidth: .infinity, alignment: .leading)
  }

  var body: some View {
    ViewThatFits(in: .horizontal) {
      if bar {
        HStack(spacing: 6) {
          Mark(row)
          name.frame(width: nameWidth, alignment: .leading)
          ProgressBar(row).frame(minWidth: 40, idealWidth: 40, maxWidth: .infinity)
          Count(row, widest: widest)
        }
      }
      HStack(spacing: 4) {
        Mark(row)
        shortName
        Count(row, widest: widest)
      }
      HStack(spacing: 4) {
        shortName
        Count(row, widest: widest)
      }
      HStack(spacing: 6) {
        Mark(row)
        stacked
      }
      stacked
      // Where the largest text does not fit, a large one before a much smaller one.
      stacked.dynamicTypeSize(...DynamicTypeSize.accessibility2)
      // The last one, taken also when it does not fit: the text stops growing.
      stacked.dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
  }

  /// The count under the name.
  private var stacked: some View {
    VStack(alignment: .leading, spacing: 0) {
      shortName
      Count(row)
    }
  }
}

/// The letter of the person in a circle of their colour, or a symbol for "Anyone".
private struct Mark: View {
  let row: ChoreDay.Row
  private var colors = WidgetColors()
  @ScaledMetric(relativeTo: .footnote) private var scaled = 17.0

  init(_ row: ChoreDay.Row) { self.row = row }

  var body: some View {
    let size = min(scaled, 28)
    ZStack {
      Circle().fill(colors.event(row.color).opacity(0.2)).widgetAccentable()
      Circle().strokeBorder(colors.event(row.color), lineWidth: 1.5).widgetAccentable()
      Group {
        if let mark = row.mark {
          Text(mark).font(.caption2.weight(.bold)).lineLimit(1).minimumScaleFactor(0.3).privacySensitive()
        } else {
          Image(systemName: "person.2.fill").resizable().scaledToFit().padding(.horizontal, 1)
        }
      }
      .foregroundStyle(colors.text)
      .padding(2.5)
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

/// How much is done. The count beside it says the same in numbers.
private struct ProgressBar: View {
  let row: ChoreDay.Row
  private var colors = WidgetColors()
  @Environment(\.redactionReasons) private var redaction

  init(_ row: ChoreDay.Row) { self.row = row }

  var body: some View {
    let share = redaction.contains(.privacy) ? 0 : row.share
    GeometryReader { space in
      ZStack(alignment: .leading) {
        Capsule().fill(Color.primary.opacity(0.15))
        Capsule().fill(colors.event(row.color)).frame(width: space.size.width * share).widgetAccentable()
      }
    }
    .frame(height: 6)
    .accessibilityHidden(true)
  }
}

/// "2 of 5", and a check mark when all are done: not only a colour.
private struct Count: View {
  let row: ChoreDay.Row
  var widest: Widest?
  private var colors = WidgetColors()
  @Environment(\.redactionReasons) private var redaction

  init(_ row: ChoreDay.Row, widest: Widest? = nil) {
    self.row = row
    self.widest = widest
  }

  var body: some View {
    ZStack(alignment: .trailing) {
      // Keeps the room of the widest counts of the list.
      if let count = widest?.done { words(count, done: true).hidden() }
      if let count = widest?.open { words(count, done: false).hidden() }
      words(row.count, done: row.isDone && !redaction.contains(.privacy))
    }
    .fixedSize()
  }

  private func words(_ count: String, done: Bool) -> some View {
    HStack(spacing: 3) {
      if done { Image(systemName: "checkmark.circle.fill").font(.caption2).foregroundStyle(colors.label).widgetAccentable().accessibilityHidden(true) }
      Text(count).font(.footnote.weight(.semibold).monospacedDigit()).foregroundStyle(colors.text).lineLimit(1).privacySensitive()
    }
  }
}
