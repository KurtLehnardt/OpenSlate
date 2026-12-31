import SwiftUI
import WidgetKit

/// Step W1 of docs/specs/widgets.md: it shows when the app last wrote the shared file, and nothing of the family. It
/// proves the target, the signing and the App Group on a device. Step W4 takes it away.
struct TestEntry: TimelineEntry {
  let date: Date
  let result: WidgetReader.Result
}

struct TestProvider: TimelineProvider {
  /// The gallery shows an invented time, never the content of the file.
  private var sample: TestEntry {
    TestEntry(date: .now, result: .snapshot(.init(version: WidgetReader.version, builtAt: 1_810_244_400)))
  }

  func placeholder(in context: Context) -> TestEntry { sample }

  func getSnapshot(in context: Context, completion: @escaping (TestEntry) -> Void) {
    completion(context.isPreview ? sample : TestEntry(date: .now, result: WidgetReader.inAppGroup().read()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<TestEntry>) -> Void) {
    let entry = TestEntry(date: .now, result: WidgetReader.inAppGroup().read())
    // The app reloads the widget after each write. Only a file that iOS does not hand out yet needs another try.
    let next: TimelineReloadPolicy = entry.result == .unreadable ? .after(entry.date.addingTimeInterval(60 * 60)) : .never
    completion(Timeline(entries: [entry], policy: next))
  }
}

struct TestWidgetView: View {
  let entry: TestEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("OpenSlate test").font(.headline)
      switch entry.result {
      case .snapshot(let snapshot):
        let written = Date(timeIntervalSince1970: snapshot.builtAt)
        Text("File written").font(.caption).foregroundStyle(.secondary)
        Text(written, format: .dateTime.hour().minute().second()).font(.title3).privacySensitive()
        Text(written, format: .dateTime.weekday().day().month()).font(.caption).privacySensitive()
      case .nothing:
        Text("Open OpenSlate to fill this widget").font(.caption)
      case .unreadable:
        Text("–").font(.title3)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .accessibilityElement(children: .combine)
    .containerBackground(.background, for: .widget)
  }
}

struct TestWidget: Widget {
  /// Also in ../index.ts.
  static let kind = "OpenSlateTest"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: Self.kind, provider: TestProvider()) { TestWidgetView(entry: $0) }
      .configurationDisplayName("OpenSlate test")
      .description("Shows when OpenSlate last wrote its file for widgets.")
      .supportedFamilies([.systemSmall])
      .disfavoredLocations([.lockScreen, .standBy], for: [.systemSmall])
  }
}
