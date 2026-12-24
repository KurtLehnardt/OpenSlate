// @vitest-environment jsdom
/**
 * The photo options of the screensaver settings: Photo motion and Transition
 * chip groups, the video sound switch, labels, the patch each control saves
 * (the screen's admin-checked change), and what Reduce Motion does, in words.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { SCREENSAVER_DEFAULTS, type ScreensaverSettings } from '../../lib/screensaver/settings'
import { byTestId, mount } from '../testing/mount'
import { SELECTED_PHOTOS_REF, type LibraryAlbumRef } from '../../lib/photos-library/albums'
import { DENIED, LIMITED, UNDETERMINED, fakeLibrary, type FakeLibrary } from '../../lib/photos-library/testing/fake-port'

const state = vi.hoisted(() => ({ reduceMotion: false }))

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
}))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => state.reduceMotion }))
vi.mock('../../hooks/queries/usePhotosQuery', () => ({ useAlbumsQuery: () => ({ albums: [] }) }))

const { PhotoSourceSettings, REDUCE_MOTION_HINT, REDUCE_MOTION_ON_NOTE, LIBRARY_HINT, IMPORTED_HINT, LIMITED_ACCESS_HINT, NO_ACCESS_HINT } = await import('./PhotoSourceSettings')
const { Platform } = await import('react-native')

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

describe('PhotoSourceSettings: albums from Photos (docs/specs/photos-library-albums.md)', () => {
  const ref = (id: string, title: string, type: LibraryAlbumRef['type'] = 'album'): LibraryAlbumRef => ({ kind: 'library', id, title, type })
  const withAdd = (patch: Partial<ScreensaverSettings> = {}, disabled = false, lib: FakeLibrary = fakeLibrary()) => {
    const change = vi.fn()
    const onAddAlbums = vi.fn()
    const m = mount(createElement(PhotoSourceSettings, { settings: { ...SCREENSAVER_DEFAULTS, ...patch }, change, disabled, onAddAlbums, port: lib.port }))
    return { m, change, onAddAlbums, lib }
  }
  const settle = async () => {
    for (let i = 0; i < 4; i++) await act(async () => {})
  }

  it('with no library albums chosen, the Photos access state is not even read', async () => {
    const { m, lib } = withAdd()
    await settle()
    expect(lib.calls).toEqual([])
    m.unmount()
  })

  it('full access: no access note', async () => {
    const { m, lib } = withAdd({ libraryAlbums: [ref('a', 'Summer')] })
    await settle()
    expect(lib.count('getPermissions')).toBe(1)
    expect(lib.count('requestPermissions')).toBe(0)
    expect(byTestId(m.host, 'library-access-hint')).toBeNull()
    m.unmount()
  })

  it('Selected Photos access: says the chosen albums are skipped, except when only Selected photos is chosen', async () => {
    const limited = withAdd({ libraryAlbums: [ref('a', 'Summer'), SELECTED_PHOTOS_REF] }, false, fakeLibrary({ permission: LIMITED }))
    await settle()
    expect(byTestId(limited.m.host, 'library-access-hint')?.textContent).toBe(LIMITED_ACCESS_HINT)
    limited.m.unmount()
    const onlySelected = withAdd({ libraryAlbums: [SELECTED_PHOTOS_REF] }, false, fakeLibrary({ permission: LIMITED }))
    await settle()
    expect(byTestId(onlySelected.m.host, 'library-access-hint')).toBeNull()
    onlySelected.m.unmount()
  })

  it('no access: says the albums are skipped and where to turn it on, never asking', async () => {
    for (const permission of [DENIED, UNDETERMINED]) {
      const { m, lib } = withAdd({ libraryAlbums: [ref('a', 'Summer')] }, false, fakeLibrary({ permission }))
      await settle()
      expect(byTestId(m.host, 'library-access-hint')?.textContent).toBe(NO_ACCESS_HINT)
      expect(lib.count('requestPermissions')).toBe(0)
      m.unmount()
    }
  })

  it('comes first, says it reads in place on this device, and keeps the imported albums below as the second source', () => {
    const { m } = withAdd()
    const t = m.host.textContent ?? ''
    expect(t).toContain('Albums from Photos')
    expect(t).toContain(LIBRARY_HINT)
    expect(t).toContain('No albums from Photos yet.')
    expect(t.indexOf('Albums from Photos')).toBeLessThan(t.indexOf('Imported albums'))
    expect(t).toContain(IMPORTED_HINT)
    // The imported album choices are still there.
    expect(byLabel(m.host, 'Albums marked for the screensaver')).not.toBeNull()
    m.unmount()
  })

  it('Add albums opens the picker', () => {
    const { m, onAddAlbums } = withAdd()
    m.act(() => byLabel(m.host, 'Add albums from Photos')!.click())
    expect(onAddAlbums).toHaveBeenCalledTimes(1)
    m.unmount()
  })

  it('lists the chosen albums with their kind, and Remove saves the list without that album', () => {
    const list = [ref('a', 'Summer'), ref('b', 'Favorites', 'smart')]
    const { m, change } = withAdd({ libraryAlbums: list })
    const t = m.host.textContent ?? ''
    expect(t).toContain('Summer')
    expect(t).toContain('Smart album')
    expect(t).not.toContain('No albums from Photos yet.')
    m.act(() => byLabel(m.host, 'Remove Summer')!.click())
    expect(change).toHaveBeenLastCalledWith({ libraryAlbums: [ref('b', 'Favorites', 'smart')] })
    m.unmount()
  })

  it('library albums alone count as something to show (no clock-only warning)', () => {
    const none = withAdd()
    expect(none.m.host.textContent).toContain('the screensaver shows the clock alone')
    none.m.unmount()
    const some = withAdd({ libraryAlbums: [ref('a', 'Summer')] })
    expect(some.m.host.textContent).not.toContain('the screensaver shows the clock alone')
    some.m.unmount()
  })

  it('disabled while saving: neither Add albums nor Remove reach anything', () => {
    const { m, change, onAddAlbums } = withAdd({ libraryAlbums: [ref('a', 'Summer')] }, true)
    m.act(() => byLabel(m.host, 'Add albums from Photos')!.click())
    m.act(() => byLabel(m.host, 'Remove Summer')!.click())
    expect(onAddAlbums).not.toHaveBeenCalled()
    expect(change).not.toHaveBeenCalled()
    m.unmount()
  })

  it('is not offered on Android (no media permission there): the imported albums show as before', () => {
    const os = Platform.OS
    ;(Platform as { OS: string }).OS = 'android'
    try {
      const { m } = withAdd({ libraryAlbums: [ref('a', 'Summer')] })
      const t = m.host.textContent ?? ''
      expect(byTestId(m.host, 'library-section')).toBeNull()
      expect(t).not.toContain('Albums from Photos')
      expect(t).toContain('Photos from')
      m.unmount()
    } finally {
      ;(Platform as { OS: string }).OS = os
    }
  })
})
