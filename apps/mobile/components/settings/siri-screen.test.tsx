// @vitest-environment jsdom
/** Settings > Siri (issue #560): the phrases, the way to Shortcuts, HomePod, and every command that waits for a person. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import type { HeldCommand } from '../../lib/commands/held'
import { SIRI_PHRASES } from '../../lib/settings/siri'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  os: 'ios',
  version: '17.5',
  opened: [] as string[],
  openFails: false,
  alerts: [] as string[],
  held: [] as readonly HeldCommand[],
  listeners: new Set<() => void>(),
  added: [] as string[],
  steps: [] as unknown[],
  discarded: [] as string[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    Platform: {
      get OS() {
        return state.os
      },
      get Version() {
        return state.version
      },
    },
    Alert: { alert: (title: string) => state.alerts.push(title) },
    Linking: {
      openURL: async (url: string) => {
        state.opened.push(url)
        if (state.openFails) throw new Error('no app')
      },
    },
  }
})
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
}))
vi.mock('../ui/Text', async () => ({ Text: (await import('../testing/rn-dom-mock')).reactNativeMock.Text }))
vi.mock('../layout/ScreenContainer', () => ({ useContentStyle: () => ({}) }))
vi.mock('../commands/commandRuntime', () => {
  const drop = (id: string) => {
    state.held = state.held.filter((c) => c.id !== id)
    for (const fn of [...state.listeners]) fn()
  }
  return {
    heldCommands: {
      get: () => state.held,
      subscribe: (fn: () => void) => {
        state.listeners.add(fn)
        return () => void state.listeners.delete(fn)
      },
      add: async (id: string, step?: unknown) => {
        state.added.push(id)
        if (id === 'event') {
          state.steps.push(step)
          if (!step) return { done: false, sentence: 'Dentist, Monday, at 3 PM. That has already passed. Shall I add it?', next: { confirmed: 'token' } }
        }
        if (id === 'refused') return { done: false, sentence: 'That is not allowed here.' }
        drop(id)
        return { done: true, sentence: 'Added eggs to Groceries.' }
      },
      discard: (id: string) => {
        state.discarded.push(id)
        drop(id)
      },
    },
  }
})

const { default: SiriSettingsScreen } = await import('../../app/settings/siri')

const held = (id: string, question: string, canAdd = true): HeldCommand => ({ id, question, when: 'You said this 9 days ago.', canAdd })
const buttons = (host: HTMLElement, label: string) => Array.from(host.querySelectorAll<HTMLElement>(`[role="button"][aria-label="${label}"]`))

beforeEach(() => {
  Object.assign(state, { os: 'ios', version: '17.5', opened: [], openFails: false, alerts: [], held: [], added: [], steps: [], discarded: [] })
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('Settings > Siri', () => {
  it('lists every phrase, what a HomePod needs, and that nothing needs a decision', () => {
    const { host } = mount(createElement(SiriSettingsScreen))
    for (const group of SIRI_PHRASES) {
      expect(host.textContent).toContain(group.title)
      for (const phrase of group.phrases) expect(host.textContent).toContain(`“${phrase}”`)
    }
    expect(host.textContent).toContain('Recognize My Voice and Personal Requests')
    expect(host.textContent).toContain('Waiting from Siri')
    expect(host.textContent).toContain('Nothing needs your decision.')
    const headers = Array.from(host.querySelectorAll('[role="header"]')).map((h) => h.textContent)
    expect(headers).toEqual(['Say to Siri', 'HomePod', 'Waiting from Siri'])
    expect(host.textContent).not.toMatch(/priva|stored|on this device|server/i)
  })

  it('opens the Shortcuts app, and says so when that fails', async () => {
    const { host, act } = mount(createElement(SiriSettingsScreen))
    act(() => buttons(host, 'Open Shortcuts')[0].click())
    expect(state.opened).toEqual(['shortcuts://'])
    expect(state.alerts).toEqual([])
    state.openFails = true
    await act(async () => buttons(host, 'Open Shortcuts')[0].click())
    expect(state.alerts).toEqual(['Could not open Shortcuts'])
  })

  it('shows every command that waits, and adds, keeps with the reason, or discards it', async () => {
    state.held = [held('eggs', 'Add eggs?'), held('refused', 'Add tea?'), held('broken', 'Something you said could not be read.', false)]
    const { host, act } = mount(createElement(SiriSettingsScreen))
    for (const c of state.held) expect(host.textContent).toContain(c.question)
    expect(host.textContent).not.toContain('Nothing needs your decision.')
    expect(host.textContent).not.toContain('more after this')
    expect(buttons(host, 'Add')).toHaveLength(2)

    await act(async () => buttons(host, 'Add')[1].click())
    expect(state.added).toEqual(['refused'])
    expect(host.textContent).toContain('That is not allowed here.')

    await act(async () => buttons(host, 'Add')[0].click())
    expect(state.added).toEqual(['refused', 'eggs'])
    expect(host.textContent).not.toContain('Add eggs?')

    act(() => buttons(host, 'Discard')[0].click())
    act(() => buttons(host, 'OK')[0].click())
    expect(state.discarded).toEqual(['refused', 'broken'])
    expect(host.textContent).toContain('Nothing needs your decision.')
  })

  it('an event is never cut off, and the second Add is the yes to the sentence that was shown', async () => {
    const event = { title: 'Dentist', start: '2026-12-28T15:00:00', end: '2026-12-28T16:00:00', allDay: false }
    state.held = [{ ...held('event', 'Add Dentist, Monday, December 28, at 3 PM?'), event }, held('eggs', 'Add eggs?')]
    const { host, act } = mount(createElement(SiriSettingsScreen))
    const lines = (text: string) => Array.from(host.querySelectorAll('*')).filter((e) => e.textContent === text).at(-1)!.getAttribute('data-lines')
    expect(lines('Add Dentist, Monday, December 28, at 3 PM?')).toBeNull()
    expect(lines('Add eggs?')).toBe('3')

    await act(async () => buttons(host, 'Add')[0].click())
    expect(host.textContent).toContain('That has already passed. Shall I add it?')
    // Another card does not take its answer.
    await act(async () => buttons(host, 'Add')[1].click())
    await act(async () => buttons(host, 'Add')[0].click())
    expect(state.steps).toEqual([undefined, { confirmed: 'token' }])
    expect(host.textContent).toContain('Nothing needs your decision.')
  })

  it.each([
    ['ios', '16.7'],
    ['android', '35'],
  ])('offers nothing on %s %s, where a link can still open it', (os, version) => {
    Object.assign(state, { os, version })
    const { host } = mount(createElement(SiriSettingsScreen))
    expect(host.textContent).toBe('Siri is not available on this device.')
  })
})
