import { beforeEach, describe, expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({
  nativeApplicationVersion: null as string | null,
  nativeBuildVersion: null as string | null,
}))
const config = vi.hoisted(() => ({ expoConfig: undefined as unknown, manifest2: undefined as unknown }))

vi.mock('expo-application', () => app)
vi.mock('expo-constants', () => ({ default: config }))

import { getAppVersionInfo } from './app-info'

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
    expect(getAppVersionInfo()).toEqual({ version: '1.4.0', build: '87' })
  })

  it('falls back to the config when native values are absent', () => {
    config.expoConfig = { version: '1.0.0', ios: { buildNumber: '3' } }
    expect(getAppVersionInfo()).toEqual({ version: '1.0.0', build: '3' })
    config.expoConfig = { version: '1.0.0', android: { versionCode: 9 } }
    expect(getAppVersionInfo()).toEqual({ version: '1.0.0', build: '9' })
  })

  it('has a default version and an empty build when nothing is known', () => {
    expect(getAppVersionInfo()).toEqual({ version: '1.0.0', build: '' })
  })
})
