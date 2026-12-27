// @vitest-environment jsdom
/**
 * The "Organize" button (#251): where it shows, what it asks and what it does
 * with the answer. The journey (integration/journeys/list-organize.test.tsx)
 * runs it on a database.
 */
import { act, createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { planOrganize, type OrganizePlan } from '../../lib/list-organize'
import { mount } from '../testing/mount'

type Button = { text: string; style?: string; onPress?: () => void }
const state = vi.hoisted(() => ({
  keyboard: {} as Record<string, () => void>,
  list: null as null | Record<string, unknown>,
  alerts: [] as { title: string; message: string; buttons?: Button[] }[],
  said: [] as string[],
  asked: [] as unknown[],
  previews: 0,
  preview: null as null | (() => Promise<unknown>),
  /** What doing it answers, or the error it fails with. */
  result: null as unknown,
  pending: false,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  return {
    ...reactNativeMock,
    FlatList: () => h('div', null),
    RefreshControl: () => null,
    KeyboardAvoidingView: reactNativeMock.View,
    Keyboard: {
      addListener: (event: string, fn: () => void) => ((state.keyboard[event] = fn), { remove: () => undefined }),
      dismiss: () => undefined,
    },
    useWindowDimensions: () => ({ width: 393, height: 852 }),
    Alert: { alert: (title: string, message: string, buttons?: Button[]) => void state.alerts.push({ title, message, ...(buttons && { buttons }) }) },
    AccessibilityInfo: { announceForAccessibility: (text: string) => void state.said.push(text) },
  }
})
vi.mock('react-native-gesture-handler', async () => ({ Swipeable: (await import('../testing/rn-dom-mock')).reactNativeMock.View }))
vi.mock('expo-router', () => ({ Stack: { Screen: () => null }, useRouter: () => ({ push: () => undefined }) }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }))
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaView: (await import('../testing/rn-dom-mock')).reactNativeMock.View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => false }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }), MIN_TAP_TARGET: 44 }))
vi.mock('../../hooks/useKrogerLabs', () => ({ useKrogerLabs: () => true }))
vi.mock('../../hooks/queries/useListsQuery', () => ({ useListDetailQuery: () => ({ data: state.list, isLoading: false, refetch: () => undefined }) }))
vi.mock('../../hooks/mutations/useListMutations', () => {
  const idle = () => ({ isPending: false, mutate: () => undefined, mutateAsync: async () => undefined })
  return {
    ...Object.fromEntries(['useAddItem', 'useChangeSections', 'useClearChecked', 'useDeleteItem', 'useDeleteList', 'useToggleItem', 'useUpdateList'].map((k) => [k, idle])),
    useOrganizePreview: () => ({ mutateAsync: () => (state.previews++, state.preview!()) }),
    useOrganizeList: () => ({
      isPending: state.pending,
      mutate: (vars: unknown, on: { onSuccess: (r: unknown) => void; onError: (e: unknown) => void }) => {
        state.asked.push(vars)
        if (state.result instanceof Error) on.onError(state.result)
        else on.onSuccess(state.result)
      },
    }),
  }
})
vi.mock('./ListFormModal', () => ({ ListFormModal: () => null }))

const { ListDetail } = await import('./ListDetail')

const item = (id: string, text: string, checked = false) => ({ id, list_id: 'l1', text, checked, sort_order: 0, is_section: false, section_id: null })
const list = (over: object = {}) => ({ id: 'l1', name: 'Groceries', list_type: 'shopping', color: null, sections: [], items: [item('a', 'bread'), item('b', 'kale')], ...over })
const plan = (...texts: string[]): OrganizePlan => planOrganize([], texts.map((t, i) => item(String(i), t)))
const open = (props: object = {}) => mount(createElement(ListDetail, { id: 'l1', ...props } as never)).host
const find = (host: HTMLElement, label: string) => Array.from(host.querySelectorAll<HTMLElement>('[aria-label]')).find((e) => e.getAttribute('aria-label') === label)
const press = (host: HTMLElement, label: string) => act(async () => find(host, label)!.click())
const answer = (text: string) => act(async () => state.alerts.at(-1)!.buttons!.find((b) => b.text === text)!.onPress?.())
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>

beforeEach(() =>
  Object.assign(state, { keyboard: {}, list: list(), alerts: [], said: [], asked: [], previews: 0, preview: async () => plan('bread', 'kale'), result: null, pending: false })
)

