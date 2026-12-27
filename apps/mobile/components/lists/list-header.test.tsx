// @vitest-environment jsdom
/**
 * What the native bar of a pushed list holds (issue #481: on an iPhone the type, "Send to Kroger" and "Delete" buttons
 * covered the back button). The bar itself is native, so only its contents are checked here; that it leaves the back
 * button free was checked on a simulator. lib/list-header.ts decides the layout.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'

type Button = { text: string; style?: string; onPress?: () => void }
type Sheet = { options: { title?: string; options: string[]; cancelButtonIndex?: number; destructiveButtonIndex?: number; anchor?: number }; pick: (i: number) => void }
const state = vi.hoisted(() => ({
  window: { width: 402, height: 874, fontScale: 1 },
  os: 'ios',
  isPad: false,
  list: null as null | Record<string, unknown>,
  kroger: true as boolean | undefined,
  pinSet: false,
  log: [] as string[],
  alerts: [] as { title: string; buttons: Button[] }[],
  sheets: [] as Sheet[],
  keyboard: {} as Record<string, () => void>,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  return {
    ...reactNativeMock,
    // The two text rules of the bar (one line, limited growth) as attributes.
    Text: ({ children, numberOfLines, maxFontSizeMultiplier, style }: { children?: ReactNode; numberOfLines?: number; maxFontSizeMultiplier?: number; style?: unknown }) =>
      h('span', { 'data-lines': numberOfLines, 'data-max-scale': maxFontSizeMultiplier, 'data-style': JSON.stringify(reactNativeMock.StyleSheet.flatten(style)) }, children),
    FlatList: () => h('div', null),
    RefreshControl: () => null,
    KeyboardAvoidingView: reactNativeMock.View,
    Keyboard: {
      addListener: (event: string, fn: () => void) => ((state.keyboard[event] = fn), { remove: () => undefined }),
      dismiss: () => undefined,
    },
    Platform: {
      get OS() {
        return state.os
      },
      get isPad() {
        return state.isPad
      },
    },
    useWindowDimensions: () => state.window,
    findNodeHandle: (ref: unknown) => (ref ? 7 : null),
    ActionSheetIOS: {
      showActionSheetWithOptions: (options: Sheet['options'], pick: Sheet['pick']) => void state.sheets.push({ options, pick }),
    },
    Alert: { alert: (title: string, _m: string | undefined, buttons: Button[] = []) => void (state.log.push(`alert:${title}`), state.alerts.push({ title, buttons })) },
  }
})
vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: { headerTitle: () => ReactNode; headerRight?: () => ReactNode } }) =>
      createElement(
        'div',
        { 'data-testid': 'bar' },
        createElement('div', { 'data-testid': 'bar-title' }, options.headerTitle()),
        createElement('div', { 'data-testid': 'bar-right' }, options.headerRight?.())
      ),
  },
  useRouter: () => ({ push: (to: { pathname: string }) => void state.log.push(`push:${to.pathname}`) }),
}))
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }))
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: () => null, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
vi.mock('../../lib/pin', () => ({ hasPinOrUnknown: async () => state.pinSet }))
vi.mock('../../theme', () => ({ useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }), readableOnLoose: (c: string) => c, MIN_TAP_TARGET: 44 }))
vi.mock('../../hooks/useKrogerLabs', () => ({ useKrogerLabs: () => state.kroger }))
vi.mock('../../hooks/queries/useListsQuery', () => ({ useListDetailQuery: () => ({ data: state.list, isLoading: false, refetch: () => undefined }) }))
vi.mock('../../hooks/mutations/useListMutations', () => {
  const idle = () => ({ isPending: false, mutate: () => undefined, mutateAsync: async () => undefined })
  return {
    ...Object.fromEntries(['useAddItem', 'useChangeSections', 'useDeleteList', 'useOrganizeList', 'useOrganizePreview', 'useUpdateList'].map((k) => [k, idle])),
    useClearChecked: () => ({ isPending: false, mutate: (_vars: unknown, on: { onSuccess: (removed: number) => void }) => on.onSuccess(1) }),
  }
})
vi.mock('./ListItemRow', () => ({ ListItemRow: () => null }))
vi.mock('./ListFormModal', () => ({ ListFormModal: () => null }))

const { adminUnlock, registerPinPrompter } = await import('../../lib/pin-guard')
const { ListDetail } = await import('./ListDetail')

const LONG = 'Groceries for the whole week and the party on Saturday'
const item = (id: string, checked = false) => ({ id, list_id: 'l1', text: id, checked, sort_order: 0, is_section: false, section_id: null })
const list = (over: object = {}) => ({ id: 'l1', name: LONG, list_type: 'shopping', color: null, sections: [], items: [item('a'), item('b', true)], ...over })

const open = (props: object = {}) => mount(createElement(ListDetail, { id: 'l1', ...props } as never)).host
const bar = (host: HTMLElement, part = 'bar') => host.querySelector<HTMLElement>(`[data-testid="${part}"]`)!
const labels = (el: HTMLElement) => Array.from(el.querySelectorAll('[role="button"]')).map((b) => b.getAttribute('aria-label')!)
const all = (host: HTMLElement, label: string) => Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).filter((b) => b.getAttribute('aria-label') === label)
const press = (host: HTMLElement, label: string) => act(async () => all(host, label)[0].click())
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>
const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}
/** The type button, whatever the type. */
const type = 'List type: Shopping. Tap to change'
const name = `List name: ${LONG}. Tap to edit`

