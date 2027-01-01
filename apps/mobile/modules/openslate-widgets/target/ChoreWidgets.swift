import SwiftUI
import WidgetKit

/// "Chores" (docs/specs/widgets.md, section 5), in all three sizes of the Home Screen.

private struct ChoresEntryView: View {
  let entry: FileEntry<ChoreDay>
  @Environment(\.widgetFamily) private var family

  var body: some View {
    ChoresView(moment: entry.moment, size: family == .systemSmall ? .small : family == .systemMedium ? .medium : .large).modifier(Background())
  }
}

struct ChoresWidget: Widget {
  /// Also in ../index.ts.
  static let kind = "OpenSlateChores"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: FileProvider<ChoreDay>()) { ChoresEntryView(entry: $0) }
      .configurationDisplayName("Chores")
      .description("Shows names and chore counts on your Home Screen.")
      .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
      .disfavoredLocations(disfavored, for: [.systemSmall, .systemMedium, .systemLarge])
  }
}
