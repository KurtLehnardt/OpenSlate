import { beforeEach, describe, expect, it, vi } from 'vitest'

const expo = vi.hoisted(() => ({ requireOptionalNativeModule: vi.fn() }))
vi.mock('expo', () => expo)

describe('getHouseholdSync', () => {
  beforeEach(() => {
    vi.resetModules()
    expo.requireOptionalNativeModule.mockReset()
  })

  it('is null when the build has no native module (Expo Go, Android, web)', async () => {
    expo.requireOptionalNativeModule.mockReturnValue(null)
    const { getHouseholdSync } = await import('./index')
    expect(getHouseholdSync()).toBeNull()
    expect(expo.requireOptionalNativeModule).toHaveBeenCalledWith('OpenSlateHouseholdSync')
  })

  it('is null, not a crash, when looking the module up throws', async () => {
    expo.requireOptionalNativeModule.mockImplementation(() => {
      throw new Error('no native runtime')
    })
    const { getHouseholdSync } = await import('./index')
    expect(getHouseholdSync()).toBeNull()
  })

  it('returns the native module when present, looked up once', async () => {
    const mod = { isConfigured: vi.fn() }
    expo.requireOptionalNativeModule.mockReturnValue(mod)
    const { getHouseholdSync } = await import('./index')
    expect(getHouseholdSync()).toBe(mod)
    expect(getHouseholdSync()).toBe(mod)
    expect(expo.requireOptionalNativeModule).toHaveBeenCalledTimes(1)
  })
})
