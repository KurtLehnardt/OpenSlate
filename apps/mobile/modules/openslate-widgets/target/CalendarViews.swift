import SwiftUI
import WidgetKit

/// How the calendar widgets look (docs/specs/widgets.md, sections 5 and 6): as the Today screen does, in the app's Light
/// and Dark themes. iOS takes the colours away in the tinted and clear looks, so nothing is said by colour alone.
/// Everything that can fill a widget more than it holds is drawn by `Fitting`, so that no line is cut in half.

/// The colours of theme/themes.ts, which ../../files.test.ts compares. In a look without colours all are the system's.
struct WidgetColors: DynamicProperty {
  @Environment(\.colorScheme) private var scheme
  @Environment(\.widgetRenderingMode) private var mode

  static let light = (surface: "#FFFFFF", primaryLight: "#F5F5F5", primaryDark: "#121212", textPrimary: "#0A0A0A", textSecondary: "#707070", primary: "#171717")
  static let dark = (surface: "#171717", primaryLight: "#262626", primaryDark: "#ECECEC", textPrimary: "#FAFAFA", textSecondary: "#A1A1A1", primary: "#E5E5E5")

  static func hex(_ text: String?) -> Color? {
    guard let text, text.hasPrefix("#"), text.count == 7, let value = UInt32(text.dropFirst(), radix: 16) else { return nil }
    return Color(.sRGB, red: Double(value >> 16 & 0xff) / 255, green: Double(value >> 8 & 0xff) / 255, blue: Double(value & 0xff) / 255)
  }

  /// False in StandBy and on the Lock Screen of an iPad, where iOS takes the background away: a colour chosen for it
  /// could not be read there.
  @Environment(\.showsWidgetContainerBackground) private var onBackground

  private var fullColor: Bool { mode == .fullColor && onBackground }
  private func pick(_ light: String, _ dark: String, or other: Color) -> Color {
    fullColor ? Self.hex(scheme == .dark ? dark : light) ?? other : other
  }

  var background: Color { Self.hex(scheme == .dark ? Self.dark.surface : Self.light.surface) ?? .clear }
  var card: Color { pick(Self.light.primaryLight, Self.dark.primaryLight, or: Color.primary.opacity(0.14)) }
  var label: Color { pick(Self.light.primaryDark, Self.dark.primaryDark, or: .primary) }
  var text: Color { pick(Self.light.textPrimary, Self.dark.textPrimary, or: .primary) }
  var secondary: Color { pick(Self.light.textSecondary, Self.dark.textSecondary, or: Color.primary.opacity(0.8)) }
  /// The colour of an event: its own, else the accent.
  func event(_ color: String?) -> Color {
    fullColor ? Self.hex(color) ?? Self.hex(scheme == .dark ? Self.dark.primary : Self.light.primary) ?? .primary : .primary
  }
}

/// The first of the layouts that fits in the height. Lines are left out first; only then does the text stop growing.
/// Nothing around it may fix its height (`fixedSize`): it would not learn the height and always take the first.
private struct Fitting<Option, Content: View>: View {
  let options: [Option]
  /// Tried only when none of `options` fits, however small the text.
  var otherwise: [Option] = []
  var alignment = Alignment.topLeading
  @ViewBuilder let content: (Option) -> Content

  private let largest: [DynamicTypeSize] = [.accessibility5, .accessibility2, .xxxLarge, .xLarge, .large]

  var body: some View {
    ViewThatFits(in: .vertical) {
      // One list and not two nested ones: ViewThatFits ends the process when two children have the same id.
      ForEach(0..<largest.count * options.count, id: \.self) { i in
        content(options[i % options.count]).dynamicTypeSize(...largest[i / options.count])
      }
      ForEach(largest.count * options.count..<largest.count * options.count + otherwise.count, id: \.self) { i in
        content(otherwise[i - largest.count * options.count]).dynamicTypeSize(...DynamicTypeSize.large)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment)
  }
}

/// One line or card: one element for VoiceOver, which reads `say`, and a link of its own where the size has them.
private struct Spoken<Content: View>: View {
  let say: String
  let link: String
  let day: String
  @ViewBuilder let content: Content
  @Environment(\.redactionReasons) private var redaction

