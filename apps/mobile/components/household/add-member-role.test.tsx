// @vitest-environment jsdom
/**
 * The role a new member starts with (issue #366), rendered: Child, as in
 * onboarding, because a shared display's redeem picker offers children. An
 * edit opens with the member's own role.
 */
import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({ created: [] as Record<string, unknown>[] }))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    ActivityIndicator: () => null,
    Alert: { alert: () => undefined },
    AccessibilityInfo: { announceForAccessibility: () => undefined },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => false }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
  readableOnLoose: (c: string) => c,
  MIN_TAP_TARGET: 44,
}))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({
    household: { id: 'h1' },
    members: [{ id: 'mom', name: 'Mom', color: '#111111', role: 'admin' }],
    currentMember: { id: 'mom', name: 'Mom', role: 'admin' },
    currentMemberStored: true,
  }),
}))
vi.mock('../../lib/db/client', () => ({
  getRepos: async () => ({
    members: {
      create: async (input: Record<string, unknown>) => {
        state.created.push(input)
        return { id: 'new', ...input }
      },
    },
  }),
}))

const { AddMemberModal } = await import('./AddMemberModal')

const checkedRoles = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('[aria-checked="true"], [aria-selected="true"]'))
    .map((e) => e.getAttribute('aria-label') ?? '')
    .filter((label) => /^(Member|Admin|Child)\b/.test(label))
    .map((label) => label.match(/^\w+/)![0])

beforeEach(() => {
  state.created = []
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('AddMemberModal: the default role', () => {
  it('a new member starts as a child, and is stored as one', async () => {
    const m = mount(createElement(AddMemberModal, { visible: true, onClose: () => undefined }))
    expect(checkedRoles(m.host)).toEqual(['Child'])
    const input = m.host.querySelector<HTMLInputElement>('input[aria-label="Member name"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Bo')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => m.host.querySelector<HTMLElement>('[aria-label="Add member"]')!.click())
    expect(state.created).toEqual([expect.objectContaining({ household_id: 'h1', name: 'Bo', role: 'child' })])
    m.unmount()
  })

  it("editing keeps the member's own role", () => {
    const gran = { id: 'gran', name: 'Gran', color: '#222222', role: 'member' }
    const m = mount(createElement(AddMemberModal, { visible: true, onClose: () => undefined, member: gran as never }))
    expect(checkedRoles(m.host)).toEqual(['Member'])
    m.unmount()
  })
})
