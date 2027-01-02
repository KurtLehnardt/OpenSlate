import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

/**
 * Checks that the Swift files of app-target/ compile for the app target, with and without the test intent and the trial
 * for Siri AI. The files of the pod that need only Foundation stand in for the module, and a few lines stand in for the
 * AppDelegate.
 *
 * For the trial the compiler is not enough: it accepts an intent that lacks what Apple's schema demands. Only the step
 * that extracts the metadata refuses it, so that step runs here too, with each Xcode in /Applications that has iOS 27.
 *
 * THIS NEEDS A MAC WITH XCODE, AND CI HAS NONE. There the tests are skipped. Run them on a Mac after each change of
 * app-target/*.swift:
 *   npx vitest run modules/openslate-commands/intents.test.ts
 * They do not check what only a build of the app checks: the phrases of the App Shortcuts.
 */
const sdkVersion = (env: NodeJS.ProcessEnv, sdk: string): number => {
  try {
    return parseFloat(execFileSync('xcrun', ['--sdk', sdk, '--show-sdk-version'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    return 0
  }
}
const developerDir = (path: string): NodeJS.ProcessEnv => ({ ...process.env, DEVELOPER_DIR: path })
const XCODES = (process.platform === 'darwin' ? execFileSync('ls', ['/Applications'], { encoding: 'utf8' }).split('\n') : [])
  .filter((name) => /^Xcode.*\.app$/.test(name))
  .map((name) => [name, `/Applications/${name}/Contents/Developer`] as const)
  .filter(([, path]) => sdkVersion(developerDir(path), 'iphoneos') >= 27)

const APP_DELEGATE = `
import UIKit

final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func startReactHost() -> Bool { false }
}
`
const file = (path: string) => join(import.meta.dirname, path)
const POD = ['ios/CommandBridge.swift', 'ios/CommandQueue.swift', 'ios/SpokenCommand.swift', 'ios/SpokenEvent.swift'].map(file)
const ALWAYS = ['GroceryIntents', 'EventIntents', 'TodayIntents'].map((name) => file(`app-target/${name}.swift`))
const TRIAL = file('app-target/ReminderSchemas.swift')

const folders: string[] = []
afterAll(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })))

/** The compiler for the oldest iOS that the app starts on, with the module and the files that every build gets. */
function compiler(env: NodeJS.ProcessEnv, sdk: 'iphonesimulator' | 'iphoneos') {
  const out = mkdtempSync(join(tmpdir(), 'commands-intents-'))
  folders.push(out)
  const target = sdk === 'iphoneos' ? 'arm64-apple-ios15.1' : `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-ios15.1-simulator`
  const swiftc = (args: string[]) =>
    execFileSync('xcrun', ['--sdk', sdk, 'swiftc', '-target', target, '-module-cache-path', join(out, 'cache'), ...args], { encoding: 'utf8', env, stdio: 'pipe' })
  swiftc(['-emit-module', '-module-name', 'OpenSlateCommands', '-emit-module-path', join(out, 'OpenSlateCommands.swiftmodule'), ...POD])
  writeFileSync(join(out, 'AppDelegate.swift'), APP_DELEGATE)
  const provider = readFileSync(file('app-target/OpenSlateShortcuts.swift'), 'utf8')
  writeFileSync(join(out, 'OpenSlateShortcuts.swift'), provider.replace(/^[ \t]*\/\/ test-intent:begin\n[\s\S]*?\/\/ test-intent:end\n/gm, ''))
  const files = [...ALWAYS, join(out, 'AppDelegate.swift')]
  const app = (args: string[], more: string[]) => swiftc([...args, '-module-name', 'OpenSlate', '-I', out, ...files, ...more])
  return { out, target, files, plainProvider: join(out, 'OpenSlateShortcuts.swift'), app }
}

describe.skipIf(sdkVersion(process.env, 'iphonesimulator') === 0)('the intents compile (skipped, needs a Mac)', () => {
  it('for the oldest iOS that the app starts on, in a build with the test intent and in one without', () => {
    const { app, plainProvider } = compiler(process.env, 'iphonesimulator')
    expect(() => app(['-typecheck'], [plainProvider])).not.toThrow()
    expect(() => app(['-typecheck'], [file('app-target/OpenSlateShortcuts.swift'), file('app-target/OpenSlateTestIntent.swift')])).not.toThrow()
  }, 240_000)
})

interface Metadata {
  actions: Record<string, { assistantDefinedSchemas: { domain: string; name: string }[]; availabilityAnnotations: Record<string, { introducedVersion: string }>; parameters: { name: string }[] }>
  entities: Record<string, { assistantDefinedSchemas: { name: string }[] }>
  autoShortcuts: { actionIdentifier: string }[]
}

