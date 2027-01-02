import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SAY } from '../../lib/commands/sentences'

/** The native files must be in git and named as autolinking and the config plugin expect. */
const MODULE_DIR = join(import.meta.dirname)
const REQUIRED = [
  'app.plugin.js',
  'app-target/EventIntents.swift',
  'app-target/GroceryIntents.swift',
  'app-target/OpenSlateShortcuts.swift',
  'app-target/OpenSlateTestIntent.swift',
  'app-target/ReminderSchemas.swift',
  'app-target/TodayIntents.swift',
  'expo-module.config.json',
  'index.ts',
  'ios/CommandBridge.swift',
  'ios/CommandQueue.swift',
  'ios/OpenSlateCommands.podspec',
  'ios/OpenSlateCommandsModule.swift',
  'ios/SpokenCommand.swift',
  'ios/SpokenEvent.swift',
]
const read = (file: string): string => readFileSync(join(MODULE_DIR, file), 'utf8')
const code = (file: string): string => read(file).replace(/^\s*\/\/.*$/gm, '')

function trackedFiles(): string[] | null {
  try {
    const out = execFileSync('git', ['ls-files', '--', '.'], { cwd: MODULE_DIR, encoding: 'utf8' })
    return out.split('\n').filter(Boolean)
  } catch {
    return null // not a git checkout (an exported tarball)
  }
}

