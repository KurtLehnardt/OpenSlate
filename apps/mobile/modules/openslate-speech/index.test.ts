import { beforeEach, describe, expect, it, vi } from 'vitest'

const expo = vi.hoisted(() => ({ requireOptionalNativeModule: vi.fn() }))
vi.mock('expo', () => expo)

describe('getSpeech', () => {
  beforeEach(() => {
    vi.resetModules()
    expo.requireOptionalNativeModule.mockReset()
  })

  it('is null when the build has no native module (Expo Go, Android, web)', async () => {
    expo.requireOptionalNativeModule.mockReturnValue(null)
    const { getSpeech } = await import('./index')
    expect(getSpeech()).toBeNull()
    expect(expo.requireOptionalNativeModule).toHaveBeenCalledWith('OpenSlateSpeech')
  })

  it('is null, not a crash, when looking the module up throws', async () => {
    expo.requireOptionalNativeModule.mockImplementation(() => {
      throw new Error('no native runtime')
    })
    const { getSpeech } = await import('./index')
    expect(getSpeech()).toBeNull()
  })

  it('returns the native module when present, looked up once', async () => {
    const mod = { startAsync: vi.fn() }
    expo.requireOptionalNativeModule.mockReturnValue(mod)
    const { getSpeech } = await import('./index')
    expect(getSpeech()).toBe(mod)
    expect(getSpeech()).toBe(mod)
    expect(expo.requireOptionalNativeModule).toHaveBeenCalledTimes(1)
  })
})
