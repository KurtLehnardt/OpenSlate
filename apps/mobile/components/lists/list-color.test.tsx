// @vitest-environment jsdom
/**
 * A list's colour (#249), rendered: the swatch row shared with events, the
 * create/edit dialog, the card, the list's header and the shopping list chips.
 * A list without a colour is drawn as before.
 */
import { act, createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INK_DARK, INK_LIGHT } from '../../theme/color-math'
import { EVENT_COLOR_OPTIONS } from '../../lib/event-colors'
import { byTestId, mount } from '../testing/mount'

const INDIGO = EVENT_COLOR_OPTIONS[0].value
const AMBER = EVENT_COLOR_OPTIONS[4].value
const TEAL = EVENT_COLOR_OPTIONS[9].value

const state = vi.hoisted(() => ({
  list: null as null | Record<string, unknown>,
  lists: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
  updateFails: false,
  updateFindsNoRow: false,
  alerts: [] as string[],
  header: null as null | { headerTitle: () => ReactNode },
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  return {
    ...reactNativeMock,
    // The two props of the dialog that only matter on a device, kept where a test can read them.
    Modal: ({ visible, supportedOrientations, children }: { visible?: boolean; supportedOrientations?: string[]; children?: ReactNode }) =>
      visible ? h('div', { 'data-orientations': supportedOrientations?.join(' ') }, children) : null,
    ScrollView: ({ keyboardShouldPersistTaps, ...p }: { keyboardShouldPersistTaps?: string; children?: ReactNode }) =>
      h('div', { 'data-persist-taps': keyboardShouldPersistTaps }, h(reactNativeMock.ScrollView, p)),
    FlatList: () => null,
    RefreshControl: () => null,
    ActivityIndicator: () => null,
    KeyboardAvoidingView: ({ children, style }: { children?: ReactNode; style?: unknown }) => h(reactNativeMock.View, { style } as never, children),
    Keyboard: { metrics: () => undefined, addListener: () => ({ remove: () => undefined }), dismiss: () => undefined },
    useWindowDimensions: () => ({ width: 1024, height: 768 }),
    Alert: { alert: (title: string) => void state.alerts.push(title) },
  }
})
vi.mock('@expo/vector-icons', async () => {
  const { createElement: h } = await import('react')
  const icon = (p: { name: string; color: string }) => h('i', { 'data-icon': p.name, 'data-color': p.color })
  return { Ionicons: icon, MaterialCommunityIcons: icon }
})
vi.mock('../../theme', async () => {
  const math = await import('../../theme/color-math')
  return {
    readableOnLoose: math.readableOnLoose,
    MIN_TAP_TARGET: 44,
    spacing: { xs: 4, sm: 8, md: 12, lg: 16 },
    useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent', isDark: false }),
  }
})
vi.mock('expo-router', () => ({
  Stack: { Screen: ({ options }: { options: { headerTitle: () => ReactNode } }) => ((state.header = options), null) },
  useNavigation: () => ({ addListener: () => () => undefined }), useRouter: () => ({ push: () => undefined }),
}))
vi.mock('react-native-safe-area-context', async () => {
  const { createElement: h } = await import('react')
  return {
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaView: ({ children }: { children?: ReactNode }) => h('div', null, children),
  }
})
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../hooks/useKrogerLabs', () => ({ useKrogerLabs: () => false }))
vi.mock('../../lib/delete-guard', () => ({ confirmDelete: async () => undefined }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ household: { id: 'h1', settings: {} } }) }))
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined, isLoading: false, isError: false }) }))
vi.mock('../../hooks/queries/useListsQuery', () => ({
  useListsQuery: () => ({ data: state.lists, isLoading: false }),
  useListDetailQuery: () => ({ data: state.list, isLoading: false, refetch: () => undefined }),
}))
vi.mock('../../hooks/mutations/useWeekToList', () => ({ useAddWeekToList: () => ({ isPending: false }) }))
vi.mock('../../hooks/mutations/useListMutations', () => {
  const idle = { isPending: false, mutate: () => undefined, mutateAsync: async () => undefined }
  return {
    useAddItem: () => idle,
    useChangeSections: () => idle,
    useClearChecked: () => idle,
    useOrganizeList: () => idle,
    useOrganizePreview: () => idle,
    useCreateList: () => idle,
    useDeleteList: () => idle,
    useUpdateList: () => ({
      ...idle,
      mutateAsync: async (input: Record<string, unknown>) => {
        if (state.updateFails) throw new Error('disk full')
        state.updates.push(input)
        return state.updateFindsNoRow ? null : undefined
      },
    }),
  }
})
vi.mock('./ListItemRow', () => ({ ListItemRow: () => null }))
vi.mock('../meals/PlanOptionsPanel', () => ({ ToggleRow: () => null }))

