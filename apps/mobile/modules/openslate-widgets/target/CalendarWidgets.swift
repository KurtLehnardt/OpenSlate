import SwiftUI
import WidgetKit

/// "Next event" and "Today" (docs/specs/widgets.md, section 5). Both read the file once for each timeline, and hold the
/// states of the next two days as entries, so nothing ticks and the app need not run.

struct DayEntry: TimelineEntry {
  let date: Date
  let moment: WidgetMoment
}

struct DayProvider: TimelineProvider {
  private var sample: DayEntry { DayEntry(date: .now, moment: .day(WidgetSample.day)) }

  private func plan() -> (entries: [DayEntry], policy: TimelineReloadPolicy) {
    let plan = WidgetPlan.of(WidgetReader.inAppGroup().read(), now: Date.now.timeIntervalSince1970)
    let entries = plan.entries.map { DayEntry(date: Date(timeIntervalSince1970: $0.at), moment: $0.moment) }
    return (entries, plan.again.map { .after(Date(timeIntervalSince1970: $0)) } ?? .never)
  }

  func placeholder(in context: Context) -> DayEntry { sample }

  /// The gallery shows the invented family, never the content of the file.
  func getSnapshot(in context: Context, completion: @escaping (DayEntry) -> Void) {
    completion(context.isPreview ? sample : plan().entries.first ?? DayEntry(date: .now, moment: .nothing))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<DayEntry>) -> Void) {
    let plan = plan()
    completion(Timeline(entries: plan.entries, policy: plan.policy))
  }
}

private struct Background: ViewModifier {
  private var colors = WidgetColors()

  func body(content: Content) -> some View { content.containerBackground(colors.background, for: .widget) }
}

private struct TodayEntryView: View {
  let entry: DayEntry
  @Environment(\.widgetFamily) private var family

  var body: some View { TodayView(moment: entry.moment, large: family == .systemLarge).modifier(Background()) }
}

/// Where iOS is asked not to offer them: places that show a widget on a locked device (section 6.1).
private var disfavored: [WidgetLocation] {
  var places: [WidgetLocation] = [.lockScreen, .standBy]
  if #available(iOS 26.0, *) { places.append(.carPlay) }
  return places
}

struct NextEventWidget: Widget {
  /// Also in ../index.ts.
  static let kind = "OpenSlateNextEvent"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: DayProvider()) { NextEventView(moment: $0.moment).modifier(Background()) }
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
    StaticConfiguration(kind: Self.kind, provider: DayProvider()) { TodayEntryView(entry: $0) }
      .configurationDisplayName("Today")
      .description("Shows event titles on your Home Screen.")
      .supportedFamilies([.systemMedium, .systemLarge])
      .disfavoredLocations(disfavored, for: [.systemMedium, .systemLarge])
  }
}
