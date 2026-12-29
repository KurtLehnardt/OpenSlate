import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** The native files must be in git and named as autolinking and the config plugin expect. */
const MODULE_DIR = join(import.meta.dirname)
const REQUIRED = [
  'app.plugin.js',
  'app-target/OpenSlateTestIntent.swift',
  'expo-module.config.json',
  'index.ts',
  'ios/CommandBridge.swift',
  'ios/OpenSlateCommands.podspec',
  'ios/OpenSlateCommandsModule.swift',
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
    expect([...swift.matchAll(/\bFunction\("(\w+)"\)/g)].map((m) => m[1])).toEqual(['answer', 'fail'])
    for (const name of ['answer', 'fail']) expect(js).toContain(`  ${name}(id: string, `)
    const fields = [...swift.matchAll(/"(\w+)": request\./g)].map((m) => m[1])
    expect(fields).toEqual(['id', 'kind', 'payload'])
    for (const field of fields) expect(js).toContain(`  ${field}: string\n`)
  })

  it('no intent is in the pod: iOS reads them from the main app target only', () => {
    for (const file of readdirSync(join(MODULE_DIR, 'ios'), { recursive: true }).filter((f) => f.endsWith('.swift'))) {
      expect(code(`ios/${file}`), file).not.toMatch(/import AppIntents|: AppIntent\b/)
    }
  })

  it('every type in the app target starts only on iOS 17 or later, and none opens the app or needs an unlocked device', () => {
    for (const file of readdirSync(join(MODULE_DIR, 'app-target'), { recursive: true })) {
      const swift = code(`app-target/${file}`)
      const types = swift.match(/^(struct|enum|class|actor|extension) .*$/gm) ?? []
      expect(types.length).toBeGreaterThan(0)
      expect(swift.match(/@available\(iOS 17\.0, \*\)\n(struct|enum|class|actor|extension) /g)).toHaveLength(types.length)
      expect(swift).toContain('static let openAppWhenRun = false')
      expect(swift).toContain('static let authenticationPolicy = IntentAuthenticationPolicy.alwaysAllowed')
    }
  })
})

describe('the config plugin', () => {
  const require = createRequire(import.meta.url)
  const plugin = require('./app.plugin.js') as {
    (config: object, props?: { testIntent?: boolean }): { mods?: { ios?: Record<string, unknown> } }
    addToAppTarget(project: object, projectName: string, files: string[]): object
  }

  afterEach(() => vi.unstubAllEnvs())

  it('changes nothing without the test intent', () => {
    const config = { name: 'OpenSlate', slug: 'skylite' }
    expect(plugin(config)).toBe(config)
    expect(plugin(config, { testIntent: false })).toBe(config)
    expect(Object.keys(plugin(config, { testIntent: true }).mods?.ios ?? {}).sort()).toEqual(['dangerous', 'xcodeproj'])
  })

  it('app.config.ts passes OPENSLATE_TEST_INTENT on, and refuses it in the store build', async () => {
    vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')
    const { default: makeConfig } = await import('../../app.config')
    const props = () =>
      ((makeConfig({ config: {} } as never).plugins ?? []) as [string, unknown][]).find((p) => p[0] === './modules/openslate-commands/app.plugin.js')?.[1]
    vi.stubEnv('OPENSLATE_TEST_INTENT', '')
    expect(props()).toEqual({ testIntent: false })
    vi.stubEnv('OPENSLATE_TEST_INTENT', '1')
    expect(props()).toEqual({ testIntent: true })
    vi.stubEnv('OPENSLATE_TEST_INTENT', 'yes')
    expect(props).toThrow(/must be 1/)
    vi.stubEnv('OPENSLATE_TEST_INTENT', '1')
    vi.stubEnv('EAS_BUILD', 'true')
    vi.stubEnv('EAS_BUILD_PROFILE', 'production')
    vi.stubEnv('EAS_BUILD_PLATFORM', 'ios')
    expect(props).toThrow(/not for the store build/)
  })
})
