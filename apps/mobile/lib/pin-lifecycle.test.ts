import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))

const { createUnlockWindow, ADMIN_UNLOCK_BACKGROUND_MS } = await import('./pin-guard')
const { onPinAppStateChange } = await import('./pin-lifecycle')

describe('onPinAppStateChange', () => {
  const setup = () => {
    const clock = { t: 0 }
    const window = createUnlockWindow({ mono: () => clock.t, wall: () => clock.t })
    const checkpointLockout = vi.fn(async () => undefined)
    return { clock, window, checkpointLockout, deps: { window, checkpointLockout } }
  }

  it('background then active after 2+ minutes closes the unlock window and saves the lockout', () => {
    const { clock, window, checkpointLockout, deps } = setup()
    window.grant()
    onPinAppStateChange('background', deps)
    expect(checkpointLockout).toHaveBeenCalledTimes(1)
    clock.t += ADMIN_UNLOCK_BACKGROUND_MS
    onPinAppStateChange('active', deps)
    expect(window.isOpen()).toBe(false)
  })

  it('a short trip to the background keeps it open', () => {
    const { clock, window, deps } = setup()
    window.grant()
    onPinAppStateChange('background', deps)
    clock.t += 10_000
    onPinAppStateChange('active', deps)
    expect(window.isOpen()).toBe(true)
  })

  it("'inactive' (Control Centre, app switcher) changes nothing", () => {
    const { clock, window, checkpointLockout, deps } = setup()
    window.grant()
    onPinAppStateChange('inactive', deps)
    clock.t += ADMIN_UNLOCK_BACKGROUND_MS
    onPinAppStateChange('active', deps)
    expect(window.isOpen()).toBe(true)
    expect(checkpointLockout).not.toHaveBeenCalled()
  })

  it('a failing lockout checkpoint never throws', () => {
    const { deps } = setup()
    deps.checkpointLockout.mockRejectedValueOnce(new Error('keychain'))
    expect(() => onPinAppStateChange('background', deps)).not.toThrow()
  })
})
