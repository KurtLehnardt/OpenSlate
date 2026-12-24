import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * app.config.ts stamps a build made by scripts/ios-device-install.sh with its own
 * build number, commit and build time (architecture review H1); an EAS build gets
 * none of them, so eas.json's autoIncrement keeps owning its build number.
 */
const { default: makeConfig } = await import('../app.config')

const build = (env: Record<string, string | undefined> = {}) => {
  vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '00000000-0000-4000-8000-000000000000')
  vi.stubEnv('OPENSLATE_BUILD_NUMBER', env.OPENSLATE_BUILD_NUMBER ?? '')
  vi.stubEnv('OPENSLATE_BUILD_SHA', env.OPENSLATE_BUILD_SHA ?? '')
  vi.stubEnv('OPENSLATE_BUILD_TIME', env.OPENSLATE_BUILD_TIME ?? '')
  return makeConfig({ config: {} } as never)
}

describe('app config build identity (H1)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('writes no build number and no extra.build without the variables (EAS builds, Expo Go)', () => {
    const config = build()
    expect(config.ios).not.toHaveProperty('buildNumber')
    expect(config.android).not.toHaveProperty('versionCode')
    expect(config.extra).not.toHaveProperty('build')
    expect(config.extra?.eas).toEqual({ projectId: '00000000-0000-4000-8000-000000000000' })
  })

  it('sets ios.buildNumber, android.versionCode and extra.build from the script variables', () => {
    const config = build({ OPENSLATE_BUILD_NUMBER: '569', OPENSLATE_BUILD_SHA: '2c5bdf0', OPENSLATE_BUILD_TIME: '20261223T174500Z' })
    expect(config.ios?.buildNumber).toBe('569')
    expect(config.android?.versionCode).toBe(569)
    expect(config.extra?.build).toEqual({ sha: '2c5bdf0', builtAt: '20261223T174500Z' })
    // The rest of the platform config is untouched.
    expect(config.ios?.bundleIdentifier).toBe('com.openslate.app')
    expect(config.android?.package).toBe('com.openslate.app')
    expect(config.extra?.router).toEqual({ origin: false })
  })

  it('accepts a commit from a tree with uncommitted changes', () => {
    expect(build({ OPENSLATE_BUILD_SHA: '2c5bdf0-dirty' }).extra?.build).toEqual({ sha: '2c5bdf0-dirty' })
  })

  it.each(['0', '-1', '1.5', 'abc', '01', '2100000001'])('refuses build number %s', (n) => {
    expect(() => build({ OPENSLATE_BUILD_NUMBER: n })).toThrow(/OPENSLATE_BUILD_NUMBER/)
  })

  it('accepts the largest Android versionCode', () => {
    expect(build({ OPENSLATE_BUILD_NUMBER: '2100000000' }).android?.versionCode).toBe(2100000000)
  })

  it.each(['abc', '2C5BDF0', '2c5bdf', '2c5bdf0-clean'])('refuses commit %s', (sha) => {
    expect(() => build({ OPENSLATE_BUILD_SHA: sha })).toThrow(/OPENSLATE_BUILD_SHA/)
  })

  it.each(['2026-12-23', '20261223T174500', '1766511900'])('refuses build time %s', (t) => {
    expect(() => build({ OPENSLATE_BUILD_TIME: t })).toThrow(/OPENSLATE_BUILD_TIME/)
  })
})