let unregister: () => void = () => undefined
beforeEach(() => {
  Object.assign(state, { window: { width: 402, height: 874, fontScale: 1 }, os: 'ios', isPad: false, list: list(), kroger: true, pinSet: false, log: [], alerts: [], sheets: [], keyboard: {} })
  adminUnlock.close()
  unregister = registerPinPrompter(async (title) => (state.log.push(`pin:${title}`), true))
})
afterEach(() => {
  unregister()
  document.body.innerHTML = ''
})

describe('the bar of a pushed list on a phone', () => {
  it('holds the name and one "More" button of 44 points', () => {
    const host = open()
    expect(labels(bar(host, 'bar-title'))).toEqual([name])
    expect(labels(bar(host, 'bar-right'))).toEqual(['More'])
    expect(style(all(host, 'More')[0])).toMatchObject({ minWidth: 44, minHeight: 44 })
    expect(all(host, 'More')[0].getAttribute('data-hint')).toBe('List type and delete')
  })

  it.each([
    ['upright', 402, 874, 402 - 144],
    ['on its side', 874, 402, 874 - 144],
  ])('%s: keeps a long name on one line that cannot reach the buttons', (_name, width, height, max) => {
    state.window = { width, height, fontScale: 1 }
    const host = open()
    expect(labels(bar(host, 'bar-right'))).toEqual(['More'])
    expect(style(all(host, name)[0])).toMatchObject({ maxWidth: max })
    const text = bar(host, 'bar-title').querySelector('span')!
    expect(text.getAttribute('data-lines')).toBe('1')
    // The bar stays 44 points high at every text size: the name grows only as far as that holds it.
    expect(text.getAttribute('data-max-scale')).toBe('1.6')
  })

  it('limits a coloured name the same way', () => {
    state.list = list({ color: '#2563EB' })
    const host = open()
    const button = bar(host, 'bar-title').querySelector('[role="button"]')!
    expect(style(button)).toMatchObject({ maxWidth: 258 })
    expect(style(button.querySelector('[data-testid="list-color-pill"]')!)).toMatchObject({ maxWidth: '100%' })
  })

  it('has "Send to Kroger" below the bar, in the wrapping row of "Organize" and "Clear checked"', async () => {
    const host = open()
    expect(all(host, 'Send to Kroger')).toHaveLength(1)
    const row = all(host, 'Send to Kroger')[0].parentElement!
    expect(labels(row)).toEqual(['Send to Kroger', 'Organize', 'Clear checked. Removes 1 item that is checked'])
    expect(style(row)).toMatchObject({ flexWrap: 'wrap' })
    // With the largest text a button is as wide as the row at most, and its words wrap.
    expect(style(all(host, 'Send to Kroger')[0])).toMatchObject({ maxWidth: '100%', minHeight: 44 })
    expect(style(all(host, 'Send to Kroger')[0].querySelector('span')!)).toMatchObject({ flexShrink: 1 })
    for (const button of all(host, 'Clear checked. Removes 1 item that is checked')) {
      expect(style(button)).toMatchObject({ maxWidth: '100%' })
      expect(style(button.querySelector('span')!)).toMatchObject({ flexShrink: 1 })
    }
    await press(host, 'Send to Kroger')
    expect(state.log).toEqual(['push:/grocery/kroger-send'])
    // Still there while typing: "Organize" gives way to the keyboard, sending does not.
    await act(async () => state.keyboard.keyboardWillShow!())
    expect(all(host, 'Send to Kroger')).toHaveLength(1)
  })

  it('puts what "Clear checked" removed on a line of its own, so that it moves no button (also while typing)', async () => {
    const host = open()
    await act(async () => state.keyboard.keyboardWillShow!())
    await press(host, 'Clear checked. Removes 1 item that is checked')
    await act(async () => state.alerts[0].buttons.find((b) => b.text === 'Remove')!.onPress!())
    const row = all(host, 'Send to Kroger')[0].parentElement!
    expect(style(row.lastElementChild!)).toMatchObject({ width: '100%' })
    expect(row.lastElementChild!.textContent).toBe('Removed 1 item')
  })

  it('has that row for "Send to Kroger" alone, on an empty list', () => {
    state.list = list({ items: [] })
    expect(labels(all(open(), 'Send to Kroger')[0].parentElement!)).toEqual(['Send to Kroger'])
  })

  it.each([
    ['with the Labs switch off', { kroger: false }],
    ['on a to-do list', { list: list({ list_type: 'todo' }) }],
  ])('has no "Send to Kroger" %s', (_name, change) => {
    Object.assign(state, change)
    expect(all(open(), 'Send to Kroger')).toHaveLength(0)
  })

  it('"More" offers the type and Delete, Delete marked as the destructive one', async () => {
    const host = open()
    await press(host, 'More')
    expect(state.sheets.map((s) => s.options)).toEqual([
      { title: LONG, options: ['List type: Shopping', 'Delete list', 'Cancel'], cancelButtonIndex: 2, destructiveButtonIndex: 1, anchor: undefined },
    ])
    await act(async () => state.sheets[0].pick(2))
    await settle()
    expect(state.log).toEqual([])
    await act(async () => state.sheets[0].pick(0))
    expect(state.log).toEqual(['alert:List type'])
  })

  it('"Delete list" from "More" keeps the PIN and then the question', async () => {
    state.pinSet = true
    const host = open()
    await press(host, 'More')
    await act(async () => state.sheets[0].pick(1))
    await settle()
    expect(state.log).toEqual(['pin:Delete list', 'alert:Delete List'])
  })

  it('points the menu of a narrow iPad window at the button (a popover)', async () => {
    state.isPad = true
    state.window = { width: 507, height: 1180, fontScale: 1 }
    await press(open(), 'More')
    expect(state.sheets[0].options.anchor).toBe(7)
  })

  it('asks in an alert on Android', async () => {
    state.os = 'android'
    await press(open(), 'More')
    expect(state.alerts.map((a) => [a.title, a.buttons.map((b) => [b.text, b.style])])).toEqual([
      [LONG, [['List type: Shopping', undefined], ['Delete list', 'destructive'], ['Cancel', 'cancel']]],
    ])
    await act(async () => state.alerts[0].buttons[0].onPress!())
    await act(async () => state.alerts[0].buttons[1].onPress!())
    await settle()
    expect(state.log.slice(1)).toEqual(['alert:List type', 'alert:Delete List'])
  })

  // iOS keeps the width of what was first put on the right of the bar, so nothing goes there before it is known what will.
  it.each([
    ['the list is loaded', { list: null }],
    ['the Kroger switch has been read', { kroger: undefined }],
  ])('puts nothing on the right until %s', (_name, change) => {
    Object.assign(state, change)
    for (const width of [402, 744, 1032]) {
      state.window = { width, height: 1376, fontScale: 1 }
      const host = open()
      expect(labels(bar(host, 'bar-right'))).toEqual([])
      expect(bar(host, 'bar-title').querySelector('[role="button"]')).not.toBeNull()
      document.body.innerHTML = ''
    }
  })
})

