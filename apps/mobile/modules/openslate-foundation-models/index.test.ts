import { beforeEach, describe, expect, it, vi } from 'vitest'

const expo = vi.hoisted(() => ({ requireOptionalNativeModule: vi.fn() }))
vi.mock('expo', () => expo)

describe('getOnDeviceModel', () => {
  beforeEach(() => {
    vi.resetModules()
    expo.requireOptionalNativeModule.mockReset()
  })

  it('is null when the build has no native module (Expo Go, Android, web)', async () => {
    expo.requireOptionalNativeModule.mockReturnValue(null)
    const { getOnDeviceModel } = await import('./index')
    expect(getOnDeviceModel()).toBeNull()
    expect(expo.requireOptionalNativeModule).toHaveBeenCalledWith('OpenSlateFoundationModels')
  })

  it('is null, not a crash, when looking the module up throws', async () => {
    expo.requireOptionalNativeModule.mockImplementation(() => {
      throw new Error('no native runtime')
    })
    const { getOnDeviceModel } = await import('./index')
    expect(getOnDeviceModel()).toBeNull()
  })

  it('returns the native module when present, looked up once', async () => {
    const mod = { statusAsync: vi.fn() }
    expo.requireOptionalNativeModule.mockReturnValue(mod)
    const { getOnDeviceModel } = await import('./index')
    expect(getOnDeviceModel()).toBe(mod)
    expect(getOnDeviceModel()).toBe(mod)
    expect(expo.requireOptionalNativeModule).toHaveBeenCalledTimes(1)
  })
})
