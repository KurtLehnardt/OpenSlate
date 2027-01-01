import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Runs the writer of the app and the reader of the widgets on one folder, prints what the calendar widgets show of each
 * fixture and compares it with fixtures/<name>.shown.txt, and checks that the widgets compile for iOS 17.
 *
 * THIS NEEDS A MAC WITH XCODE, AND CI HAS NONE. There the tests are skipped, and a green CI says nothing about them. Run
 * this file on a Mac after each change of a Swift file in ios/ or target/:
 *   npx vitest run modules/openslate-widgets/swift.test.ts
 * The App Group, the protection of the file and the locked device can only be seen on a device.
 */
const MAIN = `
import Foundation

func check(_ name: String, _ ok: Bool) { print("\\(ok ? "ok" : "FAIL") \\(name)") }

/// A small file of the builder's shape, with one state. \`more\` adds fields at the top.
func file(builtAt: Int, _ more: String = "", card: String = #"{"kind":"next","label":"Next","event":0,"text":null}"#, lists: String = #""allDay":[],"running":[],"later":[0]"#, after: String = "null") -> String {
  #"{"version":1,"builtAt":"# + "\\(builtAt)" + #","until":2000000000,"# + more
    + #""events":[{"title":"A","lead":"B","time":"C","color":null,"say":"D","link":"skylite:///event/1"}],"states":[{"from":1,"day":"E","dayLink":"F","note":null,"unread":null,"card":"# + card + "," + lists
    + #","more":0,"after":"# + after + "}]}"
}

@main struct Main {
  static func main() throws {
    let files = FileManager.default
    let container = files.temporaryDirectory.appendingPathComponent("widgets-\\(UUID().uuidString)", isDirectory: true)
    try files.createDirectory(at: container, withIntermediateDirectories: true)
    defer { try? files.removeItem(at: container) }
    let own = container.appendingPathComponent("own/Library", isDirectory: true)
    let writer = WidgetFile(container: container, own: own), reader = WidgetReader(container: container)
    let folder = container.appendingPathComponent(WidgetFile.folder), path = container.appendingPathComponent(WidgetReader.path)
    func builtAt() -> Double? {
      if case .snapshot(let snapshot) = reader.read() { return snapshot.builtAt }
      return nil
    }
    func put(_ text: String) { try! Data(text.utf8).write(to: path) }

    check("a build without the key has no file and no reader's folder", WidgetFile.inAppGroup() == nil && WidgetReader.inAppGroup().container == nil)
    check("without a folder there is nothing", WidgetReader(container: nil).read() == .nothing)
    check("no file yet", reader.read() == .nothing)
    check("clear without a file is done", writer.clear())
    check("nothing to read yet, and nothing left behind", writer.read() == nil && !WidgetFile.mayBeLeft(own: own))

    check("the app writes", writer.write(file(builtAt: 1_810_244_400)))
    check("the widget reads it", builtAt() == 1_810_244_400)
    let later = file(builtAt: 5, #""chores":[],"new":true,"#)
    check("a later field does not matter", writer.write(later) && builtAt() == 5)
    check("the app reads what is there", writer.read() == later)
    check("a later build without the group knows of it", WidgetFile.mayBeLeft(own: own))
    let note = own.appendingPathComponent(WidgetFile.note)
    check("the note is empty and in no backup", try Data(contentsOf: note).isEmpty && note.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
    check("only the one file is there", try files.contentsOfDirectory(atPath: folder.path) == ["snapshot.json"])
    check("the folder is not in backups", try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)

    let empty = file(builtAt: 7, #""x":"","#)
    let largest = file(builtAt: 7, #""x":""# + String(repeating: "x", count: WidgetFile.limit - empty.utf8.count) + #"","#)
    check("the limit itself is allowed", largest.utf8.count == WidgetFile.limit && writer.write(largest) && builtAt() == 7)
    check("one more is not written, and the old file stays", !writer.write(largest + " ") && builtAt() == 7)

    put(largest + " ")
    check("a file over the limit is not used", reader.read() == .nothing)
    put(file(builtAt: 5).replacingOccurrences(of: #""version":1"#, with: #""version":2"#))
    check("another version is not used", reader.read() == .nothing)
    for broken in ["", "{", "[]", #"{"version":1}"#, #"{"builtAt":5}"#] {
      put(broken)
      check("broken: \\(broken)", reader.read() == .nothing)
    }
    put(#"{"version":1,"builtAt":5}"#)
    check("the file of the test widget has no states", reader.read() == .nothing)
    put(#"{"version":1,"builtAt":5,"until":9,"events":[],"states":[]}"#)
    check("a file without a state is not used", reader.read() == .nothing)
    put(file(builtAt: 5).replacingOccurrences(of: #""until":2000000000,"#, with: ""))
    check("a file without an end is not used", reader.read() == .nothing)
    for (name, text) in [
      ("card", file(builtAt: 5, card: #"{"kind":"next","label":"Next","event":1,"text":null}"#)),
      ("all day", file(builtAt: 5, lists: #""allDay":[1],"running":[],"later":[]"#)),
      ("running", file(builtAt: 5, lists: #""allDay":[],"running":[-1],"later":[]"#)),
      ("later", file(builtAt: 5, lists: #""allDay":[],"running":[],"later":[0,0,7]"#)),
      ("next day", file(builtAt: 5, after: #"{"day":"G","dayLink":"H","events":[1],"more":0}"#)),
    ] {
      put(text)
      check("an index without its event is not used: \\(name)", reader.read() == .nothing)
    }
    put(file(builtAt: 5, lists: #""allDay":[],"running":[],"later":[0,0]"#))
    check("an index may be twice in a list", builtAt() == 5)

    put(file(builtAt: 5))
    try files.setAttributes([.posixPermissions: 0], ofItemAtPath: path.path)
    check("a file that iOS does not hand out is something else than no file", reader.read() == .unreadable)

    check("clear deletes it", writer.clear() && reader.read() == .nothing)
    check("and what a later build would know of it", !WidgetFile.mayBeLeft(own: own))
    try files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
    check("a write that iOS refuses is only false", !writer.write("{}"))
    try files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
    check("later it works", writer.write("{}"))
    try files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
    check("a file that stays is reported", !writer.clear() && WidgetFile.mayBeLeft(own: own))
    try files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
  }
}
`

