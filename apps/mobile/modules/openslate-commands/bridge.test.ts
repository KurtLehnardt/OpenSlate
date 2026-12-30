import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readEnvelope } from '../../lib/commands/envelope'
import { SAY } from '../../lib/commands/sentences'

/**
 * Runs the Swift files of the bridge. They need only Foundation.
 *
 * THIS NEEDS A MAC WITH XCODE, AND CI HAS NONE. There the tests are skipped, and a green CI says nothing about the claim,
 * the time limit and the files. Run this file on a Mac after each change of ios/*.swift:
 *   npx vitest run modules/openslate-commands/bridge.test.ts
 */
function hasSwiftc(): boolean {
  try {
    execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const TOOLS = `
import Foundation

final class Owner {}
final class Seen: @unchecked Sendable {
  let lock = NSLock()
  var requests: [CommandBridge.Request] = []
  func add(_ r: CommandBridge.Request) { lock.lock(); requests.append(r); lock.unlock() }
  func id(_ kind: String) -> String? { lock.lock(); defer { lock.unlock() }; return requests.first { $0.kind == kind }?.id }
}
func check(_ name: String, _ ok: Bool) { print("\\(ok ? "ok" : "FAIL") \\(name)") }
func pause(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }
func folder() -> URL { FileManager.default.temporaryDirectory.appendingPathComponent("commands-\\(UUID().uuidString)", isDirectory: true) }
func id() -> String { UUID().uuidString }
func files(_ root: URL, _ place: String) -> [String] { ((try? FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent(place).path)) ?? []).sorted() }
func put(_ root: URL, _ place: String, _ name: String, _ text: String) { try! Data(text.utf8).write(to: root.appendingPathComponent(place).appendingPathComponent(name)) }
`

const REQUESTS = `${TOOLS}
@main struct Main {
  static func main() async {
    let bridge = CommandBridge(queue: CommandQueue(root: folder())), seen = Seen(), first = Owner(), second = Owner()

    async let expired = bridge.ask("expired", limit: 0.05)
    check("a command without a listener ends at its limit", await expired == .timedOut(saved: false))

    async let a = bridge.ask("a", payload: "1", limit: 5)
    async let b = bridge.ask("b", limit: 5)
    await pause(0.1)
    bridge.attach(first) { seen.add($0) }
    check("commands that waited arrive when JavaScript listens, without the expired one", Set(seen.requests.map(\\.kind)) == ["a", "b"])
    check("an answer is taken", bridge.answer(seen.id("b")!, "B"))
    check("a second answer is not", !bridge.answer(seen.id("b")!, "again"))
    check("a failure is taken", bridge.fail(seen.id("a")!, "failed"))
    let outcomes = await [a, b]
    check("each command gets its own outcome", outcomes == [.failed("failed", saved: false), .answered("B")])

    async let late = bridge.ask("late", limit: 0.05)
    check("a slow answer is a timeout", await late == .timedOut(saved: false))
    check("a late answer is dropped", !bridge.answer(seen.id("late")!, "x"))

    bridge.attach(second) { r in bridge.answer(r.id, "second") }
    bridge.detach(first)
    check("an old module that goes away does not stop the new one, which may answer at once", await bridge.ask("c", limit: 5) == .answered("second"))
    bridge.detach(second)
    check("nobody listens after a detach", await bridge.ask("d", limit: 0.05) == .timedOut(saved: false))

    bridge.attach(second) { r in DispatchQueue.global().asyncAfter(deadline: .now() + 0.01) { bridge.answer(r.id, r.payload) } }
    let right = await withTaskGroup(of: Bool.self) { group in
      for i in 0..<500 { group.addTask { let o = await bridge.ask("n", payload: "\\(i)", limit: 0.01); return o == .answered("\\(i)") || o == .timedOut(saved: false) } }
      return await group.allSatisfy { $0 }
    }
    check("500 commands that race their limit are each settled once, with their own answer", right)
  }
}
`

/** Every step of a command, with the queue in a folder of its own. JavaScript is played by the test. */
const COMMANDS = `${TOOLS}
@main struct Main {
  @MainActor static func main() async {
    let root = folder(), queue = CommandQueue(root: root), bridge = CommandBridge(queue: queue), seen = Seen(), js = Owner()
    bridge.attach(js) { seen.add($0) }
    func answer(_ command: SpokenCommand, _ limit: Double) -> Task<String, Never> {
      Task { await command.answer(on: bridge, locked: true, limit: limit, start: {}) }
    }
    func last() async -> CommandBridge.Request { await pause(0.05); return seen.requests.last! }

    // Everything works.
    let milk = SpokenCommand("grocery.add", ["items": "milk"], adds: true)
    let one = answer(milk, 5), run = await last().id
    check("the file is there before JavaScript gets the command", queue.waiting() == [milk.id])
    print("ENVELOPE \\(seen.requests.last!.payload)")
    check("a claim works once", bridge.claim(run) && !bridge.claim(run))
    check("nobody else gets the command meanwhile", bridge.take(milk.id) == nil)
    check("the end is heard", bridge.finish(run, .delete, "Added milk.", lost: "lost"))
    check("the sentence of JavaScript is said", await one.value == "Added milk.")
    check("the file is gone, and the run cannot claim any more", queue.waiting().isEmpty && !bridge.claim(run) && !bridge.claim("unknown"))

    // The time limit, before the claim.
    let eggs = SpokenCommand("grocery.add", ["items": "eggs"], adds: true)
    let two = answer(eggs, 0.1), late = await last().id
    print("SAID \\(await two.value)")
    check("no claim after Swift has given up", !bridge.claim(late))
    let again = bridge.take(eggs.id)!
    check("a later run gets the command, with the same text", again.text == seen.requests.last!.payload && bridge.claim(again.run))
    check("the late run ends without a listener, and takes nothing from the new one", !bridge.finish(late, .keep, "x", lost: "lost") && queue.waiting() == [eggs.id] && bridge.take(eggs.id) == nil)
    bridge.finish(again.run, .keep, "", lost: "")
    let third = bridge.take(eggs.id)!
    check("the claim is released when the command is kept", bridge.claim(third.run))
    bridge.finish(third.run, .delete, "", lost: "")
    check("then it is done", queue.undone().count == 0)

    // The time limit, after the claim.
    let tea = SpokenCommand("grocery.add", ["items": "tea"], adds: true)
    let three = answer(tea, 0.1), slow = await last().id
    check("claimed in time", bridge.claim(slow))
    await pause(0.5)
    bridge.finish(slow, .delete, "Added tea.", lost: "lost")
    check("a claimed command gets a little more time", await three.value == "Added tea.")
    let rice = SpokenCommand("grocery.add", ["items": "rice"], adds: true)
    let four = answer(rice, 0.1), stuck = await last().id
    check("claimed in time too", bridge.claim(stuck))
    print("SAID \\(await four.value)")
    check("nobody else gets a command that may still be written", bridge.take(rice.id) == nil && queue.waiting() == [rice.id])
    check("its end is not heard, but the file goes", !bridge.finish(stuck, .delete, "x", lost: "lost") && queue.undone().count == 0)

    // What does not only add is never saved.
    let question = SpokenCommand("grocery.read", adds: false)
    let five = answer(question, 0.1), asked = await last().id
    check("a question has no file", queue.undone().count == 0)
    print("SAID \\(await five.value)")
    check("a question that was given up cannot be claimed", !bridge.claim(asked))

    // Saved is only said of what is saved.
    let full = SpokenCommand("grocery.add", ["items": String(repeating: "a", count: 70_000)], adds: true)
    let six = answer(full, 5), big = await last().id
    check("a command that is too large has no file", queue.undone().count == 0)
    bridge.finish(big, .keep, "saved", lost: "lost")
    check("then nobody hears that it was saved", await six.value == "lost")
    let gone = SpokenCommand("grocery.add", ["items": "salt"], adds: true)
    let seven = answer(gone, 5), wiped = await last().id
    check("the queue can be emptied while a command runs", queue.clear([gone.id]) && queue.undone().isEmpty)
    bridge.finish(wiped, .keep, "saved", lost: "lost")
    check("then nobody hears it either", await seven.value == "lost")
    let threw = SpokenCommand("grocery.add", ["items": "oil"], adds: true)
    let eight = answer(threw, 5), failed = await last().id
    bridge.fail(failed, "failed")
    print("SAID \\(await eight.value)")
    check("a command that JavaScript could not run stays", queue.waiting() == [threw.id])

    // JavaScript starts again (development).
    let held = bridge.take(threw.id)!
    check("claimed by the old JavaScript", bridge.claim(held.run))
    let next = Owner()
    bridge.attach(next) { seen.add($0) }
    let fresh = bridge.take(threw.id)
    check("a new JavaScript is not held up by the runs of the old one", fresh != nil && bridge.claim(fresh!.run))
    bridge.finish(fresh!.run, .delete, "", lost: "")

    // Many runs at once: one of them may write.
    let race = SpokenCommand("grocery.add", ["items": "race"], adds: true)
    var wrong = 0
    for _ in 0..<200 {
      _ = queue.add(race.id, "x")
      let claims = await withTaskGroup(of: Bool.self) { group in
        for _ in 0..<8 { group.addTask { guard let t = bridge.take(race.id) else { return false }; return bridge.claim(t.run) } }
        return await group.reduce(0) { $0 + ($1 ? 1 : 0) }
      }
      if claims != 1 { wrong += 1 }
      queue.file(race.id, .delete)
      bridge.attach(next) { seen.add($0) }
    }
    check("of 8 runs at once exactly one claims, 200 times", wrong == 0)

    // A pass over the queue while an intent begins.
    let flour = SpokenCommand("grocery.add", ["items": "flour"], adds: true)
    let nine = Task { await flour.answer(on: bridge, locked: true, limit: 5, start: { check("a pass cannot take a command that an intent has just saved", queue.waiting() == [flour.id] && bridge.take(flour.id) == nil) }) }
    let mine = await last().id
    check("the intent does it itself", bridge.claim(mine) && bridge.finish(mine, .delete, "Added flour.", lost: "lost"))
    check("and hears it", await nine.value == "Added flour.")
    let begun = bridge.begin(flour.id, payload: "")
    let newest = Owner()
    bridge.attach(newest) { seen.add($0) }
    check("a JavaScript that begins to listen at that moment changes nothing", bridge.take(flour.id) == nil && bridge.claim(begun.id))
    bridge.finish(begun.id, .delete, "", lost: "")

    // The main thread is busy when the limit is over, and JavaScript is done with the command before it is free again.
    let bread = SpokenCommand("grocery.add", ["items": "bread"], adds: true), written = Seen()
    bridge.attach(js) { r in
      DispatchQueue.global().asyncAfter(deadline: .now() + 0.35) {
        bridge.finish(r.id, bridge.claim(r.id) ? .delete : .keep, "x", lost: "lost")
        if let t = bridge.take(bread.id), bridge.claim(t.run) { written.add(r); bridge.finish(t.run, .delete, "", lost: "") }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { Thread.sleep(forTimeInterval: 0.6) }
    print("SAID \\(await bread.answer(on: bridge, locked: true, limit: 0.3, start: {}))")
    check("it was added in the meantime", written.requests.count == 1 && queue.undone().isEmpty)

    // The same after a failure of JavaScript.
    let corn = SpokenCommand("grocery.add", ["items": "corn"], adds: true)
    bridge.attach(js) { r in
      DispatchQueue.global().asyncAfter(deadline: .now() + 0.1) {
        bridge.fail(r.id, "failed")
        if let t = bridge.take(corn.id) { bridge.finish(t.run, .delete, "", lost: "") }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { Thread.sleep(forTimeInterval: 0.4) }
    print("SAID \\(await corn.answer(on: bridge, locked: true, limit: 5, start: {}))")

    // An event waits for a yes, and only one with a yes is added when the app opens.
    bridge.attach(js) { seen.add($0) }
    for values in [["text": "x"], ["text": "x", "confirmed": "y"]] {
      let event = SpokenCommand("event.add", values, adds: true)
      print("SAID \\(await event.answer(on: bridge, locked: true, limit: 0.1, start: {}))")
      _ = queue.clear([event.id])
    }

    // Before the first unlock nothing can be opened.
    chmod(root.appendingPathComponent("probe").path, 0)
    var started = false
    let before = seen.requests.count
    print("SAID \\(await SpokenCommand("grocery.add", ["items": "x"], adds: true).answer(on: bridge, locked: true, limit: 5, start: { started = true }))")
    check("a device that was not unlocked yet starts nothing and saves nothing", !started && seen.requests.count == before && queue.undone().count == 0)
    chmod(root.appendingPathComponent("probe").path, 0o600)
    check("after the unlock it works", queue.isReadable())
    try? FileManager.default.removeItem(at: root)
  }
}
`

const QUEUE = `${TOOLS}
@main struct Main {
  static func main() {
    let root = folder(), queue = CommandQueue(root: root), a = id(), b = id(), c = id()
    func everything() -> [String] { queue.undone() + queue.held().map(\\.id) }
    check("three are saved", queue.add(a, "A") && queue.add(b, "B") && queue.add(c, "C"))
    check("in order", queue.waiting() == [a, b, c] && queue.undone().count == 3)
    check("a name holds a number, the id and the tries", files(root, "waiting").first == "000000000001-\\(a)-0.json")
    check("another start of the app sees the same", CommandQueue(root: root).waiting() == [a, b, c])
    let excluded = try! URL(fileURLWithPath: root.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
    check("the folder is left out of backups", excluded == true)
    check("nothing is left of the drafts", files(root, "drafts").isEmpty)
    put(root, "drafts", "half", "{")
    _ = CommandQueue(root: root).waiting()
    check("a draft of an app that ended is removed", files(root, "drafts").isEmpty)

    check("the text comes back", queue.read(b) == "B")
    queue.file(b, .keep)
    check("kept: in its place", queue.waiting() == [a, b, c])
    queue.file(a, .ask); queue.file(b, .aside); queue.file(c, .delete)
    check("each advice is followed", queue.waiting().isEmpty && queue.undone().count == 1 && queue.holds(a) && !queue.holds(b) && !queue.holds(c))
    check("a person sees both", queue.held().map { "\\($0.place) \\($0.text ?? "-")" } == ["ask A", "aside B"])
    check("what is set aside cannot be run, what a person is asked about can", queue.read(b) == nil && queue.read(a) == "A")
    queue.file(a, .keep)
    check("it stays there until it is done", queue.held().count == 2)
    queue.discard(a); queue.discard(b)
    check("discarded", queue.held().isEmpty && queue.undone().count == 0)

    // Files that nobody trusts.
    let ok = id(), folderId = id(), linkId = id(), bigId = id(), badId = id(), emptyId = id()
    put(root, "waiting", "note.txt", "hello")
    put(root, "waiting", ".hidden", "hello")
    put(root, "waiting", "000000000003-\\(id().lowercased())-0.json", "x")
    put(root, "waiting", "999999999999-\\(id())-0.json", "last")
    try! FileManager.default.createDirectory(at: root.appendingPathComponent("waiting/000000000004-\\(folderId)-0.json/x"), withIntermediateDirectories: true)
    try! FileManager.default.createSymbolicLink(at: root.appendingPathComponent("waiting/000000000005-\\(linkId)-0.json"), withDestinationURL: URL(fileURLWithPath: "/etc/passwd"))
    put(root, "waiting", "000000000006-\\(bigId)-0.json", String(repeating: "a", count: 65_537))
    try! Data([0xff, 0xfe, 0x00]).write(to: root.appendingPathComponent("waiting/000000000007-\\(badId)-0.json"))
    put(root, "waiting", "000000000008-\\(emptyId)-0.json", "")
    check("a new one is still saved", queue.add(ok, "fine"))
    let strange = [folderId, linkId, bigId, badId, emptyId]
    check("none of them can be opened", strange.allSatisfy { queue.read($0) == nil })
    check("the good ones can", queue.waiting().count == 2 && queue.read(ok) == "fine")
    check("they are set aside, without a text", files(root, "aside").count == 8 && queue.held().filter { strange.contains($0.id) }.allSatisfy { $0.text == nil })
    check("the next start finds nothing new", CommandQueue(root: root).waiting().count == 2 && files(root, "aside").count == 8)

    // An app that ends each time it runs one.
    _ = queue.clear(everything())
    let poison = id(), after = id()
    _ = queue.add(poison, "P"); _ = queue.add(after, "Q")
    let starts = (0..<4).map { _ in CommandQueue(root: root).read(poison) }
    check("after two starts without an end a person is asked", starts == ["P", "P", nil, "P"] && queue.held().map(\\.id) == [poison])
    check("the others go on", queue.waiting() == [after])

    // Only what a person was told about is deleted.
    _ = queue.clear(everything())
    let told = id(), asked = id(), later = id()
    _ = queue.add(told, "T"); _ = queue.add(asked, "A"); queue.file(asked, .ask); _ = queue.add(later, "L")
    check("the commands of a question are deleted, a later one stays", queue.clear([told, asked, id()]) && queue.undone() == [later])
    _ = queue.add(told, "T"); _ = queue.add(asked, "A"); queue.file(asked, .ask)
    chmod(root.appendingPathComponent("waiting").path, 0o500)
    check("a file that cannot be deleted is told, and does not stop the others", !queue.clear([told, asked]) && queue.undone() == [later, told])
    chmod(root.appendingPathComponent("waiting").path, 0o700)

    // Limits.
    _ = queue.clear(everything())
    check("200 find room, one more does not", (0..<200).allSatisfy { _ in queue.add(id(), "x") } && !queue.add(id(), "x") && queue.undone().count == 200)
    let all = queue.waiting()
    all.forEach { queue.file($0, .aside) }
    check("of those set aside the newest 20 stay", queue.held().map(\\.id) == Array(all.suffix(20)))
    check("clear leaves nothing", queue.clear(everything()) && queue.held().isEmpty && noFiles(root))
    check("a command that cannot be written is not saved", { chmod(root.appendingPathComponent("drafts").path, 0o500); defer { chmod(root.appendingPathComponent("drafts").path, 0o700) }; return !queue.add(id(), "x") && queue.undone().count == 0 }())
    try? FileManager.default.removeItem(at: root)

    let shut = folder()
    try! FileManager.default.createDirectory(at: shut, withIntermediateDirectories: true)
    chmod(shut.path, 0o500)
    check("no folder, and none can be made: not readable", !CommandQueue(root: shut.appendingPathComponent("queue")).isReadable())
    chmod(shut.path, 0o700)
    check("later it can be made", CommandQueue(root: shut.appendingPathComponent("queue")).isReadable())
    try? FileManager.default.removeItem(at: shut)
  }
  static func noFiles(_ root: URL) -> Bool { ["waiting", "ask", "aside", "drafts"].allSatisfy { files(root, $0).isEmpty } }
}
`

/** Compiles the files with a main program, runs it, and gives back what it printed. */
function run(main: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'openslate-command-bridge-'))
  try {
    writeFileSync(join(dir, 'Main.swift'), main)
    const bin = join(dir, 'bridge')
    const sources = ['CommandBridge', 'CommandQueue', 'SpokenCommand'].map((name) => join(import.meta.dirname, `ios/${name}.swift`))
    execFileSync('xcrun', ['swiftc', '-parse-as-library', '-o', bin, ...sources, join(dir, 'Main.swift')], { stdio: 'pipe' })
    return execFileSync(bin, { encoding: 'utf8', timeout: 60_000 }).trim().split('\n')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const failures = (lines: string[]) => lines.filter((line) => line.startsWith('FAIL'))
const passed = (lines: string[]) => lines.filter((line) => line.startsWith('ok ')).length
const after = (lines: string[], word: string) => lines.filter((line) => line.startsWith(`${word} `)).map((line) => line.slice(word.length + 1))

const mac = hasSwiftc()
if (!mac) console.warn('SKIPPED, NEEDS A MAC: the Swift files of openslate-commands (claim, time limit, queue) are not tested here.')

describe.skipIf(!mac)(mac ? 'the native side, on this Mac' : 'the native side: skipped, needs a Mac', () => {
  it('settles every request exactly once', () => {
    const lines = run(REQUESTS)
    expect(failures(lines)).toEqual([])
    expect(passed(lines)).toBe(11)
  }, 120_000)

  it('lets one run write, never after Swift gave up, and says what became of the command (section 4.4)', () => {
    const lines = run(COMMANDS)
    expect(failures(lines)).toEqual([])
    expect(passed(lines)).toBe(33)
    expect(after(lines, 'SAID')).toEqual([
      SAY.saved,
      "I'm not sure that worked. Please check in OpenSlate.",
      "OpenSlate didn't answer. Nothing was changed.",
      SAY.saved,
      SAY.saved,
      SAY.saved,
      SAY.savedToAsk,
      SAY.saved,
      'Please unlock your device once, then ask again.',
    ])
    // The command layer can read what Swift writes.
    const read = readEnvelope(after(lines, 'ENVELOPE')[0])
    expect(read).toMatchObject({ ok: true, envelope: { command: { kind: 'grocery.add', items: 'milk' }, source: 'siri', locked: true, voiceOnly: null } })
  }, 120_000)

  it('keeps the files in order, sets aside what is broken, and has limits', () => {
    const lines = run(QUEUE)
    expect(failures(lines)).toEqual([])
    expect(passed(lines)).toBe(29)
  }, 120_000)
})