  private var label: String { redaction.contains(.privacy) ? WidgetWords.hidden : say }

  var body: some View {
    if let url = WidgetLink.url(link, or: day) {
      // A Link centres the lines of its text unless its content says otherwise.
      Link(destination: url) { content.multilineTextAlignment(.leading) }
        .accessibilityLabel(label)
        .accessibilityHint(link.contains("/calendar?") || link.isEmpty ? WidgetWords.opensDay : WidgetWords.opensEvent)
    } else {
      content.accessibilityElement(children: .ignore).accessibilityLabel(label)
    }
  }
}

private struct Bar: View {
  let color: String?
  private var colors = WidgetColors()

  init(color: String?) { self.color = color }

  var body: some View {
    RoundedRectangle(cornerRadius: 2).fill(colors.event(color)).frame(width: 4).widgetAccentable().accessibilityHidden(true)
  }
}

/// The time of an event. It wraps as far as it has to, and is never cut.
private struct Time: View {
  let text: String
  private var colors = WidgetColors()

  init(_ text: String) { self.text = text }

  var body: some View {
    Text(text).font(.subheadline).foregroundStyle(colors.secondary).fixedSize(horizontal: false, vertical: true).privacySensitive()
  }
}

/// The colour bar, the title and the time.
private struct EventText: View {
  let line: WidgetDay.Line
  let titleLines: Int
  private var colors = WidgetColors()

  init(_ line: WidgetDay.Line, titleLines: Int) {
    self.line = line
    self.titleLines = titleLines
  }

  var body: some View {
    HStack(spacing: 7) {
      Bar(color: line.color)
      VStack(alignment: .leading, spacing: 1) {
        Text(line.title).font(.headline).foregroundStyle(colors.text).lineLimit(titleLines).minimumScaleFactor(0.8).fixedSize(horizontal: false, vertical: true).privacySensitive()
        Time(line.time)
      }
      Spacer(minLength: 0)
    }
    .fixedSize(horizontal: false, vertical: true)
  }
}

private struct EventLabel: View {
  let text: String
  private var colors = WidgetColors()

  init(_ text: String) { self.text = text }

  var body: some View {
    Text(text).font(.footnote.weight(.semibold)).foregroundStyle(colors.label).lineLimit(1).minimumScaleFactor(0.6).fixedSize(horizontal: false, vertical: true).widgetAccentable()
  }
}

/// "Some calendars could not be loaded" and "As of Tuesday".
private struct Footer: View {
  let words: [String]
  private var colors = WidgetColors()

  init(_ words: [String?]) { self.words = words.compactMap { $0 } }

  var body: some View {
    if !words.isEmpty {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(words.indices, id: \.self) { Text(words[$0]).lineLimit(2).minimumScaleFactor(0.7) }
      }
      .font(.caption2)
      .foregroundStyle(colors.secondary)
      .fixedSize(horizontal: false, vertical: true)
    }
  }
}

private struct More: View {
  let count: Int
  private var colors = WidgetColors()

  init(_ count: Int) { self.count = count }

  var body: some View {
    if count > 0 {
      Text(WidgetWords.more(count)).font(.footnote.weight(.semibold)).foregroundStyle(colors.secondary).lineLimit(1).fixedSize(horizontal: false, vertical: true).privacySensitive()
    }
  }
}

/// The card with the event of the state, or the calm words.
private struct Card: View {
  let day: WidgetDay
  let line: WidgetDay.Line?
  let titleLines: Int
  private var colors = WidgetColors()

  init(_ day: WidgetDay, line: WidgetDay.Line?, titleLines: Int) {
    self.day = day
    self.line = line
    self.titleLines = titleLines
  }

