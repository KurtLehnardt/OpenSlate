import SwiftUI
import WidgetKit

/// Draws the widgets from the fixtures into PNG sheets, to be looked at. Run by ../swift.test.ts in a booted
/// simulator: WIDGET_PICTURES=<folder> npx vitest run modules/openslate-widgets/swift.test.ts
/// It draws the views of ../target with the sizes and margins of a Home Screen. The tinted and clear looks are imitated
/// (white content on a colour or a wallpaper): only a device shows what iOS does with them.

private struct Scene {
  let name: String
  let moment: WidgetMoment
}

private struct Device {
  let small: CGSize
  let medium: CGSize
  let large: CGSize
  /// An iPhone 390 to 393 points wide, and the iPad of 9.7 inches, which has the smallest widgets of those iPads.
  static let phone = Device(small: CGSize(width: 158, height: 158), medium: CGSize(width: 338, height: 158), large: CGSize(width: 338, height: 354))
  static let pad = Device(small: CGSize(width: 141, height: 141), medium: CGSize(width: 305, height: 141), large: CGSize(width: 305, height: 305))
}

private struct Look {
  let name: String
  var scheme = ColorScheme.light
  var mode = WidgetRenderingMode.fullColor
  var size = DynamicTypeSize.large
  var wallpaper: [Color] = [Color(white: 0.55), Color(white: 0.55)]
  var device = Device.phone
  var redacted = false
}

private struct Widget<Content: View>: View {
  let look: Look
  let size: CGSize
  @ViewBuilder let content: Content
  private var colors = WidgetColors()

  init(look: Look, size: CGSize, @ViewBuilder content: () -> Content) {
    self.look = look
    self.size = size
    self.content = content()
  }

  var body: some View {
    content
      .padding(look.device.small.width < 150 ? 14 : 16)
      .frame(width: size.width, height: size.height)
      .background(look.mode == .fullColor ? colors.background : Color.white.opacity(0.12))
      .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
  }
}

private struct ChoreScene {
  let name: String
  let moment: ChoreMoment
}

/// One line of a sheet: the three sizes of one widget family at one instant.
private struct Line {
  let name: String
  let small: AnyView
  let medium: AnyView
  let large: AnyView

  init(_ scene: Scene) {
    name = scene.name
    small = AnyView(NextEventView(moment: scene.moment))
    medium = AnyView(TodayView(moment: scene.moment, large: false))
    large = AnyView(TodayView(moment: scene.moment, large: true))
  }

  init(_ scene: ChoreScene) {
    name = scene.name
    small = AnyView(ChoresView(moment: scene.moment, size: .small))
    medium = AnyView(ChoresView(moment: scene.moment, size: .medium))
    large = AnyView(ChoresView(moment: scene.moment, size: .large))
  }
}

private struct Sheet: View {
  let look: Look
  let lines: [Line]

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(lines.indices, id: \.self) { i in
        Text("\(look.name): \(lines[i].name)").font(.system(size: 11)).foregroundStyle(.white)
        HStack(alignment: .top, spacing: 10) {
          widget(look.device.small) { lines[i].small }
          widget(look.device.medium) { lines[i].medium }
          widget(look.device.large) { lines[i].large }
        }
      }
    }
    .padding(12)
    .background(LinearGradient(colors: look.wallpaper, startPoint: .topLeading, endPoint: .bottomTrailing))
  }

  private func widget<Content: View>(_ size: CGSize, @ViewBuilder _ content: () -> Content) -> some View {
    Widget(look: look, size: size, content: content)
      .environment(\.colorScheme, look.scheme)
      .environment(\.widgetRenderingMode, look.mode)
      .environment(\.dynamicTypeSize, look.size)
      .redacted(reason: look.redacted ? .privacy : [])
  }
}

@main struct Pictures {
  @MainActor static func main() throws {
    let fixtures = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let out = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)

    func file(_ name: String) throws -> WidgetReader.Snapshot {
      let data = try Data(contentsOf: fixtures.appendingPathComponent("\(name).snapshot.json"))
      guard case .snapshot(let snapshot) = WidgetReader.parse(data) else { throw CocoaError(.fileReadCorruptFile) }
      return snapshot
    }
    func day(_ snapshot: WidgetReader.Snapshot, _ pick: (WidgetReader.State) -> Bool = { _ in true }) throws -> WidgetMoment {
      guard let state = snapshot.states.first(where: pick) else { throw CocoaError(.fileReadCorruptFile) }
      return .day(WidgetDay(state, of: snapshot))
    }

