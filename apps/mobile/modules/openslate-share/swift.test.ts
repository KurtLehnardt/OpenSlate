import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const { ACTIVATION_RULE } = createRequire(import.meta.url)('./app.plugin.js') as { ACTIVATION_RULE: string }

/**
 * Runs what the Share extension and the app do with the shared folder (docs/specs/share-extension.md, sections 2 and 3)
 * on a folder of this Mac, with real pictures, and checks that the extension compiles for the first iOS of the app.
 *
 * THIS NEEDS A MAC WITH XCODE, AND CI HAS NONE. There the tests are skipped, and a green CI says nothing about them. Run
 * this file on a Mac after each change of a Swift file in ios/ or target/:
 *   npx vitest run modules/openslate-share/swift.test.ts
 * The App Group, the protection of the files, the sheet and the memory of an extension can only be seen on a device.
 */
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
if (!mac) console.warn('SKIPPED, NEEDS A MAC: the Swift files of openslate-share are not tested here.')

const path = (file: string) => join(import.meta.dirname, file)
function inFolder<T>(use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'openslate-share-'))
  try {
    return use(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe.skipIf(!mac)(mac ? 'the shared folder, on this Mac' : 'the shared folder: skipped, needs a Mac', () => {
  it('is written, read, taken, refused and deleted as sections 2 and 3 say', () => {
    const lines = inFolder((dir) => {
      const bin = join(dir, 'share')
      const sources = ['ios/SharedItems.swift', 'target/ShareInput.swift', 'target/SharedPicture.swift', 'checks/Main.swift'].map(path)
      execFileSync('xcrun', ['swiftc', '-parse-as-library', '-module-cache-path', join(dir, 'cache'), '-o', bin, ...sources], { stdio: 'pipe' })
      return execFileSync(bin, [join(dir, 'work'), ACTIVATION_RULE], { encoding: 'utf8', timeout: 90_000 }).trim().split('\n')
    })
    expect(lines.filter((line) => !line.startsWith('ok '))).toEqual([])
    // Every check ran: one that is never reached would otherwise pass.
    expect(lines).toHaveLength((readFileSync(path('checks/Main.swift'), 'utf8').match(/^ *check\("/gm) ?? []).length)
  }, 180_000)
})

describe.skipIf(!simulator)('the extension compiles (skipped, needs a Mac)', () => {
  it('for iOS 15.1, as an extension, without a warning', () => {
    const sources = [...readdirSync(path('target'), { recursive: true }).map((file) => path(`target/${file}`)), path('ios/SharedItems.swift')]
    const target = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-ios15.1-simulator`
    inFolder((dir) =>
      writeFileSync(
        join(dir, 'out'),
        execFileSync(
          'xcrun',
          ['--sdk', 'iphonesimulator', 'swiftc', '-typecheck', '-parse-as-library', '-application-extension', '-warnings-as-errors', '-target', target, '-module-cache-path', join(dir, 'cache'), ...sources],
          { encoding: 'utf8', stdio: 'pipe' }
        )
      )
    )
  }, 240_000)
})
