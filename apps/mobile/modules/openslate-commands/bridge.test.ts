import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Runs ios/CommandBridge.swift on this Mac. It needs only Foundation. Skipped without Xcode (CI runs on Linux). */
function hasSwiftc(): boolean {
  try {
    execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const MAIN = `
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

@main struct Main {
  static func main() async {
    let bridge = CommandBridge(), seen = Seen(), first = Owner(), second = Owner()

    async let expired = bridge.ask("expired", limit: 0.05)
    check("a command without a listener ends at its limit", await expired == .timedOut)

    async let a = bridge.ask("a", payload: "1", limit: 5)
    async let b = bridge.ask("b", limit: 5)
    await pause(0.1)
    bridge.attach(first) { seen.add($0) }
    check("commands that waited arrive when JavaScript listens, without the expired one", Set(seen.requests.map(\\.kind)) == ["a", "b"])
    check("an answer is taken", bridge.settle(seen.id("b")!, .answered("B")))
    check("a second answer is not", !bridge.settle(seen.id("b")!, .answered("again")))
    check("a failure is taken", bridge.settle(seen.id("a")!, .failed("failed")))
    let outcomes = await [a, b]
    check("each command gets its own outcome", outcomes == [.failed("failed"), .answered("B")])

    async let late = bridge.ask("late", limit: 0.05)
    check("a slow answer is a timeout", await late == .timedOut)
    check("a late answer is dropped", !bridge.settle(seen.id("late")!, .answered("x")))

    bridge.attach(second) { r in bridge.settle(r.id, .answered("second")) }
    bridge.detach(first)
    check("an old module that goes away does not stop the new one, which may answer at once", await bridge.ask("c", limit: 5) == .answered("second"))
    bridge.detach(second)
    check("nobody listens after a detach", await bridge.ask("d", limit: 0.05) == .timedOut)

    bridge.attach(second) { r in DispatchQueue.global().asyncAfter(deadline: .now() + 0.01) { bridge.settle(r.id, .answered(r.payload)) } }
    let right = await withTaskGroup(of: Bool.self) { group in
      for i in 0..<500 { group.addTask { let o = await bridge.ask("n", payload: "\\(i)", limit: 0.01); return o == .answered("\\(i)") || o == .timedOut } }
      return await group.allSatisfy { $0 }
    }
    check("500 commands that race their limit are each settled once, with their own answer", right)
  }
}
`

describe.skipIf(!hasSwiftc())('CommandBridge', () => {
  it('settles every command exactly once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openslate-command-bridge-'))
    try {
      writeFileSync(join(dir, 'Main.swift'), MAIN)
      const bin = join(dir, 'bridge')
      execFileSync('xcrun', ['swiftc', '-parse-as-library', '-o', bin, join(import.meta.dirname, 'ios/CommandBridge.swift'), join(dir, 'Main.swift')], { stdio: 'pipe' })
      const lines = execFileSync(bin, { encoding: 'utf8', timeout: 30_000 }).trim().split('\n')
      expect(lines.filter((line) => !line.startsWith('ok '))).toEqual([])
      expect(lines).toHaveLength(11)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 120_000)
})
