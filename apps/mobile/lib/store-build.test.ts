/**
 * The store build has Household sharing and Sign in with Kroger (issue #258, owner's
 * decision of 28 December 2026). scripts/store-build-check.js stops a production build
 * for iOS on EAS when a setting is missing, and no other build.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { aiInThisBuild } from './ai/build'
import { parseProjectApp } from './grocery/kroger/broker'
import { assertStoreBuild, isStoreBuild, storeBuildProblems } from '../scripts/store-build-check'

const ROOT = resolve(import.meta.dirname, '..')
const SCRIPT = join(ROOT, 'scripts/store-build-check.js')

// Invented values: the real ones are only in the EAS environment.
const SETTINGS = {
  OPENSLATE_ICLOUD_SYNC: '1',
  EXPO_PUBLIC_OPENSLATE_AI: 'off',
  EXPO_PUBLIC_KROGER_CLIENT_ID: 'invented-client-id',
  EXPO_PUBLIC_KROGER_BROKER_URL: 'https://token-server.example',
}
const STORE = { EAS_BUILD: 'true', EAS_BUILD_PROFILE: 'production', EAS_BUILD_PLATFORM: 'ios' }

const eas = ts.parseConfigFileTextToJson('eas.json', readFileSync(join(ROOT, 'eas.json'), 'utf8')).config as {
  build: Record<string, { env?: Record<string, string>; environment?: string; extends?: string }>
}

describe('the production profile', () => {
  it('turns Household sharing on, AI off, and takes its other settings from the production environment on EAS', () => {
    expect(eas.build.production.env).toEqual({ OPENSLATE_ICLOUD_SYNC: '1', EXPO_PUBLIC_OPENSLATE_AI: 'off' })
    expect(eas.build.production.environment).toBe('production')
  })

  it('is the only profile that does, and no profile holds a Kroger setting', () => {
    for (const [name, profile] of Object.entries(eas.build)) {
      if (name !== 'production') {
        expect(profile.env ?? {}, name).not.toHaveProperty('OPENSLATE_ICLOUD_SYNC')
        expect(profile.env ?? {}, name).not.toHaveProperty('EXPO_PUBLIC_OPENSLATE_AI')
      }
      expect(Object.keys(profile.env ?? {}).filter((k) => /KROGER/i.test(k)), name).toEqual([])
    }
  })

  it('runs the check before the install on EAS', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['eas-build-pre-install']).toBe('node scripts/store-build-check.js')
  })
})

describe('the store build check', () => {
  it('accepts a complete store build', () => {
    expect(storeBuildProblems(SETTINGS)).toEqual([])
    expect(() => assertStoreBuild({ ...STORE, ...SETTINGS })).not.toThrow()
  })

  it.each(Object.keys(SETTINGS))('stops a store build without %s, and names it', (name) => {
    for (const value of [undefined, '', ' ']) {
      const env = { ...STORE, ...SETTINGS, [name]: value }
      expect(storeBuildProblems(env)).toHaveLength(1)
      expect(() => assertStoreBuild(env)).toThrow(name)
    }
  })

  it('never says a value', () => {
    const env = { ...STORE, OPENSLATE_ICLOUD_SYNC: 'secret-a', EXPO_PUBLIC_OPENSLATE_AI: 'secret-d', EXPO_PUBLIC_KROGER_CLIENT_ID: 'secret:b', EXPO_PUBLIC_KROGER_BROKER_URL: 'http://secret-c.example' }
    expect(storeBuildProblems(env)).toHaveLength(4)
    expect(storeBuildProblems(env).join(' ')).not.toMatch(/secret/)
  })

  it.each([
    ['no EAS at all (CI, a local build)', {}],
    ['the preview profile', { ...STORE, EAS_BUILD_PROFILE: 'preview' }],
    ['the development profile', { ...STORE, EAS_BUILD_PROFILE: 'development' }],
    ['Android, which has neither feature', { ...STORE, EAS_BUILD_PLATFORM: 'android' }],
    ['the computer that starts the build', { EAS_BUILD_PROFILE: 'production' }],
  ])('leaves %s alone', (_name, env) => {
    expect(isStoreBuild(env)).toBe(false)
    expect(() => assertStoreBuild(env)).not.toThrow()
  })

  it.each([
    ['invented-client-id', 'https://token-server.example'],
    ['invented-client-id', 'https://token-server.example/'],
    ['invented-client-id', 'https://token-server.example/path'],
    ['invented-client-id', 'http://token-server.example'],
    ['invented-client-id', 'https://api.kroger.com'],
    ['invented-client-id', 'https://api.kroger.com.'],
    ['invented-client-id', 'https://user@token-server.example'],
    ['invented-client-id', 'token-server.example'],
    ['with:colon', 'https://token-server.example'],
    ['with space', 'https://token-server.example'],
    ['x'.repeat(201), 'https://token-server.example'],
    [' invented-client-id ', ' https://token-server.example '],
  ])('agrees with the app on whether Sign in with Kroger is there: %s, %s', (clientId, brokerUrl) => {
    const problems = storeBuildProblems({ ...SETTINGS, EXPO_PUBLIC_KROGER_CLIENT_ID: clientId, EXPO_PUBLIC_KROGER_BROKER_URL: brokerUrl })
    expect(problems.length === 0).toBe(parseProjectApp({ clientId, brokerUrl }) !== null)
  })
})

describe('the check as a command', () => {
  const run = (env: Record<string, string>, ...args: string[]) => {
    try {
      const out = execFileSync(process.execPath, [SCRIPT, ...args], { env: env as unknown as NodeJS.ProcessEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      return { status: 0, out, err: '' }
    } catch (err) {
      const e = err as { status: number; stderr: string }
      return { status: e.status, out: '', err: e.stderr }
    }
  }

  it('is silent outside a store build', () => {
    expect(run({})).toEqual({ status: 0, out: '', err: '' })
  })

  it('fails a store build, and any environment with --now, with a plain message', () => {
    for (const result of [run(STORE), run({}, '--now')]) {
      expect(result.status).toBe(1)
      for (const name of Object.keys(SETTINGS)) expect(result.err).toContain(name)
    }
  })

  it('passes a complete one', () => {
    expect(run({ ...STORE, ...SETTINGS }).status).toBe(0)
    expect(run(SETTINGS, '--now').status).toBe(0)
  })
})

describe('app.config.ts', () => {
  const load = async (env: Record<string, string>) => {
    vi.resetModules()
    for (const name of [...Object.keys(SETTINGS), ...Object.keys(STORE)]) vi.stubEnv(name, env[name] ?? '')
    vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')
    const { default: makeConfig } = await import('../app.config')
    return makeConfig({ config: {} } as never)
  }
  afterEach(() => vi.unstubAllEnvs())

  it('stops an incomplete store build, and builds as before without the settings elsewhere', async () => {
    await expect(load(STORE)).rejects.toThrow('This store build is not complete')
    const config = await load({})
    expect(config.ios).not.toHaveProperty('privacyManifests')
    expect(config.plugins).toContainEqual(['./modules/openslate-household-sync/app.plugin.js', { enabled: false }])
  })

  it('only a build with AI may reach the home network without encryption, and no build may do more', async () => {
    const withAi = (await load({})).ios!.infoPlist!
    expect(withAi.NSAppTransportSecurity).toEqual({ NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true })
    expect(withAi.NSLocalNetworkUsageDescription).toMatch(/only when you enter its address/)
    for (const off of ['off', ' OFF ']) {
      const without = (await load({ EXPO_PUBLIC_OPENSLATE_AI: off })).ios!.infoPlist!
      expect(aiInThisBuild(off)).toBe(false)
      expect(without.NSAppTransportSecurity).toEqual({ NSAllowsArbitraryLoads: false })
      expect(without).not.toHaveProperty('NSLocalNetworkUsageDescription')
    }
    const store = JSON.stringify(await load({ ...STORE, ...SETTINGS }))
    expect(store).not.toMatch(/LocalNetwork|computer on your home network/)
    // Bonjour and exceptions for single hosts are not needed.
    expect(JSON.stringify([withAi, store])).not.toMatch(/NSBonjourServices|NSExceptionDomains|NSAllowsArbitraryLoads\\?":true|InWebContent|ForMedia/)
  })

  it('only a build with AI says that a parent can send a photo; the store build keeps the texts without it', async () => {
    const texts = async (env: Record<string, string>) => {
      const plugins = (await load(env)).plugins as unknown as Array<[string, { cameraPermission: string; photosPermission: string }]>
      const { cameraPermission, photosPermission } = plugins.find((p) => Array.isArray(p) && p[0] === 'expo-image-picker')![1]
      return [cameraPermission, photosPermission]
    }
    for (const text of await texts({})) expect(text).toMatch(/never uploaded, unless a parent chooses to send (it|one) to an AI provider\.$/)
    const sharing = await texts({ OPENSLATE_ICLOUD_SYNC: '1' })
    expect(sharing[1]).toMatch(/A photo goes to an AI provider only when a parent chooses to send it\.$/)
    for (const env of [{ EXPO_PUBLIC_OPENSLATE_AI: 'off' }, { ...STORE, ...SETTINGS }]) {
      const [camera, photos] = await texts(env)
      expect(camera).toBe(
        'OpenSlate uses the camera only when you tap Take a photo (recipes) or Take photo (events) to read a recipe or a calendar document, such as a school calendar. The picture is read on this device, then deleted. It is never uploaded.',
      )
      expect(photos).toMatch(/never uploaded\.$/)
      expect(photos).not.toMatch(/\bAI\b/)
    }
  })

  it('a store build has Household sharing, its photo text, and the collected data of store/app-privacy.md', async () => {
    const config = await load({ ...STORE, ...SETTINGS })
    expect(config.plugins).toContainEqual(['./modules/openslate-household-sync/app.plugin.js', { enabled: true }])
    expect(JSON.stringify(config.plugins)).toContain('unless Household sharing is on')
    const declared = config.ios?.privacyManifests?.NSPrivacyCollectedDataTypes ?? []
    expect(declared.map((d) => d.NSPrivacyCollectedDataType)).toEqual([
      'NSPrivacyCollectedDataTypeDeviceID',
      'NSPrivacyCollectedDataTypeOtherDiagnosticData',
    ])
    const answers = readFileSync(join(ROOT, 'store/app-privacy.md'), 'utf8')
    // The table of the answers to enter: exactly these types, with the same three answers.
    const rows = answers.split('\n').filter((line) => /^\| \*\*[^*|]+\*\* \| [^|]+ \| App Functionality \|/.test(line))
    expect(rows).toEqual(['| **Device ID** | Identifiers | App Functionality | Yes | No |', '| **Other Diagnostic Data** | Diagnostics | App Functionality | Yes | No |'])
    // The client id and the address are inlined into the JavaScript only, never into the native config.
    expect(JSON.stringify(config)).not.toMatch(/invented-client-id|token-server/)
  })
})
