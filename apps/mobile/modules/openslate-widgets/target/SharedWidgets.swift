import SwiftUI
import WidgetKit

/// What all widgets do with the file (docs/specs/widgets.md, sections 4.2 and 6.1): each reads it once for each
/// timeline, and holds what comes as entries, so nothing ticks and the app need not run.

struct FileEntry<Content: FileContent>: TimelineEntry {
  let date: Date
  let moment: WidgetState<Content>
}

struct FileProvider<Content: FileContent>: TimelineProvider {
  typealias Entry = FileEntry<Content>

  private var sample: Entry { Entry(date: .now, moment: .day(Content.sample)) }

  private func plan() -> (entries: [Entry], policy: TimelineReloadPolicy) {
    let plan = Content.plan(WidgetReader.inAppGroup().read(), now: Date.now.timeIntervalSince1970)
    let entries = plan.entries.map { Entry(date: Date(timeIntervalSince1970: $0.at), moment: $0.moment) }
    return (entries, plan.again.map { .after(Date(timeIntervalSince1970: $0)) } ?? .never)
  }

  func placeholder(in context: Context) -> Entry { sample }

  /// The gallery shows the invented family, never the content of the file.
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(context.isPreview ? sample : plan().entries.first ?? Entry(date: .now, moment: .nothing))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    let plan = plan()
    completion(Timeline(entries: plan.entries, policy: plan.policy))
  }
}

struct Background: ViewModifier {
  private var colors = WidgetColors()

  func body(content: Content) -> some View { content.containerBackground(colors.background, for: .widget) }
}

/// Where iOS is asked not to offer them: places that show a widget on a locked device (section 6.1).
var disfavored: [WidgetLocation] {
  var places: [WidgetLocation] = [.lockScreen, .standBy]
  if #available(iOS 26.0, *) { places.append(.carPlay) }
  return places
}
