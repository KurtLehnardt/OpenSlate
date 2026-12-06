import { beforeEach, describe, expect, it, vi } from 'vitest'

const localAuth = vi.hoisted(() => ({
  result: { success: true } as { success: true } | { success: false; error: string },
  throws: false,
  level: 1,
  calls: [] as Record<string, unknown>[],
}))
vi.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  authenticateAsync: async (opts: Record<string, unknown>) => {
    localAuth.calls.push(opts)
    if (localAuth.throws) throw new Error('native module missing')
    return localAuth.result
  },
  getEnrolledLevelAsync: async () => localAuth.level,
  hasHardwareAsync: async () => true,
  isEnrolledAsync: async () => true,
}))
vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))

const { authenticateWithDevice, authenticateWithBiometric, isDeviceAuthAvailable } = await import('./biometric')

beforeEach(() => {
  localAuth.result = { success: true }
  localAuth.throws = false
  localAuth.level = 1
  localAuth.calls = []
})

describe('authenticateWithDevice', () => {
  it('allows the device passcode fallback and passes the prompt', async () => {
    expect(await authenticateWithDevice('Reset your PIN')).toEqual({ ok: true })
    expect(localAuth.calls[0]).toMatchObject({ promptMessage: 'Reset your PIN', disableDeviceFallback: false })
  })

  it.each([
    ['user_cancel', 'cancelled'],
    ['system_cancel', 'cancelled'],
    ['app_cancel', 'cancelled'],
    ['user_fallback', 'cancelled'],
    ['passcode_not_set', 'unavailable'],
    ['not_available', 'unavailable'],
    ['not_enrolled', 'unavailable'],
    ['lockout', 'lockout'],
    ['authentication_failed', 'failed'],
    ['unknown', 'failed'],
  ])('maps %s to %s', async (error, reason) => {
    localAuth.result = { success: false, error }
    expect(await authenticateWithDevice('x')).toEqual({ ok: false, reason })
  })

  it('never throws', async () => {
    localAuth.throws = true
    expect(await authenticateWithDevice('x')).toEqual({ ok: false, reason: 'failed' })
    expect(await authenticateWithBiometric()).toBe(false)
  })
})

describe('isDeviceAuthAvailable', () => {
  it('needs at least a device passcode', async () => {
    expect(await isDeviceAuthAvailable()).toBe(true)
    localAuth.level = 0
    expect(await isDeviceAuthAvailable()).toBe(false)
  })
})
