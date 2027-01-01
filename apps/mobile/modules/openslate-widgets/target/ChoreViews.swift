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

/// How many rows to draw, and whether the widget's name stands above them. The name gives way before a row does.
private struct ChoreOption {
  let rows: Int
  let heading: Bool

  static func all(rows: Int) -> [ChoreOption] {
    stride(from: max(rows, 1), through: 1, by: -1).flatMap { [ChoreOption(rows: $0, heading: true), ChoreOption(rows: $0, heading: false)] }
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
    Fitting(options: ChoreOption.all(rows: min(day.rows.count, ChoreSize.small.rows))) { option in
      let list = day.list(option.rows)
      // A calm day has no row to make room for.
      VStack(alignment: .leading, spacing: 3) {
        if option.heading { Heading(WidgetWords.chores) }
        if let calm = day.calm {
          Text(calm).font(.headline).foregroundStyle(colors.text).fixedSize(horizontal: false, vertical: true)
        } else {
          let widest = Widest(list.rows)
          ForEach(list.rows.indices, id: \.self) { PersonRow(list.rows[$0], widest: widest, bar: false) }
          More(list.hidden)
        }
        Footer([day.note]).frame(maxHeight: .infinity, alignment: .bottom)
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

  var body: some View {
    Fitting(options: ChoreOption.all(rows: min(day.rows.count, size.rows))) { option in
      let list = day.list(option.rows)
      let widest = Widest(list.rows)
      VStack(alignment: .leading, spacing: size == .large ? 9 : 4) {
        // With too little width the name of the widget shrinks first, then the note. The count is never cut.
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          if option.heading { Heading(WidgetWords.chores).layoutPriority(1) }
          Spacer(minLength: 0)
          Text(day.note).font(.caption2).foregroundStyle(colors.secondary).lineLimit(1).minimumScaleFactor(0.7).layoutPriority(2)
          // The medium size has no room for a line of its own.
          if size == .medium { More(list.hidden).fixedSize().layoutPriority(3) }
        }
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

/// The widest count of a list, so that the counts and the bars of its rows stand under each other.
private struct Widest {
  let count: String
  let done: Bool

  init(_ rows: [ChoreDay.Row]) {
    count = rows.map(\.count).max { $0.count < $1.count } ?? ""
    done = rows.contains(where: \.isDone)
  }
}

/// One person. The first layout that fits in the width is taken, so that the count is whole at every size of text.
private struct PersonRow: View {
  let row: ChoreDay.Row
  let widest: Widest
  let bar: Bool
  private var colors = WidgetColors()
  @ScaledMetric(relativeTo: .footnote) private var nameWidth = 78.0

  init(_ row: ChoreDay.Row, widest: Widest, bar: Bool) {
    self.row = row
    self.widest = widest
    self.bar = bar
  }

  private var name: some View {
    Text(row.name).font(.footnote).foregroundStyle(colors.text).lineLimit(1).privacySensitive()
  }

  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 6) {
        Mark(row)
        if bar {
          name.frame(width: nameWidth, alignment: .leading)
          ProgressBar(row).frame(minWidth: 40, idealWidth: 40, maxWidth: .infinity)
        } else {
          // As much of the name as there is room for, and at least a few letters.
          name.frame(minWidth: 34, idealWidth: 34, maxWidth: .infinity, alignment: .leading)
        }
        Count(row, widest: widest)
      }
      HStack(spacing: 6) {
        Mark(row)
        stacked
        Spacer(minLength: 0)
      }
      HStack(spacing: 0) {
        stacked
        Spacer(minLength: 0)
      }
      // The last one, taken also when it does not fit: the text stops growing.
      HStack(spacing: 0) {
        stacked
        Spacer(minLength: 0)
      }
      .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
  }

  /// The count under the name.
  private var stacked: some View {
    VStack(alignment: .leading, spacing: 0) {
      name.frame(minWidth: 34, idealWidth: 34, alignment: .leading)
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
      // Keeps the room of the widest count of the list.
      if let widest { words(widest.count, done: widest.done).hidden() }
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