  var body: some View {
    if let line {
      let label = day.label ?? ""
      Spoken(say: label.isEmpty || line.say.hasPrefix(label) ? line.say : "\(label): \(line.say)", link: line.link, day: day.link) {
        VStack(alignment: .leading, spacing: 2) {
          if !label.isEmpty { EventLabel(label) }
          EventText(line, titleLines: titleLines)
        }
        .modifier(CardFrame())
      }
    } else if let calm = day.calm {
      HStack(spacing: 6) {
        Image(systemName: "sun.max").foregroundStyle(colors.label).accessibilityHidden(true)
        Text(calm).font(.headline).foregroundStyle(colors.text).fixedSize(horizontal: false, vertical: true)
      }
      .modifier(CardFrame())
      .accessibilityElement(children: .combine)
    }
  }
}

/// "Some calendars could not be loaded", where there is no event to show. The widget never says then that nothing is
/// planned.
private struct UnreadCard: View {
  let words: String
  private var colors = WidgetColors()

  init(_ words: String) { self.words = words }

  var body: some View {
    Text(words).font(.subheadline).foregroundStyle(colors.text).fixedSize(horizontal: false, vertical: true).modifier(CardFrame())
  }
}

private struct CardFrame: ViewModifier {
  private var colors = WidgetColors()

  func body(content: Content) -> some View {
    content
      .padding(.horizontal, 9)
      .padding(.vertical, 7)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(colors.card, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
  }
}

/// Time, colour bar, title. `stacked` puts the time above the title, as large text does by itself.
private struct EventRow: View {
  let row: WidgetDay.Row
  let day: String
  var stacked = false
  private var colors = WidgetColors()
  @Environment(\.dynamicTypeSize) private var size
  @ScaledMetric(relativeTo: .footnote) private var leadWidth = 58.0

  init(_ row: WidgetDay.Row, day: String, stacked: Bool = false) {
    self.row = row
    self.day = day
    self.stacked = stacked
  }

  var body: some View {
    let lead = Text(row.line.lead).font(.footnote.weight(.semibold)).foregroundStyle(row.isNow ? colors.label : colors.secondary).lineLimit(1).privacySensitive()
    let title = Text(row.line.title).font(.footnote).foregroundStyle(colors.text).lineLimit(1).privacySensitive()
    Spoken(say: row.line.say, link: row.line.link, day: day) {
      HStack(spacing: 6) {
        if stacked || size.isAccessibilitySize {
          Bar(color: row.line.color)
          VStack(alignment: .leading, spacing: 0) {
            lead.minimumScaleFactor(0.6)
            title
          }
        } else {
          lead.fixedSize().frame(minWidth: leadWidth, alignment: .leading)
          Bar(color: row.line.color)
          title
        }
        Spacer(minLength: 0)
      }
      .fixedSize(horizontal: false, vertical: true)
    }
  }
}

/// An event that covers the whole day, on its colour as on the Today screen.
private struct AllDayRow: View {
  let line: WidgetDay.Line
  let day: String
  private var colors = WidgetColors()

  init(_ line: WidgetDay.Line, day: String) {
    self.line = line
    self.day = day
  }

  var body: some View {
    Spoken(say: line.say, link: line.link, day: day) {
      HStack(spacing: 6) {
        Text(line.title).font(.footnote.weight(.semibold)).foregroundStyle(colors.text).lineLimit(1).privacySensitive()
        Spacer(minLength: 0)
        Text(line.time).font(.caption2).foregroundStyle(colors.text).lineLimit(1).fixedSize().privacySensitive()
      }
      .padding(.horizontal, 9)
      .padding(.vertical, 4)
      .background(colors.event(line.color).opacity(0.2), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    }
  }
}

/// What is shown without a day of the file.
private struct Notice: View {
  let moment: WidgetMoment
  private var colors = WidgetColors()

  init(_ moment: WidgetMoment) { self.moment = moment }