    let usual = try file("usual")
    let crowded = try file("crowded")
    let first: [Scene] = try [
      Scene(name: "usual", moment: day(usual)),
      Scene(name: "on now, nothing to come", moment: day(usual) { $0.card.kind == "now" }),
      Scene(name: "over, then tomorrow", moment: day(usual) { $0.card.kind == "over" }),
      Scene(name: "crowded, long titles", moment: day(crowded)),
      Scene(name: "gallery sample", moment: .day(WidgetSample.day)),
    ]
    let second: [Scene] = try [
      Scene(name: "all-day only", moment: day(file("all-day"))),
      Scene(name: "timed over, all-day left", moment: day(crowded) { $0.card.kind == "over" && !$0.allDay.isEmpty }),
      Scene(name: "empty day", moment: day(file("empty"))),
      Scene(name: "unread, 24 h", moment: day(file("partial-24h"))),
      Scene(name: "as of an earlier day", moment: day(crowded) { $0.note != nil }),
      Scene(name: "file has ended", moment: .old),
      Scene(name: "no file", moment: .nothing),
      Scene(name: "not readable yet", moment: .hidden),
    ]

    func chores(_ name: String, day index: Int = 0) throws -> ChoreMoment {
      guard let days = try file(name).choreDays, days.indices.contains(index) else { throw CocoaError(.fileReadCorruptFile) }
      return .day(ChoreDay(days[index]))
    }
    let done = try file("chores").choreDays.flatMap { days in
      days.first.map { day in ChoreDay(note: day.note, rows: day.rows.filter(\.isDone), link: day.link) }
    }
    let third: [ChoreScene] = try [
      ChoreScene(name: "chores: usual", moment: chores("usual")),
      ChoreScene(name: "chores: full, long name, two figures", moment: chores("chores")),
      ChoreScene(name: "chores: more people than rows", moment: chores("chores-many")),
      ChoreScene(name: "chores: all done", moment: done.map(ChoreMoment.day) ?? .nothing),
      ChoreScene(name: "chores: gallery sample", moment: .day(ChoreDay.sample)),
      ChoreScene(name: "chores: one person", moment: .day(ChoreDay(note: "As of 3:40 PM", rows: Array(ChoreDay.sample.rows.prefix(1)), link: ""))),
    ]
    let fourth: [ChoreScene] = try [
      ChoreScene(name: "chores: the next day", moment: chores("chores", day: 1)),
      ChoreScene(name: "chores: none today", moment: chores("empty")),
      ChoreScene(name: "chores: file has ended", moment: .old),
      ChoreScene(name: "chores: no file", moment: .nothing),
      ChoreScene(name: "chores: not readable yet", moment: .hidden),
    ]

    let looks = [
      Look(name: "light"),
      Look(name: "dark", scheme: .dark),
      Look(name: "tinted", scheme: .dark, mode: .accented, wallpaper: [Color(red: 0.05, green: 0.2, blue: 0.4), Color(red: 0.1, green: 0.3, blue: 0.5)]),
      Look(name: "clear", scheme: .dark, mode: .accented, wallpaper: [.orange, .purple]),
      Look(name: "largest text", size: .accessibility5),
      Look(name: "iPad 9.7", device: .pad),
      Look(name: "iPad 9.7 largest", size: .accessibility5, device: .pad),
      Look(name: "xxxLarge dark", scheme: .dark, size: .xxxLarge),
      Look(name: "locked (privacy)", redacted: true),
    ]
    for look in looks {
      for (part, lines) in [("1", first.map(Line.init)), ("2", second.map(Line.init)), ("chores-1", third.map(Line.init)), ("chores-2", fourth.map(Line.init))] {
        let renderer = ImageRenderer(content: Sheet(look: look, lines: lines))
        renderer.scale = 2
        guard let png = renderer.uiImage?.pngData() else { throw CocoaError(.fileWriteUnknown) }
        try png.write(to: out.appendingPathComponent("\(look.name.replacingOccurrences(of: " ", with: "-").filter { $0 != "(" && $0 != ")" })-\(part).png"))
      }
    }
  }
}