const { ColorSwatchRow } = await import('../ui/ColorSwatchRow')
const { EventColorRow } = await import('../events/EventColorRow')
const { ListFormModal } = await import('./ListFormModal')
const { ListCard } = await import('./ListCard')
const { ListDetail } = await import('./ListDetail')
const { AddToListSheet } = await import('./AddToListSheet')
const { PlanShoppingSummary } = await import('../meals/PlanShoppingSummary')

const list = (color: string | null | undefined, over: Record<string, unknown> = {}) => ({
  id: 'l1',
  household_id: 'h1',
  name: 'Groceries',
  list_type: 'shopping',
  color,
  items: [],
  totalCount: 0,
  checkedCount: 0,
  ...over,
})

const all = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector))
const labelled = (root: ParentNode, label: string) => all(root, '[aria-label]').find((e) => e.getAttribute('aria-label') === label)
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, unknown>
const click = async (el: HTMLElement) => act(async () => el.click())
const type = async (input: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

beforeEach(() => {
  Object.assign(state, { list: list(null), lists: [], updates: [], updateFails: false, updateFindsNoRow: false, alerts: [], header: null })
  document.body.innerHTML = ''
})

describe('the colour swatch row', () => {
  const row = (value: string | null, onChange: (c: string | null) => void = () => undefined, wrap = true) =>
    mount(createElement(ColorSwatchRow, { value, onChange, wrap, groupLabel: 'List color', none: { text: 'No color', label: 'No color' } }))
  const radios = (host: HTMLElement) => all(host, '[role="radio"]')
  const chosen = (host: HTMLElement) => radios(host).filter((r) => r.getAttribute('aria-selected') === 'true')

  it('offers no colour first and then every palette colour, each named, at 44 points', () => {
    const { host } = row(null)
    expect(radios(host).map((r) => r.getAttribute('aria-label'))).toEqual(['No color', ...EVENT_COLOR_OPTIONS.map((o) => `Color ${o.name}`)])
    for (const r of radios(host)) {
      expect(style(r).minHeight).toBe(44)
      expect(style(r).minWidth).toBe(44)
    }
    expect(labelled(host, 'List color')!.getAttribute('role')).toBe('radiogroup')
  })

  it('says which one is selected, also without colour vision (a checkmark in readable ink)', () => {
    const none = row(null)
    expect(chosen(none.host).map((r) => r.getAttribute('aria-label'))).toEqual(['No color'])
    expect(chosen(none.host)[0].getAttribute('aria-checked')).toBe('true')
    none.unmount()

    const amber = row(AMBER)
    expect(chosen(amber.host).map((r) => r.getAttribute('aria-label'))).toEqual(['Color Amber'])
    expect(chosen(amber.host)[0].querySelector('i')!.getAttribute('data-color')).toBe(INK_DARK)
    expect(radios(amber.host)[0].getAttribute('aria-selected')).toBe('false')
  })

  it('reports the tapped colour, and null for no colour', async () => {
    const picked: (string | null)[] = []
    const { host } = row(AMBER, (c) => picked.push(c))
    await click(labelled(host, 'Color Teal')!)
    await click(labelled(host, 'No color')!)
    expect(picked).toEqual([TEAL, null])
  })

  it('keeps a stored colour from outside the palette as an extra selected swatch', () => {
    const { host } = row('#336699')
    expect(chosen(host).map((r) => r.getAttribute('aria-label'))).toEqual(['Color Custom color'])
    expect(radios(host)).toHaveLength(EVENT_COLOR_OPTIONS.length + 2)
  })

  it('treats a stored value that is no colour as no colour', () => {
    const { host } = row('tomato')
    expect(chosen(host).map((r) => r.getAttribute('aria-label'))).toEqual(['No color'])
    expect(radios(host)).toHaveLength(EVENT_COLOR_OPTIONS.length + 1)
  })

  it('is what the event form draws, with the member colour as the first choice', () => {
    const { host } = mount(createElement(EventColorRow, { value: null, onChange: () => undefined, defaultColor: TEAL }))
    expect(labelled(host, 'Event color, choose member color or one color')).toBeTruthy()
    const member = labelled(host, 'Use member color')!
    expect(member.getAttribute('aria-selected')).toBe('true')
    expect(member.textContent).toBe('Member')
    expect(member.getAttribute('data-hint')).toBe('The event is drawn in the color of the member it is assigned to')
    expect(style(member.firstElementChild!).backgroundColor).toBe(TEAL)
    expect(radios(host)).toHaveLength(EVENT_COLOR_OPTIONS.length + 1)
  })
})

describe('the list dialog', () => {
  const dialog = (name: string, color: string | null) => {
    const calls = { colors: [] as (string | null)[], submit: 0 }
    const m = mount(
      createElement(ListFormModal, {
        visible: true,
        title: 'Edit list',
        name,
        onChangeName: () => undefined,
        color,
        onChangeColor: (c: string | null) => calls.colors.push(c),
        submitText: 'Save',
        submitLabel: 'Save list',
        onSubmit: () => void calls.submit++,
        onCancel: () => undefined,
      })
    )
    return { ...m, calls }
  }

  it('has the name and the colour row, with every swatch in view (wrapping, no sideways scroll)', async () => {
    const d = dialog('Food', INDIGO)
    expect(labelled(d.host, 'List name')).toHaveProperty('value', 'Food')
    expect(labelled(d.host, 'Color Indigo')!.getAttribute('aria-selected')).toBe('true')
    expect(style(labelled(d.host, 'List color')!).flexWrap).toBe('wrap')
    await click(labelled(d.host, 'No color')!)
    await click(labelled(d.host, 'Save list')!)
    expect(d.calls).toEqual({ colors: [null], submit: 1 })
  })

  it('works with the keyboard up and in landscape: one tap picks a colour', () => {
    const { host } = dialog('Food', null)
    expect(labelled(host, 'List color')!.closest('[data-persist-taps]')!.getAttribute('data-persist-taps')).toBe('handled')
    expect(host.querySelector('[data-orientations]')!.getAttribute('data-orientations')!.split(' ')).toContain('landscape')
  })

  it('scrolls as a whole, so nothing is fixed between the keyboard and the fields', () => {
    const { host } = dialog('Food', null)
    const scroll = labelled(host, 'List color')!.closest('[data-persist-taps]')!
    for (const inside of [labelled(host, 'List name')!, labelled(host, 'Cancel')!, labelled(host, 'Save list')!]) {
      expect(scroll.contains(inside)).toBe(true)
    }
    expect(scroll.textContent).toContain('Edit list')
    // The keyboard view sets its own bottom padding, so the gap to the keyboard is on the view inside it.
    const gap = all(host, '[data-testid="list-dialog-space"]')[0]
    expect(style(gap).paddingVertical).toBe(16)
    expect(style(gap.parentElement!).paddingVertical).toBeUndefined()
    // Very large text: the buttons go onto two lines instead of leaving the card.
    expect(style(labelled(host, 'Save list')!.parentElement!).flexWrap).toBe('wrap')
  })

  it('cannot save without a name', async () => {
    const d = dialog('  ', null)
    expect(labelled(d.host, 'Save list')!.getAttribute('aria-disabled')).toBe('true')
  })
})

describe('the list card', () => {
  const card = (color: string | null | undefined) => mount(createElement(ListCard, { list: list(color) as never }))
  const tile = (host: HTMLElement) => byTestId(host, 'list-color-tile')

  it('a coloured list has a 44 point tile with its type icon in readable ink, and VoiceOver names the colour', () => {
    for (const [color, ink, name] of [
      [INDIGO, INK_LIGHT, 'Indigo'],
      [AMBER, INK_DARK, 'Amber'],
    ]) {
      const { host, unmount } = card(color)
      expect(style(tile(host)!)).toMatchObject({ backgroundColor: color, width: 44, height: 44 })
      const icons = all(host, 'i[data-icon="cart-outline"]')
      // The type icon moves into the tile: it is not drawn twice.
      expect(icons).toHaveLength(1)
      expect(tile(host)!.contains(icons[0])).toBe(true)
      expect(icons[0].getAttribute('data-color')).toBe(ink)
      expect(host.textContent).toContain('Groceries')
      expect(labelled(host, `Groceries, Shopping list, No items, ${name} color`)).toBeTruthy()
      unmount()
    }
  })

  it('a list with no colour, or with a value that is no colour, looks as before', () => {
    const plain = card(null)
    const before = plain.host.innerHTML
    expect(tile(plain.host)).toBeNull()
    expect(labelled(plain.host, 'Groceries, Shopping list, No items')).toBeTruthy()
    expect(all(plain.host, 'i[data-icon="cart-outline"]').map((i) => i.getAttribute('data-color'))).toEqual(['textSecondary'])
    plain.unmount()
    for (const value of [undefined, 'tomato', '#FFF']) {
      const other = card(value)
      expect(other.host.innerHTML, String(value)).toBe(before)
      other.unmount()
    }
  })

  it('a colour from outside the palette is drawn and called custom', () => {
    const { host } = card('#336699')
    expect(style(tile(host)!).backgroundColor).toBe('#336699')
    expect(labelled(host, 'Groceries, Shopping list, No items, Custom color')).toBeTruthy()
  })
})

describe('the list header', () => {
  const pill = (host: ParentNode) => host.querySelector<HTMLElement>('[data-testid="list-color-pill"]')
  const pane = () => mount(createElement(ListDetail, { id: 'l1', embedded: true }))
  const title = (host: ParentNode, color = '') => labelled(host, `List name: Groceries${color}. Tap to edit`)!

  it('in the pane: the name stands on the colour in readable ink, and VoiceOver names the colour', () => {
    state.list = list(AMBER)
    const { host } = pane()
    expect(style(pill(host)!).backgroundColor).toBe(AMBER)
    expect(pill(host)!.textContent).toBe('Groceries')
    expect(style(pill(host)!.firstElementChild!).color).toBe(INK_DARK)
    expect(style(title(host, ', Amber color')).minHeight).toBe(44)
  })

  it('on the pushed screen: the stack header title has the same pill, with a 44 point target', () => {
    state.list = list(INDIGO)
    mount(createElement(ListDetail, { id: 'l1' }))
    const header = mount(createElement('div', null, state.header!.headerTitle()))
    expect(style(pill(header.host)!).backgroundColor).toBe(INDIGO)
    expect(style(pill(header.host)!.firstElementChild!).color).toBe(INK_LIGHT)
    expect(style(title(header.host, ', Indigo color')).minHeight).toBe(44)
    expect(style(title(header.host, ', Indigo color')).minWidth).toBe(44)
  })

  it('with no colour the name is plain text in the theme colour, as before', () => {
    const { host } = pane()
    expect(pill(host)).toBeNull()
    expect(style(title(host).firstElementChild!).color).toBe('textPrimary')
    expect(title(host).firstElementChild!.textContent).toBe('Groceries')
  })

  it('tapping the name opens the dialog with the stored name and colour; only the change is saved', async () => {
    state.list = list(AMBER)
    const { host } = pane()
    expect(labelled(host, 'List name')).toBeUndefined()
    await click(title(host, ', Amber color'))
    expect(labelled(host, 'List name')).toHaveProperty('value', 'Groceries')
    expect(labelled(host, 'Color Amber')!.getAttribute('aria-selected')).toBe('true')

    await click(labelled(host, 'Color Teal')!)
    expect(state.updates).toEqual([])
    await click(labelled(host, 'Save list')!)
    expect(state.updates).toEqual([{ id: 'l1', color: TEAL }])
    expect(labelled(host, 'List name')).toBeUndefined()
  })

  it('return saves a new name; Cancel and an unchanged Save write nothing', async () => {
    const { host } = pane()
    await click(title(host))
    await click(labelled(host, 'Color Teal')!)
    await click(labelled(host, 'Cancel')!)
    expect(labelled(host, 'List name')).toBeUndefined()
    await click(title(host))
    expect(labelled(host, 'No color')!.getAttribute('aria-selected')).toBe('true')
    await click(labelled(host, 'Save list')!)
    expect(state.updates).toEqual([])

    await click(title(host))
    const name = labelled(host, 'List name') as HTMLInputElement
    await type(name, ' Food ')
    await act(async () => void name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(state.updates).toEqual([{ id: 'l1', name: 'Food' }])
  })

  it('a list deleted just before the write, still on screen, is reported too', async () => {
    state.updateFindsNoRow = true
    const { host } = pane()
    await click(title(host))
    await click(labelled(host, 'Color Teal')!)
    await click(labelled(host, 'Save list')!)
    expect(state.alerts).toEqual(['The list no longer exists'])
    expect(labelled(host, 'List name')).toBeUndefined()
  })

  it('a failed save says so and keeps the dialog with what was chosen', async () => {
    state.updateFails = true
    const { host } = pane()
    await click(title(host))
    await click(labelled(host, 'Color Teal')!)
    await click(labelled(host, 'Save list')!)
    expect(state.alerts).toEqual(['Could not save the list'])
    expect(labelled(host, 'Color Teal')!.getAttribute('aria-selected')).toBe('true')
  })
})

describe('shopping list chips', () => {
  const lists = [list(TEAL), list(null, { id: 'l2', name: 'Hardware' })]
  const check = (host: HTMLElement) => {
    const coloured = labelled(host, 'Shopping list Groceries, Teal color')!
    const plain = labelled(host, 'Shopping list Hardware')!
    const dot = coloured.querySelector<HTMLElement>('[data-testid="list-color-dot"]')!
    expect(style(dot).backgroundColor).toBe(TEAL)
    expect(plain.querySelector('[data-testid="list-color-dot"]')).toBeNull()
    expect(coloured.textContent).toBe('Groceries')
    // A long name wraps inside the chip instead of making it wider than the sheet.
    expect(style(coloured).maxWidth).toBe('100%')
    expect(style(coloured.lastElementChild!).flexShrink).toBe(1)
  }

  it('in the Add to list sheet, a coloured list has a dot and VoiceOver names the colour', () => {
    state.lists = lists
    const { host } = mount(
      createElement(AddToListSheet, {
        visible: true,
        onClose: () => undefined,
        title: 'Add missing to list',
        subject: 'the recipe',
        queryKey: ['x'],
        load: async () => ({ ok: true as const, rows: [], pantrySkipped: 0, stapleSkipped: 0, onListSkipped: 0 }),
        emptyMessage: () => null,
        onAdded: () => undefined,
      })
    )
    check(host)
  })

  it('in Plan my week too', () => {
    const { host } = mount(
      createElement(PlanShoppingSummary, {
        options: { calendar: false, groceries: true, listId: 'l1', includeExisting: false } as never,
        onChange: () => undefined,
        lists,
        preview: { additions: [], shortfalls: [], unparseable: [], headings: [], stapleCount: 0, error: null } as never,
        busy: true,
      })
    )
    check(host)
  })
})