describe('openslate-commands native files', () => {
  it.each(REQUIRED)('%s is on disk', (file) => {
    expect(existsSync(join(MODULE_DIR, file)), file).toBe(true)
  })

  it('every required file is tracked by git (not hidden by a .gitignore rule)', () => {
    const tracked = trackedFiles()
    if (tracked === null) return
    for (const file of REQUIRED) expect(tracked, `${file} is not in git`).toContain(file)
  })

  it('the module config names the Swift module class that exists', () => {
    const config = JSON.parse(read('expo-module.config.json')) as { apple: { modules: string[] } }
    expect(read('ios/OpenSlateCommandsModule.swift')).toContain('class OpenSlateCommandsModule: Module')
    expect(config.apple.modules).toEqual(['OpenSlateCommandsModule'])
  })

  it('both sides have the same event, fields and functions', () => {
    const swift = read('ios/OpenSlateCommandsModule.swift')
    const js = read('index.ts')
    expect(swift).toContain('Events("onCommand")')
    expect(js).toContain("addListener(event: 'onCommand'")
    const native = [...swift.matchAll(/\bFunction\("(\w+)"\)/g)].map((m) => m[1])
    const queue = [...read('../../lib/commands/bridge.ts').split('export interface QueueNative {')[1].split('\n}')[0].matchAll(/^ {2}(\w+)\(/gm)].map((m) => m[1])
    expect(native.sort()).toEqual(['answer', 'fail', ...queue].sort())
    // The claim is asked within a transaction: a promise would count as no.
    expect(swift).not.toMatch(/AsyncFunction\(/)
    for (const name of ['answer', 'fail']) expect(js).toContain(`  ${name}(id: string, `)
    const fields = [...swift.matchAll(/"(\w+)": request\./g)].map((m) => m[1])
    expect(fields).toEqual(['id', 'kind', 'payload'])
    for (const field of fields) expect(js).toContain(`  ${field}: string\n`)
  })

  it('nothing that was said is logged by Swift or put into an error, and "saved" is said in the same words', () => {
    for (const file of readdirSync(join(MODULE_DIR, 'ios'), { recursive: true }).filter((f) => f.endsWith('.swift'))) {
      expect(code(`ios/${file}`), file).not.toMatch(/\b(?:print|NSLog|os_log|debugPrint|dump|fatalError|precondition|assert)\s*\(|\bLogger\b/)
    }
    expect(read('ios/SpokenCommand.swift')).toContain(`static let saved = ${JSON.stringify(SAY.saved)}`)
    expect(read('ios/SpokenCommand.swift')).toContain(`static let savedToAsk = ${JSON.stringify(SAY.savedToAsk)}`)
  })

  it('no intent is in the pod: iOS reads them from the main app target only', () => {
    for (const file of readdirSync(join(MODULE_DIR, 'ios'), { recursive: true }).filter((f) => f.endsWith('.swift'))) {
      expect(code(`ios/${file}`), file).not.toMatch(/import AppIntents|: AppIntent\b/)
    }
  })

  it('every type in the app target starts only on iOS 17 or later (the trial for Siri AI: 27), and every intent runs without a screen and on a locked device', () => {
    for (const file of readdirSync(join(MODULE_DIR, 'app-target'), { recursive: true })) {
      const swift = code(`app-target/${file}`)
      const types = swift.match(/^(struct|enum|class|actor|extension) .*$/gm) ?? []
      expect(types.length).toBeGreaterThan(0)
      const since = file === 'ReminderSchemas.swift' ? '27' : '17'
      const available = new RegExp(`@available\\(iOS ${since}\\.0, \\*\\)\\n(@App(Intent|Entity|Enum)\\(schema: [.\\w]+\\)\\n)?(struct|enum|class|actor|extension) `, 'g')
      expect(swift.match(available), String(file)).toHaveLength(types.length)
      const intents = swift.match(/: AppIntent \{|^@AppIntent\(/gm)?.length ?? 0
      expect(swift.match(/static let openAppWhenRun = false/g)?.length ?? 0, String(file)).toBe(intents)
      expect(swift.match(/static let authenticationPolicy = IntentAuthenticationPolicy\.alwaysAllowed/g)?.length ?? 0, String(file)).toBe(intents)
    }
  })

  it('the app has one provider of App Shortcuts, and its intents reach the queue only through SpokenCommand', () => {
    const all = readdirSync(join(MODULE_DIR, 'app-target'), { recursive: true }).map((file) => code(`app-target/${file}`))
    expect(all.join('\n').match(/: AppShortcutsProvider\b/g)).toHaveLength(1)
    const groceries = code('app-target/GroceryIntents.swift')
    expect(groceries).toContain('SpokenCommand("grocery.add", ["items": items], adds: true)')
    expect(groceries).toContain('SpokenCommand("grocery.read", adds: false)')
    expect(groceries).toContain('requestValueDialog: "What should I add?"')
    expect(groceries).not.toMatch(/CommandBridge|CommandQueue/)
    const today = code('app-target/TodayIntents.swift')
    expect(today).toContain('SpokenCommand("agenda.read", adds: false)')
    expect(today).toContain('SpokenCommand("dinner.read", adds: false)')
    expect(today).not.toMatch(/CommandBridge|CommandQueue|isProtectedDataAvailable/)
  })

  it('the trial for Siri AI has one action, writes through SpokenCommand, and gives iOS nothing that is stored', () => {
    const trial = code('app-target/ReminderSchemas.swift')
    expect(trial.match(/@AppIntent\(.*/g)).toEqual(['@AppIntent(schema: .reminders.createReminder)'])
    // The same command as "Add to Groceries" sends.
    expect(trial).toContain('SpokenCommand("grocery.add", ["items": title], adds: true).orWaiting()')
    // Only the trial takes a second call for the same wish.
    for (const file of ['GroceryIntents', 'EventIntents', 'TodayIntents']) expect(code(`app-target/${file}.swift`)).not.toContain('orWaiting')
    expect(trial.match(/SpokenCommand\(/g)).toHaveLength(1)
    expect(trial).not.toMatch(/CommandBridge|CommandQueue|isProtectedDataAvailable/)
    // Refused before the command, and a result only for what was done.
    expect(trial.indexOf('if hasMore { throw')).toBeGreaterThan(0)
    expect(trial.indexOf('if hasMore { throw')).toBeLessThan(trial.indexOf('SpokenCommand('))
    expect(trial).toMatch(/guard end\.done else \{ throw NotAdded\(sentence: end\.sentence\) \}[\s\S]*return \.result\(/)
    // No search index (decision 3), no Reminders permission, no tool intent, no second provider of shortcuts.
    expect(trial).not.toMatch(/IndexedEntity|CoreSpotlight|CSSearchable|indexAppEntities|EventKit|INIntent|AppShortcut|ToolIntent|\.donate\(/)
  })

  it('an event is only added through the conversation that reads it back, and only "Change it" brings the app to the front', () => {
    const event = code('app-target/EventIntents.swift')
    expect(event).toContain('SpokenEvent.add(event, asking: person,')
    expect(event).toContain('requestValueDialog: "What and when?"')
    expect(event).not.toMatch(/SpokenCommand|CommandBridge|CommandQueue|confirmed/)
    const all = readdirSync(join(MODULE_DIR, 'app-target'), { recursive: true }).map((file) => code(`app-target/${file}`)).join('\n')
    expect(all.match(/supportedModes/g)).toHaveLength(1)
    expect(event).toContain('static var supportedModes: IntentModes { [.background, .foreground(.dynamic)] }')
    expect(all.match(/continueInForeground/g)).toHaveLength(1)
  })

  it('the lock is read from iOS in one place, and what is not known is sent as not known', () => {
    const command = code('ios/SpokenCommand.swift')
    expect(command).toContain('return !UIApplication.shared.isProtectedDataAvailable')
    expect(command).toMatch(/#else\s+return nil/)
    expect(code('ios/SpokenEvent.swift')).toContain('locked: SpokenCommand.isLocked')
    expect(command).toContain('locked: Self.isLocked()')
  })
})

describe('the config plugin', () => {
  const require = createRequire(import.meta.url)
  const plugin = require('./app.plugin.js') as {
    (config: object, props?: { testIntent?: boolean; siriSchemas?: boolean }): { mods?: { ios?: Record<string, unknown> } }
    addToAppTarget(project: object, projectName: string, files: string[]): object
    removeFromAppTarget(project: object, projectName: string, files: string[]): object
  }
  const folders: string[] = []

  afterEach(() => {
    vi.unstubAllEnvs()
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
  })

  /** The parts of a generated Xcode project that the plugin reads. */
  const emptyProject = () => {
    const root = mkdtempSync(join(tmpdir(), 'commands-plugin-'))
    folders.push(root)
    const file = join(root, 'project.pbxproj')
    writeFileSync(
      file,
      `// !$*UTF8*$!
{
  archiveVersion = 1;
  objectVersion = 46;
  objects = {
/* Begin PBXBuildFile section */
/* End PBXBuildFile section */
/* Begin PBXFileReference section */
/* End PBXFileReference section */
/* Begin PBXFrameworksBuildPhase section */
    F1 /* Frameworks */ = {isa = PBXFrameworksBuildPhase; files = ( ); };
/* End PBXFrameworksBuildPhase section */
/* Begin PBXGroup section */
    G1 = {isa = PBXGroup; children = ( G2 /* OpenSlate */, G3 /* Frameworks */, ); sourceTree = "<group>"; };
    G2 /* OpenSlate */ = {isa = PBXGroup; children = ( ); name = OpenSlate; sourceTree = "<group>"; };
    G3 /* Frameworks */ = {isa = PBXGroup; children = ( ); name = Frameworks; sourceTree = "<group>"; };
/* End PBXGroup section */
/* Begin PBXNativeTarget section */
    T1 /* OpenSlate */ = {isa = PBXNativeTarget; buildPhases = ( S1 /* Sources */, F1 /* Frameworks */, ); name = OpenSlate; productType = "com.apple.product-type.application"; };
/* End PBXNativeTarget section */
/* Begin PBXProject section */
    P1 /* Project object */ = {isa = PBXProject; mainGroup = G1; targets = ( T1 /* OpenSlate */, ); };
/* End PBXProject section */
/* Begin PBXSourcesBuildPhase section */
    S1 /* Sources */ = {isa = PBXSourcesBuildPhase; files = ( ); };
/* End PBXSourcesBuildPhase section */
  };
  rootObject = P1 /* Project object */;
}
`
    )
    return (require('xcode') as { project(file: string): { parseSync(): { writeSync(): string } } }).project(file).parseSync()
  }

  it.each(['OpenSlateTestIntent.swift', 'ReminderSchemas.swift'])('takes %s out of a project that had it, and leaves the other intents and the framework', (optional) => {
    const intents = ['GroceryIntents.swift', 'EventIntents.swift', 'TodayIntents.swift', 'OpenSlateShortcuts.swift']
    const project = emptyProject()
    plugin.addToAppTarget(project, 'OpenSlate', intents)
    const before = project.writeSync()
    expect(before).toMatch(/GroceryIntents\.swift in Sources/)
    for (const file of intents) expect(before).toContain(`${file} in Sources`)
    expect(before).toMatch(/AppIntents\.framework in Frameworks \*\/;? = \{[^\n]*Weak/)
    plugin.addToAppTarget(project, 'OpenSlate', [...intents, optional])
    expect(project.writeSync()).toContain(`${optional} in Sources`)
    plugin.removeFromAppTarget(project, 'OpenSlate', [optional])
    expect(project.writeSync()).toBe(before)
    // Nothing to remove: the project stays as it is.
    plugin.removeFromAppTarget(project, 'OpenSlate', [optional])
    expect(project.writeSync()).toBe(before)
  })

  it('copies the intents of every build, and the test intent and its phrase only with the flag', async () => {
    const root = mkdtempSync(join(tmpdir(), 'commands-plugin-'))
    folders.push(root)
    mkdirSync(join(root, 'OpenSlate'))
    writeFileSync(join(root, 'OpenSlate/AppDelegate.swift'), '')
    const prebuild = async (testIntent: boolean, siriSchemas = false) => {
      const config = plugin({ name: 'OpenSlate', slug: 'skylite' }, { testIntent, siriSchemas })
      const mod = config.mods!.ios!.dangerous as (c: object) => Promise<unknown>
      await mod({ ...config, modRequest: { platform: 'ios', modName: 'dangerous', platformProjectRoot: root, projectName: 'OpenSlate' }, modResults: {} })
      return readdirSync(join(root, 'OpenSlate'), { recursive: true }).sort()
    }
    const always = ['AppDelegate.swift', 'EventIntents.swift', 'GroceryIntents.swift', 'OpenSlateShortcuts.swift', 'TodayIntents.swift']
    const provider = () => readFileSync(join(root, 'OpenSlate/OpenSlateShortcuts.swift'), 'utf8')
    const plain = async () => {
      expect(await prebuild(false)).toEqual(always)
      expect(provider()).not.toMatch(/OpenSlateTestIntent|start test/)
      expect(provider().match(/AppShortcut\(/g)).toHaveLength(5)
    }
    await plain()
    expect(await prebuild(true)).toEqual([...always, 'OpenSlateTestIntent.swift'].sort())
    expect(provider()).toBe(read('app-target/OpenSlateShortcuts.swift'))
    expect(provider()).toContain('intent: OpenSlateTestIntent()')
    expect(provider()).toContain('"\\(.applicationName) start test"')
    expect(provider().match(/AppShortcut\(/g)).toHaveLength(6)
    // Over the ios folder that the build with the flag left.
    await plain()
    // The trial for Siri AI adds its one file and changes no other.
    const texts = () => always.map((file) => readFileSync(join(root, 'OpenSlate', file), 'utf8'))
    const before = texts()
    expect(await prebuild(false, true)).toEqual([...always, 'ReminderSchemas.swift'].sort())
    expect(texts()).toEqual(before)
    expect(readFileSync(join(root, 'OpenSlate/ReminderSchemas.swift'), 'utf8')).toBe(read('app-target/ReminderSchemas.swift'))
    await plain()
  })

  it('app.config.ts gives Siri no second name: it did not help, and other apps have it (docs/specs/smart-home.md, 5.7)', async () => {
    vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')
    const { default: makeConfig } = await import('../../app.config')
    expect(makeConfig({ config: {} } as never).ios!.infoPlist).not.toHaveProperty('INAlternativeAppNames')
  })

  it.each([
    ['OPENSLATE_TEST_INTENT', 'testIntent'],
    ['OPENSLATE_SIRI_SCHEMAS', 'siriSchemas'],
  ])('app.config.ts passes %s on, and refuses it in the store build', async (flag, prop) => {
    const off = { testIntent: false, siriSchemas: false }
    for (const name of ['OPENSLATE_TEST_INTENT', 'OPENSLATE_SIRI_SCHEMAS']) vi.stubEnv(name, '')
    vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')
    const { default: makeConfig } = await import('../../app.config')
    const props = () =>
      ((makeConfig({ config: {} } as never).plugins ?? []) as [string, unknown][]).find((p) => p[0] === './modules/openslate-commands/app.plugin.js')?.[1]
    expect(props()).toEqual(off)
    vi.stubEnv(flag, '0')
    expect(props()).toEqual(off)
    vi.stubEnv(flag, '1')
    expect(props()).toEqual({ ...off, [prop]: true })
    vi.stubEnv(flag, 'yes')
    expect(props).toThrow(`${flag} must be 1`)
    vi.stubEnv(flag, '1')
    vi.stubEnv('EAS_BUILD', 'true')
    vi.stubEnv('EAS_BUILD_PROFILE', 'production')
    vi.stubEnv('EAS_BUILD_PLATFORM', 'ios')
    expect(props).toThrow(/not for the store build/)
  })
})
