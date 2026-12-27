// @vitest-environment jsdom
/**
 * The parts of a list with sections (#250), rendered: the heading, the row's one
 * button, the sheet that edits the sections and the one that moves an item. The
 * journey (integration/journeys/list-sections.test.tsx) runs them on a database.
 */
import { act, createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ListSection } from '../../lib/db/repos/types'
import type { ListItemRecord } from '../../lib/db/rows'
import type { SectionChange } from '../../hooks/mutations/useListMutations'
import { mount } from '../testing/mount'

const state = vi.hoisted(() => ({
  changes: [] as unknown[],
  /** Set: each change waits until the test settles it. */
  pending: null as null | ((err?: Error) => void)[],
  alerts: [] as { title: string; message: string; buttons?: { text: string; onPress?: () => void }[] }[],
  said: [] as string[],
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  const { createElement: h } = await import('react')
  return {
    ...reactNativeMock,
    Modal: ({ visible, supportedOrientations, children }: { visible?: boolean; supportedOrientations?: string[]; children?: ReactNode }) =>
      visible ? h('div', { 'data-orientations': supportedOrientations?.join(' ') }, children) : null,
    Alert: { alert: (title: string, message: string, buttons?: { text: string; onPress?: () => void }[]) => void state.alerts.push({ title, message, ...(buttons && { buttons }) }) },
    AccessibilityInfo: { announceForAccessibility: (text: string) => void state.said.push(text) },
  }
})
vi.mock('react-native-gesture-handler', async () => ({ Swipeable: (await import('../testing/rn-dom-mock')).reactNativeMock.View }))
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaView: (await import('../testing/rn-dom-mock')).reactNativeMock.View }))
vi.mock('@expo/vector-icons', async () => {
  const { createElement: h } = await import('react')
  return { Ionicons: (p: { name: string }) => h('i', { 'data-icon': p.name }) }
})
vi.mock('../../theme', () => ({ MIN_TAP_TARGET: 44, useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }) }))
vi.mock('../../hooks/usePresented', () => ({ usePresented: (v: boolean) => v }))
vi.mock('../../hooks/mutations/useListMutations', () => ({
  useToggleItem: () => ({ mutate: () => undefined }),
  useDeleteItem: () => ({ mutate: () => undefined }),
  useChangeSections: () => ({
    mutateAsync: ({ change }: { change: SectionChange }) => {
      state.changes.push(change)
      const pending = state.pending
      return pending ? new Promise<void>((resolve, reject) => pending.push((err) => (err ? reject(err) : resolve()))) : Promise.resolve()
    },
  }),
}))

const { ListItemRow } = await import('./ListItemRow')
const { MoveItemSheet } = await import('./MoveItemSheet')
const { SectionHeading } = await import('./SectionHeading')
const { SectionsSheet } = await import('./SectionsSheet')

const LONG = 'Things for the birthday party at the lake that we must not forget'
const section = (id: string, name: string, sort_order = 0): ListSection => ({ id, list_id: 'l1', name, sort_order })
const item = (id: string, text: string, section_id: string | null, sort_order = 0) =>
  ({ id, list_id: 'l1', text, checked: false, sort_order, is_section: false, section_id }) as ListItemRecord
const DAIRY = section('d', 'Dairy')
const PRODUCE = section('p', 'Produce', 1)
const ITEMS = [item('foil', 'Foil', null), item('milk', 'Milk', 'd', 1), item('eggs', 'Eggs', 'd', 2)]

