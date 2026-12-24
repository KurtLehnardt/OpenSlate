// @vitest-environment jsdom
/**
 * Deleting a photo with household sharing on (docs/specs/household-sync.md section 9,
 * #281): the deletion reaches every device, so the question says so, and a photo whose
 * file is not on this device yet is asked about first ("This photo is not on this
 * iPhone yet. Delete it on every device?"). With sharing off the question is as before.
 * The PIN rule (issue #366): with a Security PIN set and the unlock window closed, the
 * viewer closes first (a PIN modal cannot open over it), the PIN is asked once it is
 * gone, then the question; a cancelled PIN deletes nothing. The real gate is used with
 * only the Keychain read and the PIN pad stood in.
 */
import { act, createElement, forwardRef, useImperativeHandle, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

type AlertButton = { text: string; style?: string; onPress?: () => void }
const state = vi.hoisted(() => ({
  alerts: [] as { title: string; message?: string; buttons: AlertButton[] }[],
  here: new Set<string>(),
  removed: [] as string[],
  isPad: false,
  pinSet: false,
  pinAnswer: true,
  log: [] as string[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h, Fragment } = await import('react')
  const FlatList = forwardRef(function FlatList(
    p: { data: unknown[]; renderItem: (x: { item: unknown; index: number }) => ReactNode },
    ref: unknown
  ) {
    useImperativeHandle(ref as never, () => ({ scrollToIndex: () => undefined, scrollToOffset: () => undefined }))
    return h('div', null, p.data.map((item, index) => h(Fragment, { key: index }, p.renderItem({ item, index }))))
  })
  return {
    ...reactNativeMock,
    FlatList,
    KeyboardAvoidingView: reactNativeMock.View,
    useWindowDimensions: () => ({ width: 400, height: 800 }),
    Platform: {
      OS: 'ios',
      get isPad() {
        return state.isPad
      },
      select: (o: Record<string, unknown>) => o.ios,
    },
    Alert: {
      alert: (title: string, message?: string, buttons: AlertButton[] = []) => {
        state.log.push(`alert:${title}`)
        state.alerts.push({ title, message, buttons })
      },
    },
  }
})
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => state.pinSet }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../theme', () => ({ MIN_TAP_TARGET: 44, useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }) }) }))
vi.mock('../../lib/media-files', () => ({ mediaFileUri: (n: string) => (state.here.has(n) ? `file:///photos/${n}` : null) }))
vi.mock('../../lib/db/client', () => ({
  getRepos: async () => ({ media: { remove: async (id: string) => void state.removed.push(id), update: async () => undefined, moveToAlbum: async () => undefined } }),
}))
vi.mock('./PhotoThumb', () => ({ PhotoThumb: () => null }))
vi.mock('./VideoPage', () => ({ VideoPage: () => null }))
vi.mock('./AlbumChooser', () => ({ AlbumChooserList: () => null }))

const { householdSyncFlags } = await import('../sync/syncStore')
const { adminUnlock, registerPinPrompter } = await import('../../lib/pin-guard')
const { PhotoViewer } = await import('./PhotoViewer')

const photo = (id: string, type: 'photo' | 'video' = 'photo') => ({
  id,
  household_id: 'h1',
  album_id: null,
  type,
  file_name: `${id}.${type === 'video' ? 'mov' : 'jpg'}`,
  width: null,
  height: null,
  duration_seconds: type === 'video' ? 5 : null,
  taken_at: null,
  caption: null,
  sort_order: 0,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
})

const viewer = (items: ReturnType<typeof photo>[], onClose: () => void = () => undefined) =>
  createElement(PhotoViewer, { visible: true, items: items as never, startIndex: 0, albums: [], onClose })

const pressDelete = async (host: HTMLElement, label = 'Delete photo') => {
  const b = Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find((el) => el.getAttribute('aria-label') === label)
  if (!b) throw new Error(`no button ${label}`)
  await act(async () => b.click())
  for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}

let unregister: () => void = () => undefined
beforeEach(() => {
  state.alerts = []
  state.here = new Set()
  state.removed = []
  state.isPad = false
  state.pinSet = false
  state.pinAnswer = true
  state.log = []
  adminUnlock.close()
  unregister = registerPinPrompter(async (title) => {
    state.log.push(`pin:${title}`)
    return state.pinAnswer
  })
})
afterEach(() => {
  unregister()
  householdSyncFlags.reset()
  document.body.innerHTML = ''
})

describe('deleting a photo (section 9)', () => {
  it('sharing on, the file not on this device: asks first, naming the device, and deletes everywhere only on the answer', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    const m = mount(viewer([photo('x1')]))
    await pressDelete(m.host)
    expect(state.alerts).toHaveLength(1)
    expect(state.alerts[0].title).toBe('Delete this photo?')
    expect(state.alerts[0].message).toBe('This photo is not on this iPhone yet. Delete it on every device?')
    expect(state.alerts[0].buttons.map((b) => b.text)).toEqual(['Cancel', 'Delete everywhere'])
    expect(state.removed).toEqual([])
    await act(async () => state.alerts[0].buttons[1].onPress?.())
    await act(async () => new Promise((r) => setTimeout(r, 0)))
    expect(state.removed).toEqual(['x1'])
    m.unmount()
  })

  it('on an iPad, and for a video, the question says so', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    state.isPad = true
    const m = mount(viewer([photo('v1', 'video')]))
    await pressDelete(m.host, 'Delete video')
    expect(state.alerts[0].message).toBe('This video is not on this iPad yet. Delete it on every device?')
    m.unmount()
  })

  it('sharing on, the file here: the usual question, saying it goes on every device', async () => {
    householdSyncFlags.set({ available: true, enabled: true })
    state.here.add('x1.jpg')
    const m = mount(viewer([photo('x1')]))
    await pressDelete(m.host)
    expect(state.alerts[0].title).toBe('Delete this photo?')
    expect(state.alerts[0].message).toContain('removed from every device in the household')
    expect(state.alerts[0].buttons.map((b) => b.text)).toEqual(['Cancel', 'Delete'])
    m.unmount()
  })

  it('sharing off: the question is as before, even for a missing file', async () => {
    const m = mount(viewer([photo('x1')]))
    await pressDelete(m.host)
    expect(state.alerts[0].message).toContain('removed from this device')
    expect(state.alerts[0].message).not.toContain('every device')
    m.unmount()
  })
})

