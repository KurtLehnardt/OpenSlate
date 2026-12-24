// @vitest-environment jsdom
/**
 * The Photos library album picker (docs/specs/photos-library-albums.md), against
 * a fake library: it asks for access only as it opens and only when never asked,
 * then shows each state (full, Selected Photos, denied) with its way forward, the
 * albums with cover and count, multi-select, and what Save hands back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { byTestId, mount } from '../testing/mount'
import { images, resetImages } from '../testing/expo-image-mock'
import { DENIED, FULL, LIMITED, UNDETERMINED, fakeLibrary, photo, video, type FakeLibrary } from '../../lib/photos-library/testing/fake-port'
import { MAX_LIBRARY_ALBUMS, SELECTED_PHOTOS_REF, type LibraryAlbumRef } from '../../lib/photos-library/albums'

const rn = vi.hoisted(() => ({
  openSettings: vi.fn(async () => {}),
  appState: [] as ((s: string) => void)[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    Linking: { openSettings: rn.openSettings },
    AppState: {
      currentState: 'active',
      addEventListener: (_: string, fn: (s: string) => void) => {
        rn.appState.push(fn)
        return { remove: () => void rn.appState.splice(rn.appState.indexOf(fn), 1) }
      },
    },
  }
})
vi.mock('expo-image', async () => await import('../testing/expo-image-mock'))
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))

const { LibraryAlbumPicker, DEVICE_ONLY_NOTE, ALBUM_LIMIT_NOTE } = await import('./LibraryAlbumPicker')

const ref = (id: string, title: string, type: LibraryAlbumRef['type'] = 'album'): LibraryAlbumRef => ({ kind: 'library', id, title, type })

function library(permission = FULL): FakeLibrary {
  return fakeLibrary({
    permission,
    albums: [
      { id: 'a-summer', title: 'Summer', type: 'album', assets: [photo('s1'), video('s2'), photo('s3')] },
      { id: 'a-kids', title: 'Kids', type: 'album', folderName: 'Family', assets: [photo('k1')] },
      { id: 'a-fav', title: 'Favorites', type: 'smartAlbum', assets: [photo('f1'), photo('f2')] },
      { id: 'a-hidden', title: 'Hidden', type: 'smartAlbum', assets: [] },
    ],
    selected: [photo('sel1'), photo('sel2')],
  })
}

async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => {})
}

async function render(lib: FakeLibrary, chosen: LibraryAlbumRef[] = []) {
  const onSave = vi.fn()
  const onCancel = vi.fn()
  const m = mount(createElement(LibraryAlbumPicker, { chosen, onSave, onCancel, port: lib.port }))
  await settle()
  return { m, onSave, onCancel }
}

const text = (host: HTMLElement) => host.textContent ?? ''
const row = (host: HTMLElement, id: string) => byTestId(host, `library-album-${id}`)

beforeEach(() => {
  rn.openSettings.mockClear()
  rn.appState.length = 0
  resetImages()
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('LibraryAlbumPicker: asking for access', () => {
  it('never asked: iOS is asked once, as the picker opens, over the text that says what it is for', async () => {
    const lib = library(UNDETERMINED)
    lib.onRequest = FULL
    const { m } = await render(lib)
    expect(lib.count('requestPermissions')).toBe(1)
    expect(byTestId(m.host, 'library-picker-full')).not.toBeNull()
    // Coming back to the foreground reads the state again and does not ask again.
    await act(async () => rn.appState.forEach((fn) => fn('background')))
    await act(async () => rn.appState.forEach((fn) => fn('active')))
    await settle()
    expect(lib.count('requestPermissions')).toBe(1)
    m.unmount()
  })

  it('a prompt answered Don\'t Allow shows the denied state; nothing more is asked', async () => {
    const lib = library(UNDETERMINED)
    lib.onRequest = DENIED
    const { m } = await render(lib)
    expect(byTestId(m.host, 'library-picker-denied')).not.toBeNull()
    expect(lib.count('requestPermissions')).toBe(1)
    m.unmount()
  })

  it('already decided (full, limited or denied): no prompt at all', async () => {
    for (const p of [FULL, LIMITED, DENIED]) {
      const lib = library(p)
      const { m } = await render(lib)
      expect(lib.count('requestPermissions')).toBe(0)
      m.unmount()
    }
  })
})

describe('LibraryAlbumPicker: full access', () => {
  it('lists the albums (folders and smart albums, no empty smart album) with cover and count, and the device-only note', async () => {
    const lib = library()
    const { m } = await render(lib)
    expect(byTestId(m.host, 'library-picker-full')).not.toBeNull()
    expect(row(m.host, 'a-summer')).not.toBeNull()
    expect(row(m.host, 'a-kids')!.getAttribute('aria-label')).toBe('Kids, Family · 1 item')
    expect(row(m.host, 'a-fav')!.getAttribute('aria-label')).toBe('Favorites, 2 items · Smart album')
    expect(row(m.host, 'a-hidden')).toBeNull()
    expect(row(m.host, 'a-summer')!.getAttribute('aria-label')).toBe('Summer, 3 items')
    // Each cover is the album's newest item, decoded small and not cached.
    expect(images.get('cover-a-summer')?.source?.uri).toBe('ph://s1/L0/001')
    expect((images.get('cover-a-summer') as { cachePolicy?: string }).cachePolicy).toBe('none')
    expect(text(m.host)).toContain(DEVICE_ONLY_NOTE)
    m.unmount()
  })

  it('albums are checkboxes: several can be ticked, and Save hands back the references in picker order', async () => {
    const { m, onSave } = await render(library())
    m.act(() => row(m.host, 'a-fav')!.click())
    m.act(() => row(m.host, 'a-summer')!.click())
    expect(row(m.host, 'a-fav')!.getAttribute('aria-checked')).toBe('true')
    expect(row(m.host, 'a-kids')!.getAttribute('aria-checked')).toBe('false')
    await act(async () => byTestId(m.host, 'library-save')!.click())
    expect(onSave).toHaveBeenCalledWith([ref('a-summer', 'Summer'), ref('a-fav', 'Favorites', 'smart')])
    m.unmount()
  })

  it('albums already chosen start ticked (found by id); unticking removes it', async () => {
    const chosen = [ref('a-kids', 'Kids'), ref('a-summer', 'Summer')]
    const { m, onSave } = await render(library(), chosen)
    expect(row(m.host, 'a-kids')!.getAttribute('aria-checked')).toBe('true')
    expect(row(m.host, 'a-summer')!.getAttribute('aria-checked')).toBe('true')
    m.act(() => row(m.host, 'a-kids')!.click())
    await act(async () => byTestId(m.host, 'library-save')!.click())
    expect(onSave).toHaveBeenCalledWith([ref('a-summer', 'Summer')])
    m.unmount()
  })

  it('a chosen album whose id is gone is not replaced by another album with its name', async () => {
    const gone = ref('deleted-id', 'Summer')
    const { m, onSave } = await render(library(), [gone])
    expect(row(m.host, 'a-summer')!.getAttribute('aria-checked')).toBe('false')
    await act(async () => byTestId(m.host, 'library-save')!.click())
    expect(onSave).toHaveBeenCalledWith([gone])
    m.unmount()
  })

  it(`at most ${MAX_LIBRARY_ALBUMS} albums: a tick past that is refused, with a note`, async () => {
    const elsewhere = Array.from({ length: MAX_LIBRARY_ALBUMS - 1 }, (_, i) => ref(`gone-${i}`, `Gone ${i}`))
    const { m, onSave } = await render(library(), elsewhere)
    expect(byTestId(m.host, 'library-album-limit')).toBeNull()
    m.act(() => row(m.host, 'a-summer')!.click())
    expect(text(m.host)).toContain(ALBUM_LIMIT_NOTE)
    m.act(() => row(m.host, 'a-kids')!.click())
    expect(row(m.host, 'a-kids')!.getAttribute('aria-checked')).toBe('false')
    // Unticking makes room again.
    m.act(() => row(m.host, 'a-summer')!.click())
    m.act(() => row(m.host, 'a-kids')!.click())
    expect(row(m.host, 'a-kids')!.getAttribute('aria-checked')).toBe('true')
    await act(async () => byTestId(m.host, 'library-save')!.click())
    expect(onSave.mock.calls[0][0]).toHaveLength(MAX_LIBRARY_ALBUMS)
    m.unmount()
  })

  it('a chosen album that is not on this device is kept when saving', async () => {
    const gone = ref('gone', 'Old trip')
    const { m, onSave } = await render(library(), [gone])
    await act(async () => byTestId(m.host, 'library-save')!.click())
    expect(onSave).toHaveBeenCalledWith([gone])
    m.unmount()
  })

  it('albums that cannot be read: says so, and offers no Save', async () => {
    const lib = library()
    lib.albumsFail = true
    const { m } = await render(lib)
    expect(text(m.host)).toContain('could not be read')
    expect(byTestId(m.host, 'library-save')).toBeNull()
    m.unmount()
  })

  it('Cancel leaves without saving', async () => {
    const { m, onSave, onCancel } = await render(library())
    m.act(() => byTestId(m.host, 'library-cancel')!.click())
    expect(onCancel).toHaveBeenCalled()
    expect(onSave).not.toHaveBeenCalled()
    m.unmount()
  })
})

describe('LibraryAlbumPicker: Selected Photos access', () => {
  it('offers the selected photos as one album with its cover and count, Manage selection and Full Access in Settings', async () => {
    const lib = library(LIMITED)
    const { m, onSave } = await render(lib)
    expect(byTestId(m.host, 'library-picker-limited')).not.toBeNull()
    expect(lib.count('getAlbums')).toBe(0)
    expect(row(m.host, SELECTED_PHOTOS_REF.id)!.getAttribute('aria-label')).toBe('Selected photos, 2 items · The photos you selected for OpenSlate')
    expect(images.get(`cover-${SELECTED_PHOTOS_REF.id}`)?.source?.uri).toBe('ph://sel1/L0/001')

    m.act(() => byTestId(m.host, 'library-manage')!.click())
    expect(lib.count('presentPermissionsPicker')).toBe(1)
    m.act(() => byTestId(m.host, 'library-full-access')!.click())
    expect(rn.openSettings).toHaveBeenCalledTimes(1)

    m.act(() => row(m.host, SELECTED_PHOTOS_REF.id)!.click())
    await act(async () => byTestId(m.host, 'library-save')!.click())
    expect(onSave).toHaveBeenCalledWith([SELECTED_PHOTOS_REF])
    m.unmount()
  })

  it('a changed selection (Manage selection) reads the count again; the listener goes with the screen', async () => {
    const lib = library(LIMITED)
    const { m } = await render(lib)
    expect(lib.listeners.size).toBe(1)
    lib.selected.push(photo('sel3'))
    await act(async () => lib.listeners.forEach((fn) => fn()))
    await settle()
    expect(row(m.host, SELECTED_PHOTOS_REF.id)!.getAttribute('aria-label')).toContain('3 items')
    m.unmount()
    expect(lib.listeners.size).toBe(0)
  })

  it('full access never listens to library changes', async () => {
    const lib = library(FULL)
    const { m } = await render(lib)
    expect(lib.count('watch')).toBe(0)
    m.unmount()
  })
})

describe('LibraryAlbumPicker: denied', () => {
  it('says how to allow it, offers Open Settings, and has nothing to choose or save', async () => {
    const lib = library(DENIED)
    const { m } = await render(lib)
    expect(byTestId(m.host, 'library-picker-denied')).not.toBeNull()
    expect(text(m.host)).toContain('open Settings')
    expect(byTestId(m.host, 'library-album-list')).toBeNull()
    expect(byTestId(m.host, 'library-save')).toBeNull()
    m.act(() => byTestId(m.host, 'library-open-settings')!.click())
    expect(rn.openSettings).toHaveBeenCalledTimes(1)
    expect(lib.count('getAlbums') + lib.count('getAssets') + lib.count('peek')).toBe(0)
    m.unmount()
  })

  it('allowed in Settings, then back: the albums appear without reopening the picker', async () => {
    const lib = library(DENIED)
    const { m } = await render(lib)
    lib.permission = FULL
    await act(async () => rn.appState.forEach((fn) => fn('background')))
    await act(async () => rn.appState.forEach((fn) => fn('active')))
    await settle()
    expect(byTestId(m.host, 'library-picker-full')).not.toBeNull()
    expect(row(m.host, 'a-summer')).not.toBeNull()
    m.unmount()
  })
})