describe('where "Organize" shows', () => {
  it.each([
    ['a shopping list with items', {}, {}, true],
    ['the same in the pane of an iPad', {}, { embedded: true }, true],
    ['a to-do list', { list_type: 'todo' }, {}, false],
    ['another list', { list_type: 'other' }, {}, false],
    ['a shopping list without items', { items: [] }, {}, false],
    ['a list with sections', { sections: [{ id: 'd', list_id: 'l1', name: 'Dairy', sort_order: 0 }] }, {}, true],
  ])('%s', (_name, over, props, shown) => {
    state.list = list(over)
    expect(!!find(open(props), 'Organize')).toBe(shown)
  })

  it('is a button of 44 points with a hint, and its row wraps with large text', () => {
    const button = find(open(), 'Organize')!
    expect(button.getAttribute('role')).toBe('button')
    expect(style(button)).toMatchObject({ minHeight: 44, minWidth: 44 })
    expect(style(button.parentElement!)).toMatchObject({ flexWrap: 'wrap', minHeight: 44 })
  })

  it.each([
    ['gives way to the keyboard on a pushed screen', {}, false],
    ['stays in the pane of an iPad', { embedded: true }, true],
  ])('%s', async (_name, props, shown) => {
    const host = open(props)
    await act(async () => (state.keyboard.keyboardWillShow ?? state.keyboard.keyboardDidShow)!())
    expect(!!find(host, 'Organize')).toBe(shown)
  })

  it('cannot be pressed while it is being done', () => {
    state.pending = true
    expect((find(open(), 'Organize') as HTMLButtonElement).getAttribute('aria-disabled') ?? String((find(open(), 'Organize') as HTMLButtonElement).disabled)).toBe('true')
  })
})

describe('what it asks and does', () => {
  it('asks first; Cancel does nothing; Organize does what was asked, says so and announces it', async () => {
    state.result = { done: true, plan: plan('bread', 'kale') }
    const host = open()
    await press(host, 'Organize')
    expect(state.alerts.at(-1)).toMatchObject({ title: 'Organize list', message: 'Sort 2 items by category?' })
    expect(state.alerts.at(-1)!.buttons!.map((b) => [b.text, b.style])).toEqual([['Cancel', 'cancel'], ['Organize', undefined]])
    await answer('Cancel')
    expect(state.asked).toEqual([])
    await press(host, 'Organize')
    await answer('Organize')
    expect(state.asked).toEqual([{ listId: 'l1', asked: 'Sort 2 items by category?' }])
    expect(host.textContent).toContain('Sorted the list')
    expect(state.said).toEqual(['Sorted the list'])
    // On a line of its own after the buttons, so that it moves none of them.
    const notice = Array.from(host.querySelectorAll('span')).find((e) => e.textContent === 'Sorted the list')!
    expect(style(notice)).toMatchObject({ width: '100%' })
    expect(notice.parentElement!.lastElementChild).toBe(notice)
  })

  it('asks again when the list changed meanwhile', async () => {
    state.result = { done: false, plan: plan('milk', 'milk') }
    const host = open()
    await press(host, 'Organize')
    await answer('Organize')
    expect(state.alerts.at(-1)!.message).toContain('Merge 1 duplicate?')
    expect(state.said).toEqual([])
    state.result = { done: true, plan: plan('milk', 'milk') }
    await answer('Organize')
    expect(state.asked).toHaveLength(2)
    expect(state.said).toEqual(['Merged 1 duplicate'])
  })

  it('says when there is nothing to do, with no question to answer', async () => {
    state.preview = async () => plan('kale', 'bread')
    await press(open(), 'Organize')
    expect(state.alerts).toEqual([{ title: 'Nothing to organize', message: 'No duplicates to merge, and the items are already in order.' }])
    expect(state.asked).toEqual([])
  })

  it('a double tap asks once', async () => {
    let settle!: (p: OrganizePlan) => void
    state.preview = () => new Promise<OrganizePlan>((resolve) => (settle = resolve))
    const host = open()
    await press(host, 'Organize')
    await press(host, 'Organize')
    await act(async () => settle(plan('bread', 'kale')))
    expect([state.previews, state.alerts.length]).toEqual([1, 1])
    // And it can be asked again afterwards.
    state.preview = async () => plan('bread', 'kale')
    await press(host, 'Organize')
    expect(state.alerts).toHaveLength(2)
  })

  it('says when it fails, at the question and at doing it', async () => {
    state.preview = async () => Promise.reject(new Error('disk full'))
    const host = open()
    await press(host, 'Organize')
    expect(state.alerts.at(-1)).toEqual({ title: 'Could not organize the list', message: 'disk full' })
    state.preview = async () => plan('bread', 'kale')
    state.result = new Error('database is locked')
    await press(host, 'Organize')
    await answer('Organize')
    expect(state.alerts.at(-1)).toEqual({ title: 'Could not organize the list', message: 'database is locked' })
  })
})