/** The processor writes some lists in another order each time. */
function unordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => JSON.stringify(unordered(v))).sort()
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, v]) => [key, unordered(v)]))
}

describe.skipIf(XCODES.length === 0)('the trial for Siri AI (skipped, needs a Mac with Xcode 27)', () => {
  it.each(XCODES)('%s compiles it and finds all that the schema demands, and the App Shortcuts stay', (_name, path) => {
    const env = developerDir(path)
    const { app, out, target, files, plainProvider } = compiler(env, 'iphoneos')
    const toolchain = join(path, 'Toolchains/XcodeDefault.xctoolchain')
    const protocols = JSON.parse(readFileSync(join(toolchain, 'usr/share/swift/SwiftConstantValues/AppIntents.json'), 'utf8')) as { constValueProtocols: string[] }
    writeFileSync(join(out, 'protocols.json'), JSON.stringify(protocols.constValueProtocols))
    const sdk = execFileSync('xcrun', ['--sdk', 'iphoneos', '--show-sdk-path'], { encoding: 'utf8', env }).trim()
    const build = /Build version (\S+)/.exec(execFileSync('xcrun', ['xcodebuild', '-version'], { encoding: 'utf8', env }))![1]

    /** What Xcode does with the app target, without a project and without signing. */
    const extract = (name: string, trial: string[]): Metadata => {
      const at = (rest: string) => join(out, name, rest)
      mkdirSync(at(''))
      app(['-wmo', '-c', '-emit-const-values-path', at('all.swiftconstvalues'), '-Xfrontend', '-const-gather-protocols-file', '-Xfrontend', join(out, 'protocols.json'), '-o', at('all.o')], [plainProvider, ...trial])
      writeFileSync(at('sources'), [...files, plainProvider, ...trial].join('\n'))
      writeFileSync(at('constants'), at('all.swiftconstvalues'))
      const values = { 'toolchain-dir': toolchain, 'module-name': 'OpenSlate', 'sdk-root': sdk, 'xcode-version': build, 'platform-family': 'iOS', 'deployment-target': '15.1', 'bundle-identifier': 'com.openslate.app', output: at(''), 'target-triple': target, 'source-file-list': at('sources'), 'swift-const-vals-list': at('constants') }
      const flags = ['--force', '--compile-time-extraction', '--deployment-aware-processing', '--no-app-shortcuts-localization']
      execFileSync(join(toolchain, 'usr/bin/appintentsmetadataprocessor'), [...Object.entries(values).flatMap(([key, value]) => [`--${key}`, value]), ...flags], { env, stdio: 'pipe' })
      return JSON.parse(readFileSync(at('Metadata.appintents/extract.actionsdata'), 'utf8')) as Metadata
    }

    const without = extract('without', [])
    const trial = extract('with', [TRIAL])
    const { AddGroceryItemIntent: added, ...others } = trial.actions
    expect(unordered(others)).toEqual(unordered(without.actions))
    expect(unordered(trial.autoShortcuts)).toEqual(unordered(without.autoShortcuts))
    expect(trial.autoShortcuts).toHaveLength(5)
    expect(Object.keys(without.entities)).toEqual([])
    expect(added.assistantDefinedSchemas).toMatchObject([{ domain: 'reminders', name: 'CreateReminderIntent' }])
    expect(added.availabilityAnnotations.LNPlatformNameIOS.introducedVersion).toBe('27.0')
    expect(added.parameters.map((p) => p.name)).toEqual(['title', 'list', 'note', 'isFlagged', 'images', 'tags', 'urls', 'dueDate', 'recurrence', 'locationTrigger', 'section'])
    expect(Object.fromEntries(Object.entries(trial.entities).map(([name, e]) => [name, e.assistantDefinedSchemas.map((s) => s.name)]))).toEqual({
      GroceryItemEntity: ['ReminderEntity'],
      GroceryListEntity: ['ListEntity'],
      GroceryPlaceEntity: ['LocationTriggerEntity'],
      GrocerySectionEntity: ['SectionEntity'],
    })

    // The check has teeth: without one parameter that we do not use, the compiler is content and this step is not.
    const less = join(out, 'Less.swift')
    writeFileSync(less, readFileSync(TRIAL, 'utf8').replace('  var section: GrocerySectionEntity?\n', '').replace(' || section != nil', ''))
    expect(() => extract('less', [less])).toThrow(/appintentsmetadataprocessor/)
    expect(existsSync(join(out, 'less/all.o'))).toBe(true)
  }, 300_000)
})
