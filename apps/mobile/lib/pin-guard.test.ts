import { describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  deleteItemAsync: async () => undefined,
}))

const { createMemberSwitchGuard, decideActionGate, isAdminMember, memberSwitchNeedsPin, registerPinPrompter, requestPin } =
  await import('./pin-guard')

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
  it('verifies when a PIN is set, routes onboarded devices without one to setup, else opens', () => {
    expect(decideActionGate(true, true)).toBe('verify')
    expect(decideActionGate(true, false)).toBe('verify')
    expect(decideActionGate(false, true)).toBe('setup')
    expect(decideActionGate(false, false)).toBe('open')
  })
})
