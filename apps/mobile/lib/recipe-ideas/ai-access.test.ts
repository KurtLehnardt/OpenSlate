import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))

const { NO_PIN_TEXT, requireAiAccess, showsAiButtons } = await import('./ai-access')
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
      expect(await requireAiAccess(admin, mode, deps)).toBe('allowed')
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
    expect(await requireAiAccess(admin, personal, deps)).toBe('allowed')
    expect(await requireAiAccess(admin, personal, deps)).toBe('allowed')
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('no PIN entered: no request', async () => {
    const { deps } = setup(true, false)
    expect(await requireAiAccess(admin, shared, deps)).toBe('denied')
    expect(await requireAiAccess(admin, personal, deps)).toBe('denied')
  })

  it('without a PIN on a personal device: only an admin profile', async () => {
    const { ask, deps } = setup(false)
    expect(await requireAiAccess(admin, personal, deps)).toBe('allowed')
    expect(await requireAiAccess(child, personal, deps)).toBe('denied')
    expect(await requireAiAccess(null, personal, deps)).toBe('denied')
    expect(ask).not.toHaveBeenCalled()
  })

  it.each([['a shared display', shared], ['a device whose mode cannot be read', unreadable]])('without a PIN on %s: nobody, whatever profile is chosen', async (_, mode) => {
    const { ask, window, deps } = setup(false)
    window.grant()
    for (const member of [admin, child, null]) expect(await requireAiAccess(member, mode, deps)).toBe('no_pin')
    expect(ask).not.toHaveBeenCalled()
    expect(NO_PIN_TEXT).toBe('Set a PIN first, so that only a parent can use this.')
  })

  it('a PIN that is removed while the request is on its way does not open a shared display', async () => {
    const { deps } = setup(true)
    const isPinSet = vi.fn(async () => false).mockResolvedValueOnce(true)
    expect(await requireAiAccess(admin, shared, { ...deps, isPinSet })).toBe('denied')
  })
})

it('a child sees no AI buttons on a personal device, and everybody does on a shared display', () => {
  expect([showsAiButtons(child, 'personal'), showsAiButtons(null, 'personal'), showsAiButtons(admin, 'personal')]).toEqual([false, false, true])
  expect([showsAiButtons(child, 'shared'), showsAiButtons(null, 'shared'), showsAiButtons(admin, 'shared')]).toEqual([true, true, true])
})
