import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Runs the writer of the app and the reader of the widgets on one folder, and checks that the widgets compile for iOS 17.
 *
 * THIS NEEDS A MAC WITH XCODE, AND CI HAS NONE. There the tests are skipped, and a green CI says nothing about them. Run
 * this file on a Mac after each change of a Swift file in ios/ or target/:
 *   npx vitest run modules/openslate-widgets/swift.test.ts
 * The App Group, the protection of the file and the locked device can only be seen on a device.
 */
const MAIN = `
import Foundation

func check(_ name: String, _ ok: Bool) { print("\\(ok ? "ok" : "FAIL") \\(name)") }

@main struct Main {
  static func main() throws {
    let files = FileManager.default
    let container = files.temporaryDirectory.appendingPathComponent("widgets-\\(UUID().uuidString)", isDirectory: true)
    try files.createDirectory(at: container, withIntermediateDirectories: true)
    defer { try? files.removeItem(at: container) }
    let own = container.appendingPathComponent("own/Library", isDirectory: true)
    let writer = WidgetFile(container: container, own: own), reader = WidgetReader(container: container)
    let folder = container.appendingPathComponent(WidgetFile.folder), path = container.appendingPathComponent(WidgetReader.path)
    func put(_ text: String) { try! Data(text.utf8).write(to: path) }

    check("a build without the key has no file and no reader's folder", WidgetFile.inAppGroup() == nil && WidgetReader.inAppGroup().container == nil)
    check("without a folder there is nothing", WidgetReader(container: nil).read() == .nothing)
    check("no file yet", reader.read() == .nothing)
    check("clear without a file is done", writer.clear())
    check("nothing to read yet, and nothing left behind", writer.read() == nil && !WidgetFile.mayBeLeft(own: own))

    check("the app writes", writer.write(#"{"version":1,"builtAt":1810244400}"#))
    check("the widget reads it", reader.read() == .snapshot(.init(version: 1, builtAt: 1_810_244_400)))
    check("a later field does not matter", writer.write(#"{"version":1,"builtAt":5,"states":[]}"#) && reader.read() == .snapshot(.init(version: 1, builtAt: 5)))
    check("the app reads what is there", writer.read() == #"{"version":1,"builtAt":5,"states":[]}"#)
    check("a later build without the group knows of it", WidgetFile.mayBeLeft(own: own))
    let note = own.appendingPathComponent(WidgetFile.note)
    check("the note is empty and in no backup", try Data(contentsOf: note).isEmpty && note.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
    check("only the one file is there", try files.contentsOfDirectory(atPath: folder.path) == ["snapshot.json"])
    check("the folder is not in backups", try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)

    let largest = #"{"version":1,"builtAt":7,"x":""# + String(repeating: "x", count: WidgetFile.limit - 32) + #""}"#
    check("the limit itself is allowed", largest.utf8.count == WidgetFile.limit && writer.write(largest) && reader.read() == .snapshot(.init(version: 1, builtAt: 7)))
    check("one more is not written, and the old file stays", !writer.write(largest + " ") && reader.read() == .snapshot(.init(version: 1, builtAt: 7)))

    put(largest + " ")
    check("a file over the limit is not used", reader.read() == .nothing)
    put(#"{"version":2,"builtAt":5}"#)
    check("another version is not used", reader.read() == .nothing)
    for broken in ["", "{", "[]", #"{"version":1}"#, #"{"builtAt":5}"#] {
      put(broken)
      check("broken: \\(broken)", reader.read() == .nothing)
    }

    put(#"{"version":1,"builtAt":5}"#)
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
    expect(lines).toHaveLength(28)
  }, 120_000)
})

describe.skipIf(!simulator)('the widgets compile (skipped, needs a Mac)', () => {
  it('for iOS 17.0, as an extension', () => {
    const swift = readdirSync(path('target'), { recursive: true }).map((file) => path(`target/${file}`))
    const target = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-ios17.0-simulator`
    inFolder((dir) =>
      expect(() =>
        execFileSync(
          'xcrun',
          ['--sdk', 'iphonesimulator', 'swiftc', '-typecheck', '-parse-as-library', '-application-extension', '-warnings-as-errors', '-target', target, '-module-cache-path', join(dir, 'cache'), ...swift],
          { encoding: 'utf8', stdio: 'pipe' }
        )
      ).not.toThrow()
    )
  }, 240_000)
})