const all = (host: HTMLElement, selector: string) => Array.from(host.querySelectorAll<HTMLElement>(selector))
const labelled = (host: HTMLElement, label: string) => all(host, '[aria-label]').find((e) => e.getAttribute('aria-label') === label)!
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as Record<string, number>
const click = (el: HTMLElement) => act(async () => el.click())
const type = (input: HTMLElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
/** Every button is 44 by 44 points or more, and has a name. */
function expectTargets(host: HTMLElement) {
  const buttons = all(host, '[role="button"], [role="radio"]')
  expect(buttons.length).toBeGreaterThan(0)
  for (const b of buttons) {
    const s = style(b)
    expect(b.getAttribute('aria-label')).toBeTruthy()
    expect(s.height ?? s.minHeight, b.getAttribute('aria-label')!).toBeGreaterThanOrEqual(44)
    // A button without a fixed width is stretched, or has text and padding.
    expect(s.width ?? s.minWidth ?? 44).toBeGreaterThanOrEqual(44)
  }
}

beforeEach(() => Object.assign(state, { changes: [], pending: null, alerts: [], said: [] }))

describe('the heading of a section', () => {
  it('is a heading for VoiceOver, larger than the items, with one button that adds into it; a long name takes two lines', async () => {
    const added: string[] = []
    const { host } = mount(createElement(SectionHeading, { section: section('d', LONG), onAdd: (id) => added.push(id) }))
    const heading = all(host, '[role="header"]')
    expect(heading.map((h) => h.textContent)).toEqual([LONG])
    expect(style(heading[0])).toMatchObject({ flex: 1, fontSize: 22, fontWeight: '700' })
    expect(all(host, '[role="button"]').map((b) => b.getAttribute('aria-label'))).toEqual([`Add item to ${LONG}`])
    await click(labelled(host, `Add item to ${LONG}`))
    expect(added).toEqual(['d'])
    expectTargets(host)
  })
})

describe('the row of an item', () => {
  const buttons = (props: object) => {
    const { host } = mount(createElement(ListItemRow, { item: ITEMS[1], listId: 'l1', index: 1, isFirst: false, isLast: false, ...props }))
    return { host, labels: all(host, '[role="button"]').map((b) => b.getAttribute('aria-label')) }
  }

  it('has the two arrows in a plain list, and one button in a list with sections', async () => {
    expect(buttons({ onMove: () => undefined }).labels).toEqual(['Move up', 'Move down'])
    const opened: string[] = []
    const { host, labels } = buttons({ onMore: (id: string) => opened.push(id) })
    expect(labels).toEqual(['Move Milk'])
    await click(labelled(host, 'Move Milk'))
    expect(opened).toEqual(['milk'])
    expectTargets(host)
  })
})

describe('the sheet that edits the sections', () => {
  const sheet = (over: object = {}) => {
    const closed = vi.fn()
    const props = { visible: true, listId: 'l1', sections: [DAIRY, PRODUCE], items: ITEMS, onClose: closed, ...over }
    const m = mount(createElement(SectionsSheet, props))
    return { ...m, closed, show: (next: object) => m.rerender(createElement(SectionsSheet, { ...props, ...next })) }
  }
  const newName = (host: HTMLElement) => labelled(host, 'New section name') as HTMLInputElement

  it('a double tap, the return key and Done while the first add is being saved add one section', async () => {
    state.pending = []
    const { host } = sheet()
    await type(newName(host), ' Frozen ')
    await act(async () => {
      labelled(host, 'Add section').click()
      labelled(host, 'Add section').click()
    })
    await act(async () => void newName(host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await click(labelled(host, 'Done'))
    expect(state.changes).toEqual([{ type: 'add', name: 'Frozen' }])
    await act(async () => state.pending![0]())
    expect(newName(host).value).toBe('')
  })

  it('a section that cannot be saved is reported and what was typed stays', async () => {
    state.pending = []
    const { host } = sheet()
    await type(newName(host), 'Frozen')
    await click(labelled(host, 'Add section'))
    await act(async () => state.pending![0](new Error('disk full')))
    expect(state.alerts).toEqual([{ title: 'Could not add the section', message: 'disk full' }])
    expect(newName(host).value).toBe('Frozen')
  })

  it('a new name that cannot be saved is reported and what was typed stays', async () => {
    state.pending = []
    const { host } = sheet()
    const dairy = labelled(host, 'Name of section Dairy') as HTMLInputElement
    await type(dairy, 'Cold things')
    await act(async () => void dairy.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    await act(async () => state.pending![0](new Error('disk full')))
    expect(state.alerts).toEqual([{ title: 'Could not rename the section', message: 'disk full' }])
    expect(dairy.value).toBe('Cold things')
    // Done tries it once more.
    await click(labelled(host, 'Done'))
    expect(state.changes).toHaveLength(2)
  })

  it('a section that could not be deleted can still be renamed', async () => {
    state.pending = []
    const { host } = sheet()
    await click(labelled(host, 'Delete section Dairy'))
    await act(async () => state.alerts[0].buttons!.find((b) => b.text === 'Delete')!.onPress!())
    await act(async () => state.pending![0](new Error('disk full')))
    await type(labelled(host, 'Name of section Dairy'), 'Cold things')
    await click(labelled(host, 'Done'))
    expect(state.changes).toEqual([{ type: 'remove', id: 'd' }, { type: 'rename', id: 'd', name: 'Cold things' }])
  })

  it('Done saves a name still being typed; an untouched or blank one is not written', async () => {
    const { host, closed } = sheet()
    await type(labelled(host, 'Name of section Dairy'), 'Cold things')
    await type(labelled(host, 'Name of section Produce'), '   ')
    await click(labelled(host, 'Done'))
    expect(state.changes).toEqual([{ type: 'rename', id: 'd', name: 'Cold things' }])
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('leaving a name saves it, and a name typed back as it was is not written', async () => {
    const { host } = sheet()
    const dairy = labelled(host, 'Name of section Dairy')
    await type(dairy, 'Dairyy')
    await type(dairy, 'Dairy')
    await act(async () => void dairy.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    expect(state.changes).toEqual([])
    await type(dairy, 'Cold things')
    await act(async () => void dairy.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    expect(state.changes).toEqual([{ type: 'rename', id: 'd', name: 'Cold things' }])
  })

  it('starts empty when it is opened again', async () => {
    const { host, show } = sheet()
    await type(labelled(host, 'Name of section Dairy'), 'Half')
    show({ visible: false })
    show({ visible: true })
    expect((labelled(host, 'Name of section Dairy') as HTMLInputElement).value).toBe('Dairy')
  })

  it('the first section cannot move up, the last not down; every button is large enough and named', async () => {
    const { host } = sheet()
    const disabled = all(host, '[aria-disabled="true"]').map((b) => b.getAttribute('aria-label'))
    expect(disabled).toEqual(['Add section', 'Move section Dairy up', 'Move section Produce down'])
    await click(labelled(host, 'Move section Produce up'))
    expect(state.changes).toEqual([{ type: 'shift', id: 'p', direction: 'up' }])
    expectTargets(host)
  })

  it('explains itself while there is no section', () => {
    const hint = 'Items without a section stay at the top.'
    expect(sheet({ sections: [] }).host.textContent).toContain(hint)
    expect(sheet().host.textContent).not.toContain(hint)
  })
})

it('both sheets open on a phone on its side', () => {
  const sheets = [
    createElement(SectionsSheet, { visible: true, listId: 'l1', sections: [DAIRY], items: ITEMS, onClose: vi.fn() }),
    createElement(MoveItemSheet, { item: ITEMS[1], sections: [DAIRY], items: ITEMS, onShift: vi.fn(), onPick: vi.fn(), onClose: vi.fn() }),
  ]
  for (const s of sheets) expect(mount(s).host.querySelector('[data-orientations]')!.getAttribute('data-orientations')).toBe('portrait landscape')
})

describe('the sheet that moves an item', () => {
  const props = { item: ITEMS[1] as ListItemRecord | null, sections: [DAIRY, PRODUCE], items: ITEMS, onShift: vi.fn(), onPick: vi.fn(), onClose: vi.fn() }

  it('marks the section the item is in, also for an item whose section is gone, and picks another', async () => {
    const chosen = (host: HTMLElement) => all(host, '[aria-checked="true"]').map((r) => r.getAttribute('aria-label'))
    const { host } = mount(createElement(MoveItemSheet, props))
    expect(all(host, '[role="radio"]').map((r) => r.getAttribute('aria-label'))).toEqual(['No section', 'Dairy', 'Produce'])
    expect(chosen(host)).toEqual(['Dairy'])
    await click(labelled(host, 'Produce'))
    expect(props.onPick).toHaveBeenCalledWith(PRODUCE)
    expectTargets(host)
    const lost = item('lost', 'Lost', 'gone', 3)
    expect(chosen(mount(createElement(MoveItemSheet, { ...props, item: lost, items: [...ITEMS, lost] })).host)).toEqual(['No section'])
  })

  it('says the new place after a move, and nothing when another item is opened', () => {
    const { rerender } = mount(createElement(MoveItemSheet, props))
    const swapped = [ITEMS[0], ITEMS[2], ITEMS[1]]
    rerender(createElement(MoveItemSheet, { ...props, items: swapped }))
    expect(state.said).toEqual(['2 of 2 in Dairy'])
    rerender(createElement(MoveItemSheet, { ...props, items: swapped, item: ITEMS[0] }))
    rerender(createElement(MoveItemSheet, { ...props, items: swapped, item: null }))
    expect(state.said).toEqual(['2 of 2 in Dairy'])
  })
})
