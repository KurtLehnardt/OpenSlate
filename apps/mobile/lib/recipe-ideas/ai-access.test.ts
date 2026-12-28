import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))

const { requireAiAccess, showsAiButtons } = await import('./ai-access')
const { createUnlockWindow } = await import('../pin-guard')

const admin = { role: 'admin' as const }
const child = { role: 'child' as const }

function setup(pinSet: boolean, answer = true) {
  const window = createUnlockWindow({ mono: () => 0, wall: () => 0 })
  const ask = vi.fn(async () => answer)
  return { window, ask, deps: { window, ask, isPinSet: async () => pinSet } }
}
const shared = async () => 'shared' as const
const personal = async () => 'personal' as const
const unreadable = async () => Promise.reject(new Error('locked'))

describe('requireAiAccess', () => {
  it.each([['a shared display', shared], ['a device whose mode cannot be read', unreadable]])('%s: the PIN for each request, also while the window is open', async (_, mode) => {
    const { ask, window, deps } = setup(true)
    window.grant()
    for (let i = 1; i <= 3; i++) {
      expect(await requireAiAccess(admin, mode, deps)).toBe(true)
      expect(ask).toHaveBeenCalledTimes(i)
    }
  })

  it('a shared display: one request does not open the admin areas', async () => {
    const { window, deps } = setup(true)
    await requireAiAccess(admin, shared, deps)
    expect(window.isOpen()).toBe(false)
  })

  it('a personal device: the PIN once, then the usual window', async () => {
    const { ask, deps } = setup(true)
    expect(await requireAiAccess(admin, personal, deps)).toBe(true)
    expect(await requireAiAccess(admin, personal, deps)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('no PIN entered: no request', async () => {
    const { deps } = setup(true, false)
    expect(await requireAiAccess(admin, shared, deps)).toBe(false)
    expect(await requireAiAccess(admin, personal, deps)).toBe(false)
  })

  it.each([['shared', shared], ['personal', personal]])('without a PIN on a %s device: only an admin profile', async (_, mode) => {
    const { ask, deps } = setup(false)
    expect(await requireAiAccess(admin, mode, deps)).toBe(true)
    expect(await requireAiAccess(child, mode, deps)).toBe(false)
    expect(await requireAiAccess(null, mode, deps)).toBe(false)
    expect(ask).not.toHaveBeenCalled()
  })
})

it('a child sees no AI buttons on a personal device, and everybody does on a shared display', () => {
  expect([showsAiButtons(child, 'personal'), showsAiButtons(null, 'personal'), showsAiButtons(admin, 'personal')]).toEqual([false, false, true])
  expect([showsAiButtons(child, 'shared'), showsAiButtons(null, 'shared'), showsAiButtons(admin, 'shared')]).toEqual([true, true, true])
})
