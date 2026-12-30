// @vitest-environment jsdom
/**
 * Adding into a section on a phone (#250): the list scrolls to the heading of
 * that section, again once the keyboard is up, and "Clear checked" gives its
 * place to the list. On a phone on its side there is no room for both.
 * Also: the Sections sheet waits until the Edit list dialog is gone.
 */
import { act, createElement, useImperativeHandle, type ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

type Form = { visible: boolean; sections: { onPress: () => void }; onDismiss: () => void }
const state = vi.hoisted(() => ({ keyboard: {} as Record<string, () => void>, scrolls: [] as unknown[], form: null as null | Form }))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  type ListProps = { ref: never; data: unknown[]; renderItem: (x: { item: unknown; index: number }) => ReactNode }
  return {
    ...reactNativeMock,
    FlatList: ({ ref, data, renderItem }: ListProps) => {
      useImperativeHandle(ref, () => ({ scrollToIndex: (to: unknown) => state.scrolls.push(to) }) as never)
      return h('div', null, data.map((item, index) => h('div', { key: index }, renderItem({ item, index }))))
    },
    RefreshControl: () => null,
    KeyboardAvoidingView: reactNativeMock.View,
    Keyboard: { metrics: () => undefined,
      addListener: (event: string, fn: () => void) => {
        const before = state.keyboard[event]
        state.keyboard[event] = () => (before?.(), fn())
        return { remove: () => undefined }
      },
      dismiss: () => undefined,
    },
    useWindowDimensions: () => ({ width: 852, height: 393 }),
  }
})
vi.mock('react-native-gesture-handler', async () => ({ Swipeable: (await import('../testing/rn-dom-mock')).reactNativeMock.View }))
vi.mock('expo-router', () => ({ Stack: { Screen: () => null }, useNavigation: () => ({ addListener: () => () => undefined }), useRouter: () => ({ push: () => undefined }) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }))
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaView: (await import('../testing/rn-dom-mock')).reactNativeMock.View, useSafeAreaInsets: () => ({ top: 0, bottom: 21, left: 0, right: 0 }) }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => false }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }), MIN_TAP_TARGET: 44 }))
vi.mock('../../hooks/useKrogerLabs', () => ({ useKrogerLabs: () => false }))
vi.mock('../../hooks/queries/useListsQuery', () => {
  const section = (id: string, name: string, sort_order: number) => ({ id, list_id: 'l1', name, sort_order })
  const item = (id: string, section_id: string | null, checked = false) => ({ id, list_id: 'l1', text: id, checked, sort_order: 0, is_section: false, section_id })
  const data = {
    id: 'l1', name: 'Groceries', list_type: 'shopping', color: null,
    sections: [section('d', 'Dairy', 0), section('p', 'Produce', 1)],
    items: [item('foil', null), item('milk', 'd', true), item('kale', 'p')],
  }
  return { useListDetailQuery: () => ({ data, isLoading: false, refetch: () => undefined }) }
})
vi.mock('../../hooks/mutations/useListMutations', () => {
  const idle = () => ({ isPending: false, mutate: () => undefined, mutateAsync: async () => undefined })
  return Object.fromEntries(
    ['useAddItem', 'useChangeSections', 'useClearChecked', 'useDeleteItem', 'useDeleteList', 'useOrganizeList', 'useOrganizePreview', 'useToggleItem', 'useUpdateList'].map((k) => [k, idle])
  )
})
vi.mock('./ListFormModal', () => ({ ListFormModal: (p: Form) => ((state.form = p), null) }))

const { ListDetail } = await import('./ListDetail')
const has = (host: HTMLElement, label: string | RegExp) =>
  Array.from(host.querySelectorAll('[aria-label]')).some((e) => (typeof label === 'string' ? e.getAttribute('aria-label') === label : label.test(e.getAttribute('aria-label')!)))
const press = (host: HTMLElement, label: string) =>
  act(async () => Array.from(host.querySelectorAll<HTMLElement>('[aria-label]')).find((e) => e.getAttribute('aria-label') === label)!.click())
const show = () =>
  act(async () => {
    state.keyboard.keyboardWillShow?.()
    state.keyboard.keyboardDidShow?.()
  })

beforeEach(() => Object.assign(state, { keyboard: {}, scrolls: [] }))

it('scrolls to the section being added to, and gives it the place of Clear checked while the keyboard is up', async () => {
  const { host } = mount(createElement(ListDetail, { id: 'l1' } as never))
  await press(host, 'Add item to Produce')
  // Rows: foil, Dairy, milk, Produce, kale.
  expect(state.scrolls).toEqual([{ index: 3, animated: true, viewPosition: 0 }])
  expect(has(host, /clear/i)).toBe(true)
  await show()
  expect(state.scrolls).toHaveLength(2)
  expect(has(host, /clear/i)).toBe(false)
  await press(host, 'Adding to Produce')
  expect(has(host, /clear/i)).toBe(true)
})

it('without a section to add to, the keyboard changes nothing', async () => {
  const { host } = mount(createElement(ListDetail, { id: 'l1' } as never))
  await show()
  expect(state.scrolls).toEqual([])
  expect(has(host, /clear/i)).toBe(true)
})

it('the Sections sheet opens only once the Edit list dialog is dismissed: iOS refuses a second modal before', async () => {
  const { host } = mount(createElement(ListDetail, { id: 'l1', embedded: true } as never))
  await press(host, 'List name: Groceries. Tap to edit')
  expect(state.form!.visible).toBe(true)
  await act(async () => state.form!.sections.onPress())
  expect(state.form!.visible).toBe(false)
  expect(has(host, 'New section name')).toBe(false)
  await act(async () => state.form!.onDismiss())
  expect(has(host, 'New section name')).toBe(true)
})
