// @vitest-environment jsdom
/**
 * The photo options of the screensaver settings: Photo motion and Transition
 * chip groups, the video sound switch, labels, the patch each control saves
 * (the screen's admin-checked change), and what Reduce Motion does, in words.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { SCREENSAVER_DEFAULTS, type ScreensaverSettings } from '../../lib/screensaver/settings'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({ reduceMotion: false }))

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
}))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => state.reduceMotion }))
vi.mock('../../hooks/queries/usePhotosQuery', () => ({ useAlbumsQuery: () => ({ albums: [] }) }))

const { PhotoSourceSettings, REDUCE_MOTION_HINT, REDUCE_MOTION_ON_NOTE } = await import('./PhotoSourceSettings')

beforeEach(() => {
  state.reduceMotion = false
})
afterEach(() => {
  document.body.innerHTML = ''
})

function render(patch: Partial<ScreensaverSettings> = {}, disabled = false) {
  const change = vi.fn()
  const m = mount(createElement(PhotoSourceSettings, { settings: { ...SCREENSAVER_DEFAULTS, ...patch }, change, disabled }))
  return { m, change }
}
const byLabel = (host: HTMLElement, label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)

describe('PhotoSourceSettings: motion, transition and video sound', () => {
  it('has a Photo motion group (None, Slow zoom, Ken Burns) and a Transition group (Crossfade, Cut), all labelled', () => {
    const { m } = render()
    for (const group of ['Photo motion', 'Transition']) {
      const g = byLabel(m.host, group)!
      expect(g.getAttribute('role')).toBe('radiogroup')
    }
    for (const l of ['None', 'Slow zoom', 'Ken Burns', 'Crossfade', 'Cut']) expect(byLabel(m.host, l), l).not.toBeNull()
    expect(m.host.querySelector('[data-switch-label="Play videos muted"]')).not.toBeNull()
    for (const el of Array.from(m.host.querySelectorAll('[role="radio"], [role="checkbox"]'))) expect(el.getAttribute('aria-label'), el.outerHTML).toBeTruthy()
    m.unmount()
  })

  it('shows today\'s choices selected by default', () => {
    const { m } = render()
    expect(byLabel(m.host, 'None')!.getAttribute('aria-selected')).toBe('true')
    expect(byLabel(m.host, 'Slow zoom')!.getAttribute('aria-selected')).toBe('false')
    expect(byLabel(m.host, 'Crossfade')!.getAttribute('aria-selected')).toBe('true')
    expect(byLabel(m.host, 'Cut')!.getAttribute('aria-selected')).toBe('false')
    m.unmount()
  })

  it('each chip saves its own patch through change (the admin-checked one)', () => {
    const { m, change } = render()
    m.act(() => byLabel(m.host, 'Slow zoom')!.click())
    expect(change).toHaveBeenLastCalledWith({ photoMotion: 'slow-zoom' })
    m.act(() => byLabel(m.host, 'Ken Burns')!.click())
    expect(change).toHaveBeenLastCalledWith({ photoMotion: 'ken-burns' })
    m.act(() => byLabel(m.host, 'Cut')!.click())
    expect(change).toHaveBeenLastCalledWith({ photoTransition: 'cut' })
    m.unmount()
  })

  it('the chosen values are the selected ones', () => {
    const { m } = render({ photoMotion: 'ken-burns', photoTransition: 'cut' })
    expect(byLabel(m.host, 'Ken Burns')!.getAttribute('aria-selected')).toBe('true')
    expect(byLabel(m.host, 'None')!.getAttribute('aria-selected')).toBe('false')
    expect(byLabel(m.host, 'Cut')!.getAttribute('aria-selected')).toBe('true')
    m.unmount()
  })

  it('disabled while saving: no tap reaches change', () => {
    const { m, change } = render({}, true)
    m.act(() => byLabel(m.host, 'Ken Burns')!.click())
    expect(change).not.toHaveBeenCalled()
    m.unmount()
  })

  it('Play videos muted is on by default and saves its flip', () => {
    const { m, change } = render()
    const sw = m.host.querySelector<HTMLElement>('[data-switch-label="Play videos muted"]')!
    expect(sw.getAttribute('data-native-switch')).toBe('true')
    m.act(() => sw.click())
    expect(change).toHaveBeenLastCalledWith({ videosMuted: false })
    m.unmount()
    const off = render({ videosMuted: false })
    expect(off.m.host.querySelector('[data-switch-label="Play videos muted"]')!.getAttribute('data-native-switch')).toBe('false')
    off.m.unmount()
  })

  it('says what Reduce Motion does, always, and that it is on when it is', () => {
    const off = render()
    expect(off.m.host.textContent).toContain(REDUCE_MOTION_HINT)
    expect(off.m.host.textContent).not.toContain(REDUCE_MOTION_ON_NOTE)
    off.m.unmount()
    state.reduceMotion = true
    const on = render()
    expect(on.m.host.textContent).toContain(REDUCE_MOTION_ON_NOTE)
    on.m.unmount()
  })
})
