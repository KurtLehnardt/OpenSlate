import { beforeEach, describe, expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({
  nativeApplicationVersion: null as string | null,
  nativeBuildVersion: null as string | null,
}))
const config = vi.hoisted(() => ({ expoConfig: undefined as unknown, manifest2: undefined as unknown }))

vi.mock('expo-application', () => app)
vi.mock('expo-constants', () => ({ default: config }))

import { appBuildKey, getAppVersionInfo, type AppVersionInfo } from './app-info'

describe('getAppVersionInfo', () => {
  beforeEach(() => {
    app.nativeApplicationVersion = null
    app.nativeBuildVersion = null
    config.expoConfig = undefined
    config.manifest2 = undefined
  })

  it('prefers the native version and build number', () => {
    app.nativeApplicationVersion = '1.4.0'
    app.nativeBuildVersion = '87'
    config.expoConfig = { version: '1.0.0', ios: { buildNumber: '1' } }
    expect(getAppVersionInfo()).toEqual({ version: '1.4.0', build: '87', sha: '', builtAt: '' })
  })

  it('falls back to the config when native values are absent', () => {
    config.expoConfig = { version: '1.0.0', ios: { buildNumber: '3' } }
    expect(getAppVersionInfo()).toEqual({ version: '1.0.0', build: '3', sha: '', builtAt: '' })
    config.expoConfig = { version: '1.0.0', android: { versionCode: 9 } }
    expect(getAppVersionInfo()).toEqual({ version: '1.0.0', build: '9', sha: '', builtAt: '' })
  })

  it('has a default version and an empty build when nothing is known', () => {
    expect(getAppVersionInfo()).toEqual({ version: '1.0.0', build: '', sha: '', builtAt: '' })
  })

  it('reads the commit and build time of a script build from extra.build', () => {
    app.nativeApplicationVersion = '1.0.0'
    app.nativeBuildVersion = '569'
    config.expoConfig = { version: '1.0.0', extra: { build: { sha: '2c5bdf0', builtAt: '20261223T174500Z' } } }
    expect(getAppVersionInfo()).toEqual({ version: '1.0.0', build: '569', sha: '2c5bdf0', builtAt: '20261223T174500Z' })
  })

  it('ignores a malformed extra.build', () => {
    config.expoConfig = { version: '1.0.0', extra: { build: { sha: 7, builtAt: null } } }
    expect(getAppVersionInfo()).toMatchObject({ sha: '', builtAt: '' })
    config.expoConfig = { version: '1.0.0', extra: { build: 'abc' } }
    expect(getAppVersionInfo()).toMatchObject({ sha: '', builtAt: '' })
  })
})

describe('appBuildKey (architecture review H1)', () => {
  const info = (over: Partial<AppVersionInfo> = {}): AppVersionInfo => ({ version: '1.0.0', build: '', sha: '', builtAt: '', ...over })

  beforeEach(() => {
    app.nativeApplicationVersion = null
    app.nativeBuildVersion = null
    config.expoConfig = undefined
    config.manifest2 = undefined
  })

  it('keeps the plain version (build) form of an EAS build, so its key does not change', () => {
    expect(appBuildKey(info({ build: '87' }))).toBe('1.0.0 (87)')
  })

  it('is the version alone when nothing else is known (Expo Go, tests): stable and never empty', () => {
    expect(appBuildKey(info())).toBe('1.0.0')
    expect(appBuildKey()).toBe('1.0.0')
    expect(appBuildKey()).toBe(appBuildKey())
  })

  it('combines version, build, commit and build time of a script build', () => {
    expect(appBuildKey(info({ build: '569', sha: '2c5bdf0', builtAt: '20261223T174500Z' }))).toBe('1.0.0 (569) 2c5bdf0 20261223T174500Z')
  })

  it('changes when any part changes, so every newly installed build counts as an update', () => {
    const base = info({ build: '569', sha: '2c5bdf0', builtAt: '20261223T174500Z' })
    const key = appBuildKey(base)
    for (const over of [
      { version: '1.0.1' },
      { build: '570' },
      { sha: '2c5bdf0-dirty' },
      { sha: '9a8b7c6' },
      { builtAt: '20261223T180000Z' },
    ]) {
      expect(appBuildKey({ ...base, ...over })).not.toBe(key)
    }
  })

  it('no longer collapses every sideloaded build to the same key (the old build "1")', () => {
    const a = appBuildKey(info({ build: '1', sha: '2c5bdf0', builtAt: '20261223T174500Z' }))
    const b = appBuildKey(info({ build: '1', sha: '2c5bdf0', builtAt: '20261224T090000Z' }))
    expect(a).not.toBe(b)
  })

  it('reads the installed build when called without arguments', () => {
    app.nativeApplicationVersion = '1.0.0'
    app.nativeBuildVersion = '569'
    config.expoConfig = { extra: { build: { sha: '2c5bdf0', builtAt: '20261223T174500Z' } } }
    expect(appBuildKey()).toBe('1.0.0 (569) 2c5bdf0 20261223T174500Z')
  })
})