const SHOWN = `
import Foundation

func check(_ name: String, _ ok: Bool) { print("\\(ok ? "ok" : "FAIL") \\(name)") }

let line = WidgetReader.Event(title: "A", lead: "B", time: "C", color: nil, say: "D", link: "skylite:///event/1")

/// States at these instants, each named by its number, and the end of the file.
func snapshot(_ froms: [Double], until: Double, dayLinks: [String]? = nil) -> WidgetReader.Snapshot {
  let states = froms.enumerated().map { i, from in
    WidgetReader.State(from: from, day: "\\(i)", dayLink: dayLinks?[i] ?? "", note: nil, unread: nil, card: .init(kind: "next", label: "Next", event: 0, text: nil), allDay: [], running: [], later: [], more: 0, after: nil)
  }
  return .init(version: 1, builtAt: froms[0], until: until, events: [line], states: states)
}

func days(_ plan: WidgetPlan) -> [String] {
  plan.entries.map { entry in
    switch entry.moment {
    case .day(let day): return day.title
    case .old: return "old"
    case .nothing: return "nothing"
    case .hidden: return "hidden"
    }
  }
}

func timeline() {
  let start = 1_000_000.0, hour = 3600.0, week = start + 7 * 24 * hour
  let six = (0..<100).map { start + Double($0) * 360 }
  let many = WidgetPlan.of(.snapshot(snapshot(six, until: week)), now: start)
  check("at most 40 entries, the first now", many.entries.count == 40 && many.entries[0].at == start && days(many) == (0..<39).map(String.init) + ["old"])
  check("each entry at the instant of its state", many.entries.map(\\.at) == Array(six.prefix(39)) + [week])
  check("asks again after the last one before a gap", many.again == six[38])

  let middle = WidgetPlan.of(.snapshot(snapshot(six, until: week)), now: six[50] + 1)
  check("the state of now, then those to come", middle.entries[0].at == six[50] + 1 && days(middle).prefix(2) == ["50", "51"])
  let exact = WidgetPlan.of(.snapshot(snapshot(six, until: week)), now: six[50])
  check("a state begins at its instant", days(exact).first == "50")

  let spread = [start, start + 24 * hour, start + 48 * hour, start + 49 * hour, start + 72 * hour]
  let two = WidgetPlan.of(.snapshot(snapshot(spread, until: week)), now: start)
  check("the next 48 hours, and the end", days(two) == ["0", "1", "2", "old"] && two.again == spread[1])

  let ends = WidgetPlan.of(.snapshot(snapshot([start, start + hour], until: start + 2 * hour)), now: start)
  check("the end of the file is an entry, and then nothing is asked", days(ends) == ["0", "1", "old"] && ends.entries.last?.at == start + 2 * hour && ends.again == nil)
  let full = WidgetPlan.of(.snapshot(snapshot(six, until: six[39] + 100)), now: start)
  check("the end keeps its place among 40", full.entries.count == 40 && days(full).last == "old" && full.again == six[38])

  // Midnights 10, 34, 58 and 82 hours from now: one entry each, however late iOS asks.
  let nights = [start] + (0..<4).map { start + (10 + 24 * Double($0)) * hour }
  let sparse = WidgetPlan.of(.snapshot(snapshot(nights, until: start + 90 * hour, dayLinks: ["a", "b", "c", "d", "e"])), now: start)
  check("every midnight of the file is an entry, also after 48 hours", sparse.entries.map(\\.at) == nights + [start + 90 * hour] && days(sparse).last == "old")
  check("iOS is asked within a day", sparse.again == start + 24 * hour)
  // A busy first day does not push the midnights out.
  let busy = six + [start + 20 * hour, start + 44 * hour, start + 68 * hour]
  let thick = WidgetPlan.of(.snapshot(snapshot(busy, until: week, dayLinks: six.map { _ in "a" } + ["b", "c", "d"])), now: start)
  check("a busy day leaves room for the midnights", thick.entries.count == 40 && thick.entries.map(\\.at) == Array(six.prefix(36)) + Array(busy.suffix(3)) + [week])
  check("and asks again where its states stop", thick.again == six[35])

  let past = WidgetPlan.of(.snapshot(snapshot([start], until: start + hour)), now: start + hour)
  check("at its end the file says nothing any more", days(past) == ["old"] && past.again == nil)
  let early = WidgetPlan.of(.snapshot(snapshot([start, start + hour], until: week)), now: start - hour)
  check("a clock before the file shows its first state", days(early) == ["0", "1", "old"] && early.entries[0].at == start - hour)
  let quick = (0..<100).map { start + Double($0) * 10 }
  let near = WidgetPlan.of(.snapshot(snapshot(quick, until: week)), now: start)
  check("never asks again at once", near.again == start + hour)
  let disorder = WidgetPlan.of(.snapshot(snapshot([start, start + 2 * hour, start + hour], until: week)), now: start)
  check("entries only go forward", disorder.entries.map(\\.at) == [start, start + 2 * hour, week])

  let none = WidgetPlan.of(.nothing, now: start), locked = WidgetPlan.of(.unreadable, now: start)
  check("no file: asks to open the app, until it reloads", days(none) == ["nothing"] && none.again == nil)
  check("not readable yet: again in an hour", days(locked) == ["hidden"] && locked.again == start + hour)

  let day = "skylite:///calendar?day=2027-05-13"
  check("a link of the app is opened", WidgetLink.url("skylite:///event/ek%3A1", or: day)?.absoluteString == "skylite:///event/ek%3A1")
  for bad in ["", "https:" + "//example.invalid/x", "tel:1", "event/1", "http://["] {
    check("a link that cannot be used opens the day: \\(bad)", WidgetLink.url(bad, or: day)?.absoluteString == day)
  }
  check("and without a day nothing", WidgetLink.url("", or: "") == nil)

  let crafted = WidgetReader.State(from: 0, day: "", dayLink: "", note: nil, unread: nil, card: .init(kind: "next", label: nil, event: 9, text: nil), allDay: [9], running: [], later: [9, 0], more: Int.max, after: .init(day: "", dayLink: "", events: [9], more: Int.max))
  let survived = WidgetDay(crafted, of: snapshot([0], until: 1))
  check("an index without its event is passed over", survived.card == nil && survived.later == [line])
  check("a number too large does not end the process", survived.medium(rows: 2).hidden > 0 && survived.large(allDay: 0, rows: 0, next: 1).hidden > 0)

  // Only all-day events are left after the timed ones: "Nothing more today" never stands beside a count that says otherwise.
  let other = WidgetReader.Event(title: "E", lead: "F", time: "G", color: nil, say: "H", link: "")
  let done = WidgetReader.State(from: 0, day: "", dayLink: "", note: nil, unread: nil, card: .init(kind: "over", label: nil, event: nil, text: "Nothing more today"), allDay: [0, 1], running: [], later: [], more: 0, after: nil)
  let rest = WidgetDay(done, of: .init(version: 1, builtAt: 0, until: 1, events: [line, other], states: [done]))
  let both = rest.medium(rows: 2), one = rest.medium(rows: 1), noRoom = rest.medium(rows: 0)
  check("medium lists the all-day events beside the calm words", both.card == nil && both.rows.map(\\.line) == [line, other] && both.hidden == 0)
  check("with room for one, the other is counted under it", one.card == nil && one.rows.map(\\.line) == [line] && one.hidden == 1)
  check("with no room, the card names the first", noRoom.card == line && noRoom.rows.isEmpty && noRoom.hidden == 1)
  let listed = rest.large(allDay: 3, rows: 8, next: 4), unlisted = rest.large(allDay: 0, rows: 0, next: 0)
  check("large lists them under the calm words", listed.card == nil && listed.allDay == [line, other] && listed.hidden == 0)
  check("and without the list the card names the first", unlisted.card == line && unlisted.hidden == 1)

  // VoiceOver: the label belongs to the kind of the card, whatever the title begins with.
  func spoken(_ kind: String, _ label: String, _ say: String) -> [String?] {
    let event = WidgetReader.Event(title: "Next steps", lead: "", time: "", color: nil, say: say, link: "")
    let state = WidgetReader.State(from: 0, day: "", dayLink: "", note: nil, unread: nil, card: .init(kind: kind, label: label, event: 0, text: nil), allDay: [], running: [], later: [], more: 0, after: nil)
    let day = WidgetDay(state, of: .init(version: 1, builtAt: 0, until: 1, events: [event], states: [state]))
    return [day.small.say, day.say(card: event)]
  }
  check("a title that begins as the label does keeps the label", spoken("next", "Next", "Next steps, 4 PM") == ["Next: Next steps, 4 PM", "Next: Next steps, 4 PM"])
  check("the sentence of a running event has it already", spoken("now", "Now", "Now, until 5 PM: Next steps") == ["Now, until 5 PM: Next steps", "Now, until 5 PM: Next steps"])
  let tomorrow = WidgetDay(title: "", link: "", label: nil, card: nil, isCalm: true, next: .init(day: "Tomorrow", link: "", events: [.init(title: "Tomorrow's plan", lead: "", time: "", color: nil, say: "Tomorrow's plan, 9 AM", link: "")], more: 0))
  check("and on the next day the day is said first", tomorrow.small.say == "Tomorrow: Tomorrow's plan, 9 AM")

  let sample = WidgetSample.day
  check("the gallery shows an invented day with something in each size", sample.small.line != nil && sample.medium(rows: 2).rows.count == 2 && sample.large(allDay: 3, rows: 8, next: 4).next != nil)
}

// What each size shows of a file, as text.

func text(_ line: WidgetDay.Line) -> String { "\\(line.lead) | \\(line.title) | \\(line.time)" }
func text(_ row: WidgetDay.Row) -> String { (row.isNow ? "* " : "  ") + text(row.line) }

func show(_ day: WidgetDay) {
  print(" \\(day.title)\\(day.note.map { " [\\($0)]" } ?? "")\\(day.unread.map { " [\\($0)]" } ?? "")")
  let small = day.small
  print(" small: \\(small.calm.map { "(\\($0)) " } ?? "")\\(small.label ?? "-"): \\(small.line.map(text) ?? "-") -> \\(small.link)")
  let medium = day.medium(rows: 2)
  print(" medium: \\(medium.card.map { "\\(day.label ?? "-"): \\(text($0))" } ?? "(\\(day.calm ?? "-"))") +\\(medium.hidden)")
  for row in medium.rows { print("  \\(text(row))") }
  if let next = medium.next { print("  \\(next.day): \\(next.events.map(text).joined(separator: "; "))") }
  let large = day.large(allDay: 3, rows: 8, next: 4)
  print(" large: \\(large.card.map { "\\(day.label ?? "-"): \\(text($0))" } ?? "(\\(day.calm ?? "-"))") +\\(large.hidden)")
  for line in large.allDay { print("  all day: \\(text(line))") }
  for row in large.rows { print("  \\(text(row))") }
  if let next = large.next {
    print("  \\(next.day) +\\(next.more)")
    for line in next.events { print("    \\(text(line))") }
  }
}

@main struct Main {
  static func main() throws {
    guard CommandLine.arguments.count > 1 else { return timeline() }
    let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
    let read = WidgetReader.parse(data)
    guard case .snapshot(let snapshot) = read else { return print("not usable") }
    let plan = WidgetPlan.of(read, now: snapshot.builtAt)
    for entry in plan.entries {
      print("at +\\(Int(entry.at - snapshot.builtAt)) s")
      switch entry.moment {
      case .day(let day): show(day)
      case .old: print(" (\\(WidgetWords.update))")
      case .nothing: print(" (\\(WidgetWords.fill))")
      case .hidden: print(" -")
      }
    }
    print("again: \\(plan.again.map { "+\\(Int($0 - snapshot.builtAt)) s" } ?? "not by itself")")
    let end = WidgetPlan.of(read, now: snapshot.until)
    print("at the end of the file: \\(end.entries.map { $0.moment == .old ? WidgetWords.update : "?" }.joined())")
  }
}
`