describe('where there is room', () => {
  it('a wide iPad window keeps the three buttons in the bar and none below it', () => {
    state.isPad = true
    state.window = { width: 1032, height: 1376, fontScale: 1 }
    const host = open()
    expect(labels(bar(host, 'bar-right'))).toEqual([type, 'Send to Kroger', 'Delete list'])
    expect(all(host, 'Send to Kroger')).toHaveLength(1)
    expect(all(host, 'More')).toHaveLength(0)
    // iOS centres the name: it leaves the buttons' room free on both sides.
    expect(style(all(host, name)[0])).toMatchObject({ maxWidth: 1032 - 2 * (330 + 56) })
  })

  it('has less to hold without "Send to Kroger", so a smaller iPad keeps its two buttons', () => {
    state.window = { width: 744, height: 1133, fontScale: 1 }
    state.kroger = false
    expect(labels(bar(open(), 'bar-right'))).toEqual([type, 'Delete list'])
    document.body.innerHTML = ''
    state.kroger = true
    expect(labels(bar(open(), 'bar-right'))).toEqual(['More'])
  })

  it('but not with text too large for it', () => {
    state.window = { width: 1032, height: 1376, fontScale: 2 }
    const host = open()
    expect(labels(bar(host, 'bar-right'))).toEqual(['More'])
    expect(all(host, 'Send to Kroger')).toHaveLength(1)
  })

  it('the pane of the Lists tab keeps its header, with the buttons on a further line when they do not fit', () => {
    const host = open({ embedded: true })
    expect(host.querySelector('[data-testid="bar"]')).toBeNull()
    expect(all(host, 'More')).toHaveLength(0)
    expect(all(host, 'Send to Kroger')).toHaveLength(1)
    const header = all(host, type)[0].parentElement!
    expect(labels(header)).toEqual([name, type, 'Send to Kroger', 'Delete list'])
    expect(style(header)).toMatchObject({ flexWrap: 'wrap' })
    expect(style(header.firstElementChild!)).toMatchObject({ flexGrow: 1, flexShrink: 1, flexBasis: 120 })
    // Its name keeps the full text growth and no width limit of the bar.
    const button = all(host, name)[0]
    expect(style(button).maxWidth).toBeUndefined()
    expect(button.querySelector('span')!.getAttribute('data-max-scale')).toBeNull()
  })
})
