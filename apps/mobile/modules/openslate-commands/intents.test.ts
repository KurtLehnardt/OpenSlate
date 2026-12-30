import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Checks that the Swift files of app-target/ compile for the app target, with and without the test intent. The files of
 * the pod that need only Foundation stand in for the module, and a few lines stand in for the AppDelegate.
 *
 * THIS NEEDS A MAC WITH XCODE, AND CI HAS NONE. There the test is skipped. Run it on a Mac after each change of
 * app-target/*.swift:
 *   npx vitest run modules/openslate-commands/intents.test.ts
 * It does not check what only Xcode checks when it builds the app: the phrases of the App Shortcuts.
 */
function hasSimulatorSdk(): boolean {
  try {
    execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const APP_DELEGATE = `
import UIKit

final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func startReactHost() -> Bool { false }
}
`

describe.skipIf(!hasSimulatorSdk())('the intents compile (skipped, needs a Mac)', () => {
  it('for the oldest iOS that the app starts on, in a build with the test intent and in one without', () => {
    const out = mkdtempSync(join(tmpdir(), 'commands-intents-'))
    try {
      const file = (path: string) => join(import.meta.dirname, path)
      const target = `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-ios15.1-simulator`
      const swiftc = (args: string[]) =>
        execFileSync('xcrun', ['--sdk', 'iphonesimulator', 'swiftc', '-target', target, '-module-cache-path', join(out, 'cache'), ...args], { encoding: 'utf8', stdio: 'pipe' })
      swiftc([
        '-emit-module',
        '-module-name',
        'OpenSlateCommands',
        '-emit-module-path',
        join(out, 'OpenSlateCommands.swiftmodule'),
        ...['ios/CommandBridge.swift', 'ios/CommandQueue.swift', 'ios/SpokenCommand.swift', 'ios/SpokenEvent.swift'].map(file),
      ])
      writeFileSync(join(out, 'AppDelegate.swift'), APP_DELEGATE)
      const provider = readFileSync(file('app-target/OpenSlateShortcuts.swift'), 'utf8')
      writeFileSync(join(out, 'OpenSlateShortcuts.swift'), provider.replace(/^[ \t]*\/\/ test-intent:begin\n[\s\S]*?\/\/ test-intent:end\n/gm, ''))
      const common = [...['GroceryIntents', 'EventIntents', 'TodayIntents'].map((name) => file(`app-target/${name}.swift`)), join(out, 'AppDelegate.swift')]
      const check = (files: string[]) => swiftc(['-typecheck', '-module-name', 'OpenSlate', '-I', out, ...common, ...files])
      expect(() => check([join(out, 'OpenSlateShortcuts.swift')])).not.toThrow()
      expect(() => check([file('app-target/OpenSlateShortcuts.swift'), file('app-target/OpenSlateTestIntent.swift')])).not.toThrow()
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  }, 240_000)
})