function works(args: string[]): boolean {
  try {
    execFileSync('xcrun', args, { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const mac = works(['--find', 'swiftc'])
const simulator = works(['--sdk', 'iphonesimulator', '--show-sdk-path'])
if (!mac) console.warn('SKIPPED, NEEDS A MAC: the Swift files of openslate-widgets are not tested here.')

const path = (file: string) => join(import.meta.dirname, file)
const simulatorTarget = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-ios17.0-simulator`
function inFolder<T>(use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'openslate-widgets-'))
  try {
    return use(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe.skipIf(!mac)(mac ? 'the file between app and widgets, on this Mac' : 'the file between app and widgets: skipped, needs a Mac', () => {
  it('is written, read, refused and deleted as section 2 says', () => {
    const lines = inFolder((dir) => {
      writeFileSync(join(dir, 'Main.swift'), MAIN)
      const bin = join(dir, 'widgets')
      execFileSync('xcrun', ['swiftc', '-parse-as-library', '-o', bin, path('ios/WidgetFile.swift'), path('target/WidgetReader.swift'), join(dir, 'Main.swift')], { stdio: 'pipe' })
      return execFileSync(bin, { encoding: 'utf8', timeout: 60_000 }).trim().split('\n')
    })
    expect(lines.filter((line) => !line.startsWith('ok '))).toEqual([])
    expect(lines).toHaveLength(37)
  }, 120_000)
})

const READER = ['target/WidgetReader.swift', 'target/WidgetContent.swift']
const fixtures = readdirSync(path('fixtures'), { recursive: true })
  .map(String)
  .filter((file) => file.endsWith('.snapshot.json'))
  .map((file) => file.slice(0, -'.snapshot.json'.length))

describe.skipIf(!mac)(mac ? 'what the calendar widgets show, on this Mac' : 'what the calendar widgets show: skipped, needs a Mac', () => {
  let dir = ''
  const run = (...args: string[]) => execFileSync(join(dir, 'shown'), args, { encoding: 'utf8', timeout: 60_000 })

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'openslate-widgets-'))
    writeFileSync(join(dir, 'Main.swift'), SHOWN)
    execFileSync('xcrun', ['swiftc', '-parse-as-library', '-o', join(dir, 'shown'), ...READER.map(path), join(dir, 'Main.swift')], { stdio: 'pipe' })
  }, 120_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('has the entries, the next request and the links of section 4.2, whatever the file says', () => {
    const lines = run().trim().split('\n')
    expect(lines.filter((line) => !line.startsWith('ok '))).toEqual([])
    expect(lines).toHaveLength(36)
  })

  // After a change that is meant to change them: UPDATE_FIXTURES=1 npx vitest run modules/openslate-widgets, then read the difference.
  it.each(fixtures)('%s', (name) => {
    const shown = run(path(`fixtures/${name}.snapshot.json`))
    const expected = path(`fixtures/${name}.shown.txt`)
    if (process.env.UPDATE_FIXTURES) writeFileSync(expected, shown)
    expect(shown).toBe(readFileSync(expected, 'utf8'))
  })
})

// Pictures of the views, to be looked at: WIDGET_PICTURES=<folder> with a simulator booted (pictures/Pictures.swift).
describe.runIf(simulator && process.env.WIDGET_PICTURES)('pictures of the calendar widgets', () => {
  it('are drawn into the folder', () => {
    const out = resolve(process.env.WIDGET_PICTURES!)
    mkdirSync(out, { recursive: true })
    inFolder((dir) => {
      const bin = join(dir, 'pictures')
      const sources = [...READER, 'target/CalendarViews.swift', 'pictures/Pictures.swift'].map(path)
      execFileSync('xcrun', ['--sdk', 'iphonesimulator', 'swiftc', '-parse-as-library', '-target', simulatorTarget, '-module-cache-path', join(dir, 'cache'), '-o', bin, ...sources], { stdio: 'pipe' })
      execFileSync('xcrun', ['simctl', 'spawn', 'booted', bin, path('fixtures'), out], { stdio: 'pipe', timeout: 180_000 })
    })
    expect(readdirSync(out, { recursive: true }).map(String).filter((file) => file.endsWith('.png')).length).toBeGreaterThan(0)
  }, 480_000)
})

describe.skipIf(!simulator)('the widgets compile (skipped, needs a Mac)', () => {
  it('for iOS 17.0, as an extension', () => {
    const swift = readdirSync(path('target'), { recursive: true }).map((file) => path(`target/${file}`))
    inFolder((dir) =>
      expect(() =>
        execFileSync(
          'xcrun',
          ['--sdk', 'iphonesimulator', 'swiftc', '-typecheck', '-parse-as-library', '-application-extension', '-warnings-as-errors', '-target', simulatorTarget, '-module-cache-path', join(dir, 'cache'), ...swift],
          { encoding: 'utf8', stdio: 'pipe' }
        )
      ).not.toThrow()
    )
  }, 240_000)
})
