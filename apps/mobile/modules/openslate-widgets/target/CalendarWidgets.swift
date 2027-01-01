import SwiftUI
import WidgetKit

/// "Next event" and "Today" (docs/specs/widgets.md, section 5).

private struct TodayEntryView: View {
  let entry: FileEntry<WidgetDay>
  @Environment(\.widgetFamily) private var family

  var body: some View { TodayView(moment: entry.moment, large: family == .systemLarge).modifier(Background()) }
}

struct NextEventWidget: Widget {
  /// Also in ../index.ts.
  static let kind = "OpenSlateNextEvent"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: FileProvider<WidgetDay>()) { NextEventView(moment: $0.moment).modifier(Background()) }
      .configurationDisplayName("Next event")
      .description("Shows event titles on your Home Screen.")
      .supportedFamilies([.systemSmall])
      .disfavoredLocations(disfavored, for: [.systemSmall])
  }
}

struct TodayWidget: Widget {
  /// Also in ../index.ts.
  static let kind = "OpenSlateToday"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: FileProvider<WidgetDay>()) { TodayEntryView(entry: $0) }
      .configurationDisplayName("Today")
      .description("Shows event titles on your Home Screen.")
      .supportedFamilies([.systemMedium, .systemLarge])
      .disfavoredLocations(disfavored, for: [.systemMedium, .systemLarge])
  }
}
