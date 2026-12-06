import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  deleteItemAsync: async () => undefined,
}))

const {
  ADMIN_AUTO_LOCK_MS,
  canManagePin,
  createMemberSwitchGuard,
  decideActionGate,
  isAdminMember,
  memberSwitchNeedsPin,
  pinBanners,
  registerPinPrompter,
  requestPin,
  shouldAutoLock,
  shouldCloseAdminForm,
} = await import('./pin-guard')

type Role = 'admin' | 'member' | 'child'
const m = (role: Role, name = role) => ({ id: name, name, role }) as never

describe('memberSwitchNeedsPin', () => {
  it('never needs the PIN when none is set', () => {
    expect(memberSwitchNeedsPin({ role: 'admin' }, { role: 'child' }, false)).toBe(false)
    expect(memberSwitchNeedsPin({ role: 'admin' }, null, false)).toBe(false)
  })

  it.each<[Role, Role | null, boolean]>([
    ['admin', 'child', true],
    ['admin', 'member', true],
    ['admin', null, true],
    ['member', 'child', true], // a child switching up
    ['child', 'member', false],
    ['child', 'child', false],
    ['member', 'member', false],
    ['child', null, false],
    ['member', null, false],
    ['admin', 'admin', false], // already an admin
    ['child', 'admin', false],
  ])('to %s from %s -> %s', (to, from, expected) => {
    expect(memberSwitchNeedsPin({ role: to }, from ? { role: from } : null, true)).toBe(expected)
  })
})

describe('createMemberSwitchGuard', () => {
  it('allows without asking when no PIN is needed', async () => {
    const ask = vi.fn(async () => false)
    const guard = createMemberSwitchGuard({ isPinSet: async () => false, ask })
    expect(await guard(m('admin'), m('child'))).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks for the PIN and follows the answer', async () => {
    const guard = (answer: boolean) => createMemberSwitchGuard({ isPinSet: async () => true, ask: async () => answer })
    expect(await guard(true)(m('admin'), m('child'))).toBe(true)
    expect(await guard(false)(m('admin'), m('child'))).toBe(false)
  })

  it('denies, never throws, when anything fails', async () => {
    const throwingCheck = createMemberSwitchGuard({
      isPinSet: async () => {
        throw new Error('keychain')
      },
      ask: async () => true,
    })
    await expect(throwingCheck(m('admin'), m('child'))).resolves.toBe(false)
    const throwingAsk = createMemberSwitchGuard({
      isPinSet: async () => true,
      ask: async () => {
        throw new Error('modal')
      },
    })
    await expect(throwingAsk(m('admin'), m('child'))).resolves.toBe(false)
  })

  it('defaults to the registered prompt host', async () => {
    const guard = createMemberSwitchGuard({ isPinSet: async () => true })
    expect(await guard(m('admin'), m('child'))).toBe(false) // no host: deny
    const unregister = registerPinPrompter(async () => true)
    expect(await guard(m('admin'), m('child'))).toBe(true)
    unregister()
    expect(await guard(m('admin'), m('child'))).toBe(false)
  })
})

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

  it('matches the member-switch rule: no PIN gates nothing', () => {
    expect(memberSwitchNeedsPin({ role: 'admin' }, { role: 'child' }, false)).toBe(false)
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

describe('shouldAutoLock', () => {
  it('drops an admin after the threshold only when a PIN is set', () => {
    expect(ADMIN_AUTO_LOCK_MS).toBe(120_000)
    expect(shouldAutoLock({ pinSet: true, isAdmin: true, awayMs: 120_000 })).toBe(true)
    expect(shouldAutoLock({ pinSet: true, isAdmin: true, awayMs: 119_999 })).toBe(false)
    expect(shouldAutoLock({ pinSet: false, isAdmin: true, awayMs: 1e9 })).toBe(false)
    expect(shouldAutoLock({ pinSet: true, isAdmin: false, awayMs: 1e9 })).toBe(false)
    expect(shouldAutoLock({ pinSet: true, isAdmin: true, awayMs: 10_000, thresholdMs: 5_000 })).toBe(true)
  })
})

describe('shouldCloseAdminForm', () => {
  it('closes an open admin form once the profile is no longer an admin', () => {
    expect(shouldCloseAdminForm({ visible: true, saving: false, member: { role: 'child' } })).toBe(true)
    expect(shouldCloseAdminForm({ visible: true, saving: false, member: null })).toBe(true)
    expect(shouldCloseAdminForm({ visible: true, saving: false, member: { role: 'admin' } })).toBe(false)
    expect(shouldCloseAdminForm({ visible: false, saving: false, member: { role: 'child' } })).toBe(false)
    expect(shouldCloseAdminForm({ visible: true, saving: true, member: { role: 'child' } })).toBe(false)
  })
})
