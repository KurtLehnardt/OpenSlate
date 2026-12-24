// @vitest-environment jsdom
/**
 * Deleting an album with household sharing on (docs/specs/household-sync.md section 9,
 * #345 round 2, N1): the album, and the photos when they are deleted too, go from every
 * device in the household, so the question says so, and it names the photos whose file
 * is not on this device yet. With sharing off the question is as before.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

type AlertButton = { text: string; style?: string; onPress?: () => void }
const state = vi.hoisted(() => ({
  alerts: [] as { title: string; message?: string; buttons: AlertButton[] }[],
  here: new Set<string>(),
  removed: [] as { id: string; deleteMedia: boolean }[],
  isPad: false,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h, Fragment } = await import('react')
  return {
    ...reactNativeMock,
    ActivityIndicator: () => null,
    FlatList: (p: { data: unknown[]; renderItem: (x: { item: unknown; index: number }) => ReactNode }) =>
      h('div', null, p.data.map((item, index) => h(Fragment, { key: index }, p.renderItem({ item, index })))),
    Platform: {
      OS: 'ios',
      get isPad() {
        return state.isPad
      },
      select: (o: Record<string, unknown>) => o.ios,
    },
    Alert: {
      alert: (title: string, message?: string, buttons: AlertButton[] = []) => {
        state.alerts.push({ title, message, buttons })
        // The album menu: go on to Delete album.
        if (title === 'Wall') setTimeout(() => buttons.find((b) => b.text === 'Delete album')?.onPress?.(), 0)
      },
    },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({ MIN_TAP_TARGET: 44, useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: '#000' }) }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ household: { id: 'h1' } }) }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [600, () => undefined] }))
vi.mock('../../hooks/usePhotoImport', () => ({ usePhotoImport: () => ({ progress: null, cancel: () => undefined, pick: async () => undefined }) }))
vi.mock('../../lib/media-files', () => ({ mediaFileUri: (n: string) => (state.here.has(n) ? `file:///photos/${n}` : null) }))
vi.mock('../../lib/pin-guard', () => ({ requireAdminAccess: async () => true }))
vi.mock('../../lib/db/client', () => ({
  getRepos: async () => ({ albums: { remove: async (id: string, o: { deleteMedia: boolean }) => void state.removed.push({ id, deleteMedia: o.deleteMedia }) } }),
}))
vi.mock('./PhotoThumb', () => ({ PhotoThumb: () => null }))
vi.mock('./PhotoViewer', () => ({ PhotoViewer: () => null }))
vi.mock('./AlbumChooser', () => ({ AlbumChooserSheet: () => null }))
vi.mock('./AlbumNameModal', () => ({ AlbumNameModal: () => null }))
vi.mock('./ImportProgressBar', () => ({ ImportProgressBar: () => null }))
vi.mock('./PhotosNotes', () => ({ PhotosNotes: () => null }))

const photo = (id: string) => ({
  id,
  household_id: 'h1',
  album_id: 'a1',
  type: 'photo',
  file_name: `${id}.jpg`,
  width: null,
  height: null,
  duration_seconds: null,
  taken_at: null,
  caption: null,
  sort_order: 0,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
})
const MEDIA = [photo('x1'), photo('x2'), photo('x3')]
vi.mock('../../hooks/queries/usePhotosQuery', () => ({
  ALL_PHOTOS: 'all',
  useAlbumsQuery: () => ({ albums: [{ id: 'a1', household_id: 'h1', title: 'Wall', is_screensaver: true, sort_order: 0, mediaCount: 3, cover: null }], loading: false }),
  useMediaQuery: () => ({ media: MEDIA, loading: false }),
}))

const { householdSyncFlags } = await import('../sync/syncStore')
const { AlbumPhotosPane } = await import('./AlbumPhotosPane')

const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}

async function askToDelete(): Promise<{ title: string; message?: string; buttons: AlertButton[] }> {
  const m = mount(createElement(AlbumPhotosPane, { albumId: 'a1', onGone: () => undefined }))
  const menu = Array.from(m.host.querySelectorAll<HTMLElement>('[role="button"]')).find((el) => el.getAttribute('aria-label') === 'Album options for Wall')
  if (!menu) throw new Error('no album menu')
  await act(async () => menu.click())
  await settle()
  const q = state.alerts.find((a) => a.title === 'Delete "Wall"?')
  if (!q) throw new Error(`no delete question: ${JSON.stringify(state.alerts.map((a) => a.title))}`)
  m.unmount()
  return q
}

beforeEach(() => {
  state.alerts = []
  state.here = new Set()
  state.removed = []
  state.isPad = false
})
afterEach(() => {
  householdSyncFlags.reset()
  document.body.innerHTML = ''
})

describe('deleting an album (section 9, #345 round 2)', () => {
  it('sharing on, two photos not here: says the album and deleted photos go from every device, and that 2 of them are not on this iPhone yet', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    state.here.add('x1.jpg')
    const q = await askToDelete()
    expect(q.message).toContain('2 of them are not on this iPhone yet.')
    expect(q.message).toContain('The album is removed from every device in the household.')
    expect(q.message).toContain('deleted photos are removed from every device in the household')
    expect(q.message).not.toContain('from this device')
    expect(q.buttons.map((b) => b.text)).toEqual(['Cancel', 'Keep photos', 'Delete album and 3 photos everywhere'])
    await act(async () => q.buttons[2].onPress?.())
    await settle()
    expect(state.removed).toEqual([{ id: 'a1', deleteMedia: true }])
  })

  it('on an iPad with none of the files here, the question says so; keeping the photos still removes the album everywhere', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    state.isPad = true
    const q = await askToDelete()
    expect(q.message).toContain('They are not on this iPad yet.')
    await act(async () => q.buttons[1].onPress?.())
    await settle()
    expect(state.removed).toEqual([{ id: 'a1', deleteMedia: false }])
  })

  it('sharing off: the question is as before', async () => {
    const q = await askToDelete()
    expect(q.message).toContain('Deleted photos are removed from this device')
    expect(q.message).not.toMatch(/every device|not on this/)
    expect(q.buttons.map((b) => b.text)).toEqual(['Cancel', 'Keep photos', 'Delete album and 3 photos'])
  })
})
