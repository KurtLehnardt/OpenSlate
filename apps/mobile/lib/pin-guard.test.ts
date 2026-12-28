import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  deleteItemAsync: async () => undefined,
}))

const {
  ADMIN_UNLOCK_BACKGROUND_MS,
  ADMIN_UNLOCK_WINDOW_MS,
  canManagePin,
  createUnlockWindow,
  decideActionGate,
  decideGateAnswer,
  decideScreenGate,
  keepAllowedOnBlur,
  hasAdminAccessNow,
  isAdminMember,
  pinBanners,
  registerPinPrompter,
  requestPin,
  requireAdminAccess,
  showAdminControls,
} = await import('./pin-guard')

describe('requestPin timeout', () => {
  it('denies and aborts the host after the timeout, even if it never settles (grace cap)', async () => {
    vi.useFakeTimers()
    try {
      let aborted = false
      const un = registerPinPrompter(
        (_t, { signal }) =>
          new Promise<boolean>(() => {
            signal.addEventListener('abort', () => {
              aborted = true
            })
          }),
      )
      let result: boolean | undefined
      void requestPin('t', 1_000, 500).then((r) => (result = r))
      await vi.advanceTimersByTimeAsync(1_000)
      expect(aborted).toBe(true)
      expect(result).toBeUndefined() // still waiting for the modal to close
      await vi.advanceTimersByTimeAsync(500)
      expect(result).toBe(false)
      un()
    } finally {
      vi.useRealTimers()
    }
  })

  it('after a timeout, resolves only once the host has closed its modal', async () => {
    vi.useFakeTimers()
    try {
      const un = registerPinPrompter(
        (_t, { signal }) =>
          new Promise<boolean>((resolve) => {
            // The host resolves after its modal's dismissal (200 ms here).
            signal.addEventListener('abort', () => setTimeout(() => resolve(false), 200))
          }),
      )
      let result: boolean | undefined
      void requestPin('t', 1_000, 3_000).then((r) => (result = r))
      await vi.advanceTimersByTimeAsync(1_100)
      expect(result).toBeUndefined()
      await vi.advanceTimersByTimeAsync(100)
      expect(result).toBe(false)
      un()
    } finally {
      vi.useRealTimers()
    }
  })

  it('user input restarts the idle timeout', async () => {
    vi.useFakeTimers()
    try {
      let control: { activity(): void; signal: AbortSignal } | undefined
      let answer: (ok: boolean) => void = () => undefined
      const un = registerPinPrompter(
        (_t, c) =>
          new Promise<boolean>((resolve) => {
            control = c
            answer = resolve
          }),
      )
      let result: boolean | undefined
      void requestPin('t', 1_000).then((r) => (result = r))
      await vi.advanceTimersByTimeAsync(900)
      control!.activity() // a key press
      await vi.advanceTimersByTimeAsync(900)
      control!.activity()
      await vi.advanceTimersByTimeAsync(900)
      expect(control!.signal.aborted).toBe(false)
      answer(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(result).toBe(true)
      un()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a prompt that answers in time wins and the timer is cleared', async () => {
    vi.useFakeTimers()
    try {
      const un = registerPinPrompter(async () => true)
      expect(await requestPin('t', 1_000)).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      un()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('requestPin', () => {
  it('denies with no host, on a false answer and on a throw', async () => {
    expect(await requestPin()).toBe(false)
    let un = registerPinPrompter(async () => false)
    expect(await requestPin()).toBe(false)
    un()
    un = registerPinPrompter(async () => {
      throw new Error('x')
    })
    expect(await requestPin()).toBe(false)
    un()
  })

  it('an old host unregistering does not remove a newer one', async () => {
    const unOld = registerPinPrompter(async () => false)
    const unNew = registerPinPrompter(async () => true)
    unOld()
    expect(await requestPin('t')).toBe(true)
    unNew()
  })
})

describe('isAdminMember', () => {
  it('is true only for admins', () => {
    expect(isAdminMember({ role: 'admin' })).toBe(true)
    expect(isAdminMember({ role: 'member' })).toBe(false)
    expect(isAdminMember(null)).toBe(false)
    expect(isAdminMember(undefined)).toBe(false)
  })
})

describe('decideActionGate', () => {
  it('one rule: verify when a PIN is set, otherwise open', () => {
    expect(decideActionGate(true)).toBe('verify')
    expect(decideActionGate(false)).toBe('open')
  })
})

describe('canManagePin', () => {
  it('allows anyone during onboarding, then only admins', () => {
    expect(canManagePin(false, null)).toBe(true)
    expect(canManagePin(true, { role: 'admin' })).toBe(true)
    expect(canManagePin(true, { role: 'member' })).toBe(false)
    expect(canManagePin(true, { role: 'child' })).toBe(false)
    expect(canManagePin(true, null)).toBe(false)
  })
})

describe('pinBanners', () => {
  const base = { isAdmin: true, pinSet: true, hasChild: true, resetAtMs: null, noPinDismissed: false }
  it('shows the reset notice to admins only', () => {
    expect(pinBanners({ ...base, resetAtMs: 1 }).resetNotice).toBe(true)
    expect(pinBanners({ ...base, resetAtMs: 1, isAdmin: false }).resetNotice).toBe(false)
    expect(pinBanners(base).resetNotice).toBe(false)
  })
  it('suggests a PIN when none is set and there is a child, until dismissed', () => {
    expect(pinBanners({ ...base, pinSet: false }).noPin).toBe(true)
    expect(pinBanners({ ...base, pinSet: false, isAdmin: false }).noPin).toBe(true)
    expect(pinBanners({ ...base, pinSet: false, hasChild: false }).noPin).toBe(false)
    expect(pinBanners({ ...base, pinSet: false, noPinDismissed: true }).noPin).toBe(false)
    expect(pinBanners(base).noPin).toBe(false)
  })
})

describe('unlock window (in memory, monotonic)', () => {
  const clock = { mono: 0, wall: 1_750_000_000_000 }
  const make = () => {
    clock.mono = 0
    clock.wall = 1_750_000_000_000
    return createUnlockWindow({ mono: () => clock.mono, wall: () => clock.wall })
  }
  const tick = (ms: number) => {
    clock.mono += ms
    clock.wall += ms
  }

  it('defaults: 5 minutes, closed by 2 minutes in the background', () => {
    expect(ADMIN_UNLOCK_WINDOW_MS).toBe(300_000)
    expect(ADMIN_UNLOCK_BACKGROUND_MS).toBe(120_000)
  })

  it('starts closed (a cold start is always locked), opens on grant, expires after the window', () => {
    const w = make()
    expect(w.isOpen()).toBe(false)
    w.grant()
    tick(ADMIN_UNLOCK_WINDOW_MS - 1)
    expect(w.isOpen()).toBe(true)
    tick(1)
    expect(w.isOpen()).toBe(false)
  })

  it('each admin action extends an open window; extend never opens a closed one', () => {
    const w = make()
    w.extend()
    expect(w.isOpen()).toBe(false)
    w.grant()
    tick(4 * 60_000)
    w.extend()
    tick(4 * 60_000)
    expect(w.isOpen()).toBe(true)
    tick(60_000)
    expect(w.isOpen()).toBe(false)
  })

  it('closes after 2 minutes or more in the background, not after less', () => {
    const w = make()
    w.grant()
    w.backgrounded()
    tick(119_999)
    w.foregrounded()
    expect(w.isOpen()).toBe(true)
    w.backgrounded()
    tick(120_000)
    w.foregrounded()
    expect(w.isOpen()).toBe(false)
  })

  it('a wall clock moved back while away does not keep it open (larger measure wins)', () => {
    const w = make()
    w.grant()
    w.backgrounded()
    clock.mono += 150_000
    clock.wall -= 3_600_000
    w.foregrounded()
    expect(w.isOpen()).toBe(false)
  })

  it('a wall clock moved forward never extends it (expiry is monotonic)', () => {
    const w = make()
    w.grant()
    clock.wall += 24 * 3_600_000
    clock.mono += ADMIN_UNLOCK_WINDOW_MS
    expect(w.isOpen()).toBe(false)
  })

  it('close() locks at once', () => {
    const w = make()
    w.grant()
    w.close()
    expect(w.isOpen()).toBe(false)
  })
})

describe('requireAdminAccess', () => {
  const setup = (pinSet: boolean | 'throws', answer: boolean | 'throws' = true) => {
    const window = createUnlockWindow({ mono: () => now.mono, wall: () => now.mono })
    const ask = vi.fn(async () => {
      if (answer === 'throws') throw new Error('modal')
      return answer
    })
    const isPinSet = async () => {
      if (pinSet === 'throws') throw new Error('keychain')
      return pinSet
    }
    return { window, ask, deps: { window, ask, isPinSet } }
  }
  const now = { mono: 0 }

  it('no PIN set: open without asking, whichever profile', async () => {
    const { ask, deps } = setup(false)
    expect(await requireAdminAccess('Household settings', {}, deps)).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it('no PIN set: destructive actions still need an admin profile', async () => {
    const { ask, deps } = setup(false)
    expect(await requireAdminAccess('Erase', { destructive: { member: { role: 'admin' } } }, deps)).toBe(true)
    expect(await requireAdminAccess('Erase', { destructive: { member: { role: 'child' } } }, deps)).toBe(false)
    expect(await requireAdminAccess('Erase', { destructive: { member: null } }, deps)).toBe(false)
    expect(ask).not.toHaveBeenCalled()
  })

  it('PIN set: asks once, then the window lets further actions through without asking', async () => {
    const { ask, window, deps } = setup(true)
    expect(await requireAdminAccess('Household settings', {}, deps)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
    expect(window.isOpen()).toBe(true)
    now.mono += 60_000
    expect(await requireAdminAccess('Add member', {}, deps)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('PIN set: whichever profile is selected, a destructive action needs only the PIN', async () => {
    const { ask, deps } = setup(true)
    expect(await requireAdminAccess('Erase', { destructive: { member: { role: 'child' } } }, deps)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('PIN set: asks again after the window expires', async () => {
    const { ask, deps } = setup(true)
    await requireAdminAccess('a', {}, deps)
    now.mono += ADMIN_UNLOCK_WINDOW_MS
    await requireAdminAccess('b', {}, deps)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('everyTime: asks again for each request, although the window is open', async () => {
    const { ask, window, deps } = setup(true)
    await requireAdminAccess('Household settings', {}, deps)
    expect(window.isOpen()).toBe(true)
    expect(await requireAdminAccess('AI', { everyTime: true }, deps)).toBe(true)
    expect(await requireAdminAccess('AI', { everyTime: true }, deps)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it('everyTime: a correct PIN opens no window and extends none', async () => {
    const { ask, window, deps } = setup(true)
    expect(await requireAdminAccess('AI', { everyTime: true }, deps)).toBe(true)
    expect(window.isOpen()).toBe(false)
    await requireAdminAccess('Household settings', {}, deps)
    now.mono += ADMIN_UNLOCK_WINDOW_MS - 1
    await requireAdminAccess('AI', { everyTime: true }, deps)
    now.mono += 1
    expect(window.isOpen()).toBe(false)
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it('everyTime: without a PIN there is nothing to ask, and the admin rule stays', async () => {
    const { ask, deps } = setup(false)
    expect(await requireAdminAccess('AI', { everyTime: true, destructive: { member: { role: 'child' } } }, deps)).toBe(false)
    expect(await requireAdminAccess('AI', { everyTime: true, destructive: { member: { role: 'admin' } } }, deps)).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it('deny or cancel: false, and the window stays closed', async () => {
    const { window, deps } = setup(true, false)
    expect(await requireAdminAccess('a', {}, deps)).toBe(false)
    expect(window.isOpen()).toBe(false)
  })

  it('never throws: a failing prompt or Keychain denies', async () => {
    await expect(requireAdminAccess('a', {}, setup(true, 'throws').deps)).resolves.toBe(false)
    await expect(requireAdminAccess('a', {}, setup('throws').deps)).resolves.toBe(false)
  })

  it('defaults to the registered prompt host; no host denies', async () => {
    const window = createUnlockWindow({ mono: () => 0, wall: () => 0 })
    const isPinSet = async () => true
    expect(await requireAdminAccess('a', {}, { window, isPinSet })).toBe(false)
    const un = registerPinPrompter(async () => true)
    expect(await requireAdminAccess('a', {}, { window, isPinSet })).toBe(true)
    un()
  })
})

describe('hasAdminAccessNow (inside a form sheet: never prompts)', () => {
  it('true with no PIN; with a PIN only while the window is open (and extends it)', async () => {
    let mono = 0
    const window = createUnlockWindow({ mono: () => mono, wall: () => mono })
    expect(await hasAdminAccessNow({ window, isPinSet: async () => false })).toBe(true)
    expect(await hasAdminAccessNow({ window, isPinSet: async () => true })).toBe(false)
    window.grant()
    mono += ADMIN_UNLOCK_WINDOW_MS - 1
    expect(await hasAdminAccessNow({ window, isPinSet: async () => true })).toBe(true)
    mono += ADMIN_UNLOCK_WINDOW_MS - 1 // extended by the previous call
    expect(window.isOpen()).toBe(true)
    expect(
      await hasAdminAccessNow({
        window,
        isPinSet: async () => {
          throw new Error('x')
        },
      }),
    ).toBe(false)
  })
})

describe('hasAdminAccessNow with the destructive option', () => {
  it('with no PIN set it needs an admin profile; with a PIN the window decides, as before', async () => {
    const window = createUnlockWindow()
    const noPin = { window, isPinSet: async () => false }
    expect(await hasAdminAccessNow(noPin, { destructive: { member: { role: 'admin' } } })).toBe(true)
    expect(await hasAdminAccessNow(noPin, { destructive: { member: { role: 'child' } } })).toBe(false)
    expect(await hasAdminAccessNow(noPin, { destructive: { member: null } })).toBe(false)
    const pin = { window, isPinSet: async () => true }
    expect(await hasAdminAccessNow(pin, { destructive: { member: { role: 'admin' } } })).toBe(false)
    window.grant()
    expect(await hasAdminAccessNow(pin, { destructive: { member: { role: 'child' } } })).toBe(true)
  })
})

describe('decideScreenGate / showAdminControls', () => {
  it('admin screens prompt only with a PIN set and the window closed', () => {
    expect(decideScreenGate(false, false)).toBe('allow')
    expect(decideScreenGate(true, true)).toBe('allow')
    expect(decideScreenGate(true, false)).toBe('prompt')
  })

  it('admin controls show for admins, and for every profile once a PIN is set', () => {
    expect(showAdminControls({ role: 'admin' }, false)).toBe(true)
    expect(showAdminControls({ role: 'child' }, false)).toBe(false)
    expect(showAdminControls({ role: 'child' }, true)).toBe(true)
    expect(showAdminControls(null, true)).toBe(true)
  })
})

describe('useAdminGate decisions', () => {
  it('applies a PIN answer only to the current run; a stale run ignores it', () => {
    expect(decideGateAnswer(true, false)).toBe('allow')
    expect(decideGateAnswer(false, false)).toBe('deny')
    expect(decideGateAnswer(true, true)).toBe('ignore')
    expect(decideGateAnswer(false, true)).toBe('ignore')
  })

  it('hides admin content on blur unless the unlock window is open', () => {
    expect(keepAllowedOnBlur(true)).toBe(true)
    expect(keepAllowedOnBlur(false)).toBe(false)
  })
})
