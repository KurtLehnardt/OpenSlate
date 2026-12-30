// @vitest-environment jsdom
/**
 * Deleting a list (issue #366), rendered in the Lists tab's detail pane with
 * the real PIN gate (only the Keychain read and the PIN pad stood in): with a
 * PIN set, Delete asks for it before the "Are you sure?" question and a
 * cancelled PIN deletes nothing; with no PIN set it goes straight to the
 * question, as before. Adding an item (an everyday edit) asks for nothing.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

type Button = { text: string; style?: string; onPress?: () => void }
const state = vi.hoisted(() => ({
  pinSet: true,
  pinAnswer: true,
  log: [] as string[],
  alerts: [] as { title: string; buttons: Button[] }[],
  deleted: [] as string[],
  added: [] as unknown[],
  gone: [] as string[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  return {
    ...reactNativeMock,
    FlatList: (p: { data: unknown[]; renderItem: (x: { item: unknown; index: number }) => ReactNode; ListHeaderComponent?: ReactNode; ListFooterComponent?: ReactNode }) =>
      h('div', null, p.ListHeaderComponent ?? null, p.data.map((item, index) => h('div', { key: index }, p.renderItem({ item, index }))), p.ListFooterComponent ?? null),
    RefreshControl: () => null,
    KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => h('div', null, children),
    Keyboard: { metrics: () => undefined, addListener: () => ({ remove: () => undefined }), dismiss: () => undefined },
    useWindowDimensions: () => ({ width: 1024, height: 768 }),
    Alert: {
      alert: (title: string, _m: string | undefined, buttons: Button[] = []) => {
        state.log.push(`alert:${title}`)
        state.alerts.push({ title, buttons })
      },
    },
  }
})
vi.mock('expo-router', () => ({ Stack: { Screen: () => null }, useNavigation: () => ({ addListener: () => () => undefined }), useRouter: () => ({ push: () => undefined }) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }))
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: () => null, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => state.pinSet }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }), MIN_TAP_TARGET: 44 }))
vi.mock('../../hooks/useKrogerLabs', () => ({ useKrogerLabs: () => false }))
vi.mock('../../hooks/queries/useListsQuery', () => ({
  useListDetailQuery: () => ({ data: { id: 'l1', name: 'Groceries', list_type: 'shopping', items: [] }, isLoading: false, refetch: () => undefined }),
}))
vi.mock('../../hooks/mutations/useListMutations', () => {
  const idle = { isPending: false, mutate: () => undefined, mutateAsync: async () => undefined }
  return {
    useAddItem: () => ({ ...idle, mutateAsync: async (input: unknown) => void state.added.push(input) }),
    useChangeSections: () => idle,
    useClearChecked: () => idle,
    useOrganizeList: () => idle,
    useOrganizePreview: () => idle,
    useDeleteList: () => ({ ...idle, mutateAsync: async (id: string) => void state.deleted.push(id) }),
    useUpdateList: () => idle,
  }
})
vi.mock('./ListItemRow', () => ({ ListItemRow: () => null }))
vi.mock('./ListFormModal', () => ({ ListFormModal: () => null }))

const { adminUnlock, registerPinPrompter } = await import('../../lib/pin-guard')
const { ListDetail } = await import('./ListDetail')

const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}
async function tapDelete() {
  const m = mount(createElement(ListDetail, { id: 'l1', embedded: true, onDeleted: (id: string) => void state.gone.push(id) }))
  const del = Array.from(m.host.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => b.getAttribute('aria-label') === 'Delete list')!
  await act(async () => del.click())
  await settle()
  return m
}

let unregister: () => void = () => undefined
beforeEach(() => {
  Object.assign(state, { pinSet: true, pinAnswer: true, log: [], alerts: [], deleted: [], added: [], gone: [] })
  adminUnlock.close()
  unregister = registerPinPrompter(async (title) => {
    state.log.push(`pin:${title}`)
    return state.pinAnswer
  })
})
afterEach(() => {
  unregister()
  document.body.innerHTML = ''
})

describe('deleting a list', () => {
  it('PIN set: the PIN first, then the question, then the delete', async () => {
    const m = await tapDelete()
    expect(state.log).toEqual(['pin:Delete list', 'alert:Delete List'])
    await act(async () => state.alerts[0].buttons.find((b) => b.text === 'Delete')!.onPress!())
    await settle()
    expect(state.deleted).toEqual(['l1'])
    expect(state.gone).toEqual(['l1'])
    m.unmount()
  })

  it('PIN set and cancelled: no question, nothing deleted', async () => {
    state.pinAnswer = false
    const m = await tapDelete()
    expect(state.log).toEqual(['pin:Delete list'])
    expect(state.deleted).toEqual([])
    m.unmount()
  })

  it('no PIN set: straight to the question, as before', async () => {
    state.pinSet = false
    const m = await tapDelete()
    expect(state.log).toEqual(['alert:Delete List'])
    m.unmount()
  })

  it('adding an item asks for nothing', async () => {
    const m = mount(createElement(ListDetail, { id: 'l1', embedded: true }))
    const input = m.host.querySelector<HTMLInputElement>('input')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, 'Milk')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await settle()
    expect(state.added).toEqual([{ listId: 'l1', text: 'Milk' }])
    expect(state.log).toEqual([])
    m.unmount()
  })
})
