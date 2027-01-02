import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Runs the real intent of the trial for Siri AI (app-target/ReminderSchemas.swift, issue #565) as a program on this Mac. App
 * Intents exists there too, and a few lines stand in for UIKit, the AppDelegate and JavaScript. Siri is not part of it.
 *
 * THIS NEEDS A MAC WITH macOS 27 AND XCODE 27, AND CI HAS NONE. There the tests are skipped. Run them on a Mac after each
 * change of ReminderSchemas.swift or of ios/*.swift:
 *   npx vitest run modules/openslate-commands/schemas.test.ts
 */
const version = (command: string, args: string[]): number => {
  try {
    return parseFloat(execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    return 0
  }
}
const mac = process.platform === 'darwin' && version('sw_vers', ['-productVersion']) >= 27 && version('xcrun', ['--sdk', 'macosx', '--show-sdk-version']) >= 27
if (!mac) console.warn('SKIPPED, NEEDS A MAC WITH macOS 27 AND XCODE 27: the intent for Siri AI is not run here.')

const UIKIT = `
import Foundation
@MainActor public final class UIApplication {
  public static let shared = UIApplication()
  public var delegate: AnyObject?
}
`
/** Swift looks for this one by itself when a file imports both. */
const UIKIT_FOR_INTENTS = '@_exported import AppIntents\n@_exported import UIKit\n'

const MAIN = `
import AppIntents
import Foundation
@testable import OpenSlateCommands

final class AppDelegate { @MainActor func startReactHost() -> Bool { false } }
func check(_ name: String, _ ok: Bool) { print("\\(ok ? "ok" : "FAIL") \\(name)") }

/// Stands in for JavaScript and the database: each id is written once (lib/commands/run.ts).
final class Script: @unchecked Sendable {
  let lock = NSLock()
  private var busyNow = false
  private var ids: [String] = []
  private var requests = 0
  var busy: Bool { get { lock.withLock { busyNow } } set { lock.withLock { busyNow = newValue } } }
  var written: Int { lock.withLock { ids.count } }
  var asked: Int { lock.withLock { requests } }
  func run(_ r: CommandBridge.Request, on bridge: CommandBridge) {
    let id = ((try? JSONSerialization.jsonObject(with: Data(r.payload.utf8))) as? [String: Any])?["id"] as? String ?? ""
    let (wait, before) = lock.withLock { requests += 1; return (busyNow, ids.contains(id)) }
    if wait { bridge.finish(r.id, .keep, SpokenCommand.Say.saved, lost: "lost"); return }
    if before { bridge.finish(r.id, .delete, "That was already done.", lost: "lost", done: true); return }
    guard bridge.claim(r.id) else { bridge.finish(r.id, .keep, SpokenCommand.Say.saved, lost: "lost"); return }
    lock.withLock { ids.append(id) }
    bridge.finish(r.id, .delete, "Added it to Costco.", lost: "lost", done: true)
  }
}

@available(macOS 27.0, *)
@MainActor func intent(_ title: String, _ more: (AddGroceryItemIntent) -> Void = { _ in }) -> AddGroceryItemIntent {
  let i = AddGroceryItemIntent()
  i.title = title
  i.images = []
  i.tags = []
  i.urls = []
  more(i)
  return i
}

/// The item that Siri gets, or the sentence of the error.
@available(macOS 27.0, *)
@MainActor func ask(_ i: AddGroceryItemIntent) async -> (item: GroceryItemEntity?, error: String?) {
  do { return (try await i.perform().value, nil) } catch { return (nil, (error as? NotAdded)?.sentence ?? "another error") }
}

@available(macOS 27.0, *)
@MainActor func all() async {
  let bridge = CommandBridge.shared, queue = bridge.queue, js = Script(), owner = Script()
  bridge.attach(owner) { r in DispatchQueue.global().asyncAfter(deadline: .now() + 0.05) { js.run(r, on: bridge) } }

  let milk = await ask(intent("milk"))
  check("an item that was added comes back, on the fixed list", milk.item?.title == "milk" && milk.item?.list.name == "Groceries" && js.written == 1 && queue.undone().isEmpty)

  // What the list cannot keep.
  let more: [(String, (AddGroceryItemIntent) -> Void)] = [
    ("a date", { $0.dueDate = DateComponents(year: 2027, month: 1, day: 2, hour: 17) }),
    ("a repetition", { $0.recurrence = Calendar.RecurrenceRule(calendar: .current, frequency: .daily) }),
    ("a note", { $0.note = AttributedString("organic") }),
    ("a flag", { $0.isFlagged = true }),
    ("a tag", { $0.tags = ["party"] }),
    ("a link", { $0.urls = [URL(string: "https://example.com")!] }),
    ("a picture", { $0.images = [IntentFile(data: Data([1]), filename: "a.png")] }),
  ]
  for (name, set) in more {
    let before = js.asked
    let end = await ask(intent("tea", set))
    check("\\(name) is refused, and nothing is asked or saved", end.item == nil && end.error?.contains("without a date") == true && js.asked == before && queue.undone().isEmpty)
  }
  let plain = await ask(intent("tea", { $0.isFlagged = false; $0.note = AttributedString("") }))
  check("an empty note and no flag are nothing more", plain.item?.title == "tea" && js.written == 2)

  // One wish, several calls, while the app is busy.
  js.busy = true
  let first = await ask(intent("eggs")), again = await ask(intent("eggs")), capital = await ask(intent(" Eggs "))
  check("saved for later is an error with that sentence", [first, again, capital].allSatisfy { $0.item == nil && $0.error == SpokenCommand.Say.saved })
  check("the same wish waits once", queue.waiting().count == 1)
  _ = await ask(intent("eggs and bread"))
  check("another wish waits beside it", queue.waiting().count == 2)
  js.busy = false
  let waited = queue.waiting().first
  let done = await ask(intent("eggs"))
  check("asked for again it is written once, under the first id", done.item?.id == waited && js.written == 3 && queue.waiting().count == 1)
  let later = await ask(intent("eggs"))
  check("a later wish for the same item adds again", later.item != nil && later.item?.id != waited && js.written == 4)
  _ = queue.clear(queue.undone())
  async let left = ask(intent("salt"))
  async let right = ask(intent("salt"))
  let both = await [left, right].compactMap { $0.item?.id ?? $0.error }
  check("the same wish twice at once is written once, and nobody hears of a second item", js.written == 5 && Set(both).subtracting([SpokenCommand.Say.saved]).count == 1)
  _ = queue.clear(queue.undone())

  // What iOS can ask for.
  let lists = GroceryListQuery()
  func found(_ said: String) async -> Bool { (try? await lists.entities(matching: said))?.isEmpty == false }
  func list(_ id: String) async -> [String]? { (try? await lists.entities(for: [id]))?.map(\\.name) }
  for said in ["Groceries", "my grocery list", "the groceries list in OpenSlate"] { check("\\(said) is the list", await found(said)) }
  for said in ["hardware", "my hardware list", "Costco", "list", "", "shopping list"] { check("'\\(said)' is no list", await !found(said)) }
  let known = await list("groceries"), other = await list("other")
  check("a list is found by its id only", known == ["Groceries"] && other == [])

  func items(_ ids: [String]) async -> [String]? { (try? await GroceryItemQuery().entities(for: ids))?.map(\\.id) }
  async let x = ask(intent("flour"))
  async let y = ask(intent("sugar"))
  let two = await [x, y].compactMap { $0.item?.id }
  let kept = await items(two) ?? [], one = await items([two[0]]), unknown = await items(["unknown"])
  check("both of two items at once are found", two.count == 2 && Set(kept) == Set(two))
  check("only what was asked for is given out", one == [two[0]])
  check("an unknown item is not found", unknown == [])
  for n in 0..<GroceryItemQuery.limit { _ = await ask(intent("item \\(n)")) }
  let old = await items(two + [milk.item?.id ?? ""])
  check("older items are forgotten", old == [])
}
if #available(macOS 27.0, *) { await all() }
`

describe.skipIf(!mac)(mac ? 'the intent for Siri AI, on this Mac' : 'the intent for Siri AI: skipped, needs a Mac with macOS 27', () => {
  const trial = readFileSync(join(import.meta.dirname, 'app-target/ReminderSchemas.swift'), 'utf8')
  let out: string
  let runs = 0
  const swiftc = (args: string[]) =>
    execFileSync('xcrun', ['--sdk', 'macosx', 'swiftc', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos27.0`, '-module-cache-path', join(out, 'cache'), ...args], { encoding: 'utf8', stdio: 'pipe' })
  const library = (name: string, sources: string[], args: string[] = []) =>
    swiftc(['-emit-library', '-static', '-emit-module', '-parse-as-library', '-module-name', name, '-emit-module-path', join(out, `${name}.swiftmodule`), '-o', join(out, `lib${name}.a`), ...args, ...sources])
  const write = (name: string, text: string) => {
    writeFileSync(join(out, name), text)
    return join(out, name)
  }

  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'commands-schemas-'))
    // First, without the stand-in for UIKit: then it knows no lock.
    library('OpenSlateCommands', ['CommandBridge', 'CommandQueue', 'SpokenCommand', 'SpokenEvent'].map((name) => join(import.meta.dirname, `ios/${name}.swift`)), ['-enable-testing'])
    library('UIKit', [write('UIKit.swift', UIKIT)])
    library('_AppIntents_UIKit', [write('Overlay.swift', UIKIT_FOR_INTENTS)], ['-I', out])
  }, 240_000)
  afterAll(() => rmSync(out, { recursive: true, force: true }))

  /** Compiles the file of the trial with the program, runs it with a home folder of its own, and gives back what it printed. */
  function run(schemas: string): string[] {
    const dir = join(out, `run-${++runs}`)
    mkdirSync(dir)
    const home = mkdtempSync(join(out, 'home-'))
    writeFileSync(join(dir, 'main.swift'), MAIN)
    writeFileSync(join(dir, 'ReminderSchemas.swift'), schemas)
    const bin = join(dir, 'program')
    swiftc(['-module-name', 'OpenSlate', '-I', out, '-L', out, '-lOpenSlateCommands', '-lUIKit', '-l_AppIntents_UIKit', '-o', bin, join(dir, 'main.swift'), join(dir, 'ReminderSchemas.swift')])
    return execFileSync(bin, { encoding: 'utf8', timeout: 60_000, env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home } }).trim().split('\n')
  }
  const failures = (lines: string[]) => lines.filter((line) => !line.startsWith('ok '))

  it('adds once, refuses what the list cannot keep, and gives out nothing else', () => {
    const lines = run(trial)
    expect(failures(lines)).toEqual([])
    expect(lines).toHaveLength(29)
  }, 120_000)

  it.each([
    ['the refusal of a date is gone', ' || dueDate != nil', '', 'a date is refused'],
    ['any name of a list fits', 'Self.means(string) ? [GroceryListEntity()] : []', '[GroceryListEntity()]', "'my hardware list' is no list"],
    ['the id of an item is ignored', 'Self.last.filter { identifiers.contains($0.id) }', 'Self.last', 'an unknown item is not found'],
    ['a wish that waits is not looked for', '.orWaiting()', '', 'the same wish waits once'],
    ['only the last item is kept', '.suffix(limit)', '.suffix(1)', 'both of two items at once are found'],
  ])('has teeth: it fails when %s', (_what, code, without, noticed) => {
    expect(trial.split(code)).toHaveLength(2)
    expect(failures(run(trial.replace(code, () => without))).join('\n')).toContain(noticed)
  }, 120_000)
})
