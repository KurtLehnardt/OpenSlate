import SwiftUI
import WidgetKit

/// What all widgets draw with (docs/specs/widgets.md, sections 5 and 6): the colours of the app's Light and Dark themes,
/// the choice of what fits, and the parts that the calendar and the chore widgets share. iOS takes the colours away in
/// the tinted and clear looks, so nothing is said by colour alone. Everything that can fill a widget more than it holds
/// is drawn by `Fitting`, so that no line is cut in half.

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
  /// The colour of an event or a person: its own, else the accent.
  func event(_ color: String?) -> Color {
    fullColor ? Self.hex(color) ?? Self.hex(scheme == .dark ? Self.dark.primary : Self.light.primary) ?? .primary : .primary
  }
}

/// The first of the layouts that fits in the height. Lines are left out first; only then does the text stop growing.
/// Nothing around it may fix its height (`fixedSize`): it would not learn the height and always take the first.
struct Fitting<Option, Content: View>: View {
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

/// One line, card or row: one element for VoiceOver, which reads `say`, and a link of its own where the size has them.
/// `day` is the link that is used when `link` cannot be.
struct Spoken<Content: View>: View {
  let say: String
  let link: String
  let day: String
  let hint: String
  @ViewBuilder let content: Content
  @Environment(\.redactionReasons) private var redaction

  private var label: String { redaction.contains(.privacy) ? WidgetWords.hidden : say }

  var body: some View {
    if let url = WidgetLink.url(link, or: day) {
      // A Link centres the lines of its text unless its content says otherwise.
      Link(destination: url) { content.multilineTextAlignment(.leading) }
        .accessibilityLabel(label)
        .accessibilityHint(hint)
    } else {
      content.accessibilityElement(children: .ignore).accessibilityLabel(label)
    }
  }
}

/// The day of the "Today" widget, or the name of a widget.
struct Heading: View {
  let text: String
  private var colors = WidgetColors()

  init(_ text: String) { self.text = text }

  var body: some View {
    Text(text).font(.footnote.weight(.bold)).foregroundStyle(colors.text).lineLimit(1).minimumScaleFactor(0.6).fixedSize(horizontal: false, vertical: true)
  }
}

/// "Some calendars could not be loaded" and "As of Tuesday".
struct Footer: View {
  let words: [String]
  /// How many lines each of the words may take.
  let lines: Int
  private var colors = WidgetColors()

  init(_ words: [String?], lines: Int = 2) {
    self.words = words.compactMap { $0 }
    self.lines = lines
  }

  var body: some View {
    if !words.isEmpty {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(words.indices, id: \.self) { Text(words[$0]).lineLimit(lines).minimumScaleFactor(0.7) }
      }
      .font(.caption2)
      .foregroundStyle(colors.secondary)
      .fixedSize(horizontal: false, vertical: true)
    }
  }
}

struct More: View {
  let count: Int
  private var colors = WidgetColors()

  init(_ count: Int) { self.count = count }

  var body: some View {
    if count > 0 {
      Text(WidgetWords.more(count)).font(.footnote.weight(.semibold)).foregroundStyle(colors.secondary).lineLimit(1).fixedSize(horizontal: false, vertical: true).privacySensitive()
    }
  }
}

/// What is shown without a day of the file.
struct Notice: View {
  private let words: String?
  private let symbol: String
  private var colors = WidgetColors()

  init<Content>(_ moment: WidgetState<Content>, symbol: String) {
    words = moment == .old ? WidgetWords.update : moment == .nothing ? WidgetWords.fill : nil
    self.symbol = symbol
  }

  var body: some View {
    VStack(spacing: 6) {
      if let words {
        Fitting(options: [true, false], alignment: .center) { withSymbol in
          VStack(spacing: 6) {
            if withSymbol { Image(systemName: symbol).font(.title2).accessibilityHidden(true) }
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