  var body: some View {
    let words = moment == .old ? WidgetWords.update : moment == .nothing ? WidgetWords.fill : nil
    VStack(spacing: 6) {
      if let words {
        Fitting(options: [true, false], alignment: .center) { symbol in
          VStack(spacing: 6) {
            if symbol { Image(systemName: "calendar").font(.title2).accessibilityHidden(true) }
            Text(words).font(.subheadline).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
          }
          .frame(maxWidth: .infinity)
        }
      } else {
        Text(verbatim: "–").font(.title3).accessibilityLabel(WidgetWords.hidden)
      }
    }
    .foregroundStyle(colors.secondary)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// "Next event", the small size.
struct NextEventView: View {
  let moment: WidgetMoment

  var body: some View {
    if case .day(let day) = moment {
      SmallDay(day: day)
    } else {
      Notice(moment)
    }
  }
}

private struct SmallDay: View {
  let day: WidgetDay
  private var colors = WidgetColors()
  @Environment(\.redactionReasons) private var redaction

  init(day: WidgetDay) { self.day = day }

  private struct Option {
    let calm: Bool
    let titleLines: Int
  }

  private var spoken: String {
    let small = day.small
    let event = small.line.map { line in
      let label = small.label ?? ""
      return label.isEmpty || line.say.hasPrefix(label) ? line.say : "\(label): \(line.say)"
    }
    let words = redaction.contains(.privacy) ? [WidgetWords.hidden] : [small.calm, event]
    return (words + [day.unread, day.note]).compactMap { $0 }.joined(separator: ". ")
  }

  var body: some View {
    let small = day.small
    Fitting(options: [Option(calm: true, titleLines: 3), Option(calm: true, titleLines: 2), Option(calm: false, titleLines: 3), Option(calm: false, titleLines: 2)], otherwise: [Option(calm: false, titleLines: 1)]) { option in
      VStack(alignment: .leading, spacing: 3) {
        if let calm = small.calm, small.line == nil {
          Text(calm).font(.headline).foregroundStyle(colors.text).fixedSize(horizontal: false, vertical: true)
        } else if let calm = small.calm, option.calm {
          Text(calm).font(.caption).foregroundStyle(colors.secondary).lineLimit(2).fixedSize(horizontal: false, vertical: true)
        }
        if let label = small.label { EventLabel(label) }
        if let line = small.line { EventText(line, titleLines: option.titleLines) }
        Footer([day.unread, day.note]).frame(maxHeight: .infinity, alignment: .bottom)
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(spoken)
    .accessibilityHint(small.line == nil ? WidgetWords.opensDay : WidgetWords.opensEvent)
    .widgetURL(WidgetLink.url(small.link, or: day.link))
  }
}

/// "Today", the medium and the large size. A tap beside a card or a line opens the day in the calendar.
struct TodayView: View {
  let moment: WidgetMoment
  let large: Bool

  var body: some View {
    if case .day(let day) = moment {
      Group {
        if large {
          LargeDay(day: day)
        } else {
          MediumDay(day: day)
        }
      }
      .widgetURL(WidgetLink.url(day.link, or: day.link))
    } else {
      Notice(moment)
    }
  }
}

private struct Heading: View {
  let text: String
  private var colors = WidgetColors()

  init(_ text: String) { self.text = text }

  var body: some View {
    Text(text).font(.footnote.weight(.bold)).foregroundStyle(colors.text).lineLimit(1).minimumScaleFactor(0.6).fixedSize(horizontal: false, vertical: true)
  }
}

private struct MediumDay: View {
  let day: WidgetDay

  private struct Option {
    let rows: Int
    let titleLines: Int
  }

  var body: some View {
    let listed = [Option(rows: 2, titleLines: 2), Option(rows: 2, titleLines: 1), Option(rows: 1, titleLines: 1)]
    let bare = [Option(rows: 0, titleLines: 1)]
    // With nothing timed left, the lines beside the card (all-day events or the next day) are kept before the text grows.
    let keepsLines = day.isCalm && (day.next != nil || (day.card == nil && !day.allDay.isEmpty))
    Fitting(options: keepsLines ? listed : listed + bare, otherwise: keepsLines ? bare : []) { option in
      MediumLayout(day: day, rows: option.rows, titleLines: option.titleLines)
    }
  }
}

/// Two columns: the card, and beside it the lines. Large text has one column and no lines of today.
private struct MediumLayout: View {
  let day: WidgetDay
  let rows: Int
  let titleLines: Int
  private var colors = WidgetColors()
  @Environment(\.dynamicTypeSize) private var size

  init(day: WidgetDay, rows: Int, titleLines: Int) {
    self.day = day
    self.rows = rows
    self.titleLines = titleLines
  }

  var body: some View {
    let content = day.medium(rows: size.isAccessibilitySize && !day.isCalm ? 0 : rows)
    let beside = !content.rows.isEmpty || content.next != nil
    // With nothing to put on the card, the words about the unread calendar take its place.
    let alone = content.card == nil && day.calm == nil
    VStack(alignment: .leading, spacing: 5) {
      // With too little width the heading shrinks first, then the note. The count is never cut.
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Heading(day.title).layoutPriority(1)
        Spacer(minLength: 0)
        if let note = day.note {
          Text(note).font(.caption2).foregroundStyle(colors.secondary).lineLimit(1).minimumScaleFactor(0.7).layoutPriority(2)
        }
        // "+ 2 more" counts events of today, so it never stands under the next day.
        if content.rows.isEmpty { More(content.hidden).fixedSize().layoutPriority(3) }
      }
      HStack(alignment: .top, spacing: 8) {
        if alone {
          if let unread = day.unread { UnreadCard(unread) }
        } else {
          Card(day, line: content.card, titleLines: titleLines)
        }
        if beside {
          VStack(alignment: .leading, spacing: 4) {
            if let next = content.next {
              Heading(next.day)
              ForEach(next.events.indices, id: \.self) { EventRow(WidgetDay.Row(line: next.events[$0], isNow: false), day: next.link, stacked: true) }
            }
            ForEach(content.rows.indices, id: \.self) { EventRow(content.rows[$0], day: day.link, stacked: true) }
            if !content.rows.isEmpty { More(content.hidden) }
          }
          // The card needs the room for its times; a title of a line may be cut.
          .frame(maxWidth: 118, alignment: .leading)
        }
      }
      Footer([alone ? nil : day.unread]).frame(maxHeight: .infinity, alignment: .bottom)
    }
  }
}

private struct LargeDay: View {
  let day: WidgetDay

  private struct Option {
    let allDay: Int
    let rows: Int
    let next: Int
  }

  /// From the fullest to the emptiest: the next day gives way first, then today's lines, then the all-day events. With
  /// nothing left today the next day keeps its first event, also when the text is large.
  private var options: [Option] {
    var allDay = min(day.allDay.count, 3)
    var rows = min(day.timed.count, 8)
    var next = min(day.next?.events.count ?? 0, 4)
    let fewestNext = day.isCalm ? min(next, 1) : 0
    var options = [Option(allDay: allDay, rows: rows, next: next)]
    while true {
      if next > 1 {
        next -= 1
      } else if rows > 2 {
        rows -= 1
      } else if next > fewestNext {
        next -= 1
      } else if allDay > 1 {
        allDay -= 1
      } else if rows > 0 {
        rows -= 1
      } else if allDay > 0 {
        allDay -= 1
      } else {
        return options
      }
      options.append(Option(allDay: allDay, rows: rows, next: next))
    }
  }

  var body: some View {
    Fitting(options: options) { option in
      let content = day.large(allDay: option.allDay, rows: option.rows, next: option.next)
      let alone = content.card == nil && day.calm == nil && content.rows.isEmpty && content.allDay.isEmpty
      VStack(alignment: .leading, spacing: 5) {
        Heading(day.title)
        ForEach(content.allDay.indices, id: \.self) { AllDayRow(content.allDay[$0], day: day.link) }
        if alone, let unread = day.unread { UnreadCard(unread) }
        Card(day, line: content.card, titleLines: 2)
        ForEach(content.rows.indices, id: \.self) { EventRow(content.rows[$0], day: day.link) }
        More(content.hidden)
        if let next = content.next {
          Heading(next.day).padding(.top, 3)
          ForEach(next.events.indices, id: \.self) { EventRow(WidgetDay.Row(line: next.events[$0], isNow: false), day: next.link) }
          More(next.more)
        }
        Footer([alone ? nil : day.unread, day.note]).frame(maxHeight: .infinity, alignment: .bottom)
      }
    }
  }
}