describe('the PIN rule for deleting a photo (issue #366)', () => {
  const wait = async (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)))

  it('PIN set: the viewer closes, the PIN is asked once it is gone, then the question, then the delete', async () => {
    state.pinSet = true
    const onClose = vi.fn()
    const m = mount(viewer([photo('x1')], onClose))
    await pressDelete(m.host)
    expect(onClose).toHaveBeenCalled()
    expect(state.log).toEqual([])
    await wait(800)
    expect(state.log).toEqual(['pin:Delete photos', 'alert:Delete this photo?'])
    await act(async () => state.alerts[0].buttons.find((b) => b.style === 'destructive')!.onPress?.())
    await wait(0)
    expect(state.removed).toEqual(['x1'])
    m.unmount()
  })

  it('PIN set and cancelled: no question, nothing deleted', async () => {
    state.pinSet = true
    state.pinAnswer = false
    const m = mount(viewer([photo('x1')], vi.fn()))
    await pressDelete(m.host)
    await wait(800)
    expect(state.log).toEqual(['pin:Delete photos'])
    expect(state.removed).toEqual([])
    m.unmount()
  })

  it('within the unlock window, or with no PIN: the question shows in the viewer as before', async () => {
    state.pinSet = true
    adminUnlock.grant()
    const onClose = vi.fn()
    const m = mount(viewer([photo('x1')], onClose))
    await pressDelete(m.host)
    expect(onClose).not.toHaveBeenCalled()
    expect(state.log).toEqual(['alert:Delete this photo?'])
    m.unmount()
  })
})
