// @vitest-environment jsdom
/**
 * Several dishes per meal (#308), rendered: the meal sheet's dish rows and buttons, the confirmations before a
 * removal, rename, the per-dish diet warning, and the grid cell (three lines or one with a count, the diet badge and
 * the VoiceOver sentence). docs/specs/meal-planner-depth.md 10.1, 10.2 and 10.5.
 * Meals for some members (#309): the sheet's "For" chips, and the cell's avatars, sentence and filtered-out state.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'
import type { DishView } from '../../lib/meal-sheet'

const state = vi.hoisted(() => ({
  alerts: [] as { title: string; message?: string; buttons?: { text: string; style?: string; onPress?: () => void }[] }[],
  breakpoint: 'regular' as string,
  announced: [] as string[],
  os: 'ios' as string,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    AccessibilityInfo: { ...reactNativeMock.AccessibilityInfo, announceForAccessibility: (m: string) => void state.announced.push(m) },
    Platform: {
      get OS() {
        return state.os
      },
    },
    Alert: {
      alert: (title: string, message?: string, buttons?: { text: string; style?: string; onPress?: () => void }[]) =>
        state.alerts.push({ title, message, buttons }),
    },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent' }),
  withAlpha: (c: string) => c,
  readableOnLoose: (_c: string, fallback: string) => fallback,
  MIN_TAP_TARGET: 44,
}))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1000, breakpoint: state.breakpoint }) }))

const { MealSheet, makeMealSheetStyles } = await import('./MealSheet')
const { MealCell } = await import('./MealCell')

const DISHES: DishView[] = [
  { id: 'm1', title: 'Tacos', recipeId: 'tacos', problem: null },
  { id: 'd2', title: 'Rice', recipeId: null, problem: null },
  { id: 'd3', title: 'Satay sauce', recipeId: 'satay', problem: 'Possibly contains peanut' },
]

const MEMBERS = [
  { id: 'ann', name: 'Ann', color: 'memberRed' },
  { id: 'bo', name: 'Bo', color: 'memberGreen' },
  { id: 'cy', name: 'Cy', color: 'memberBlue' },
]

const all = (host: HTMLElement, role: string) => Array.from(host.querySelectorAll<HTMLElement>(`[role="${role}"]`))
const byLabel = (host: HTMLElement, label: string) => {
  const el = host.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (!el) throw new Error(`nothing labelled "${label}"; have: ${Array.from(host.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))}`)
  return el
}
const disabled = (el: HTMLElement) => el.getAttribute('aria-disabled') === 'true'

function sheet(over: Partial<Parameters<typeof MealSheet>[0]> = {}) {
  const calls = {
    members: [] as string[][],
    close: 0,
    add: 0,
    removeMeal: 0,
    open: [] as string[],
    reorder: [] as string[][],
    remove: [] as [string, boolean][],
    rename: [] as [string, string][],
  }
  const m = mount(
    createElement(MealSheet, {
      categoryName: 'Supper',
      categoryColor: 'mealRaspberry',
      categoryTint: 'mealRaspberryTint',
      dayLabel: 'Tuesday 22 December',
      dishes: DISHES,
      onClose: () => void calls.close++,
      onOpenRecipe: (id: string) => void calls.open.push(id),
      onAddDish: () => void calls.add++,
      onRename: async (id: string, title: string) => {
        calls.rename.push([id, title])
        return true
      },
      onReorder: (ids: string[]) => void calls.reorder.push(ids),
      onRemoveDish: (id: string, confirmedLast: boolean) => void calls.remove.push([id, confirmedLast]),
      onRemoveMeal: () => void calls.removeMeal++,
      members: MEMBERS,
      memberIds: [],
      onSetMembers: (ids: string[]) => void calls.members.push(ids),
      ...over,
    })
  )
  return { ...m, calls }
}

beforeEach(() => {
  state.alerts = []
  state.breakpoint = 'regular'
  state.announced = []
  state.os = 'ios'
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('the meal sheet', () => {
  it('is headed with the category name and the day, and lists every dish with its buttons in reading order', () => {
    const { host } = sheet()
    expect(all(host, 'header').map((h) => h.textContent)).toEqual(['Supper · Tuesday 22 December', 'For'])
    const row = host.querySelector<HTMLElement>('[data-testid="dish-d2"]')!
    expect(Array.from(row.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))).toEqual([
      'Rename Rice',
      'Move Rice up',
      'Move Rice down',
      'Remove Rice',
    ])
    for (const title of ['Tacos', 'Rice', 'Satay sauce']) {
      for (const label of [`Rename ${title}`, `Move ${title} up`, `Move ${title} down`, `Remove ${title}`]) {
        expect(byLabel(host, label).getAttribute('role')).toBe('button')
      }
    }
    expect(byLabel(host, 'Add dish').getAttribute('role')).toBe('button')
    expect(byLabel(host, 'Remove meal').getAttribute('role')).toBe('button')
  })

  it('a linked dish opens its recipe; a typed one is plain text', () => {
    const { host, calls } = sheet()
    byLabel(host, 'Open the recipe for Satay sauce').click()
    expect(calls.open).toEqual(['satay'])
    expect(host.querySelector('[aria-label="Open the recipe for Rice"]')).toBeNull()
  })

  it("shows and reads the diet warning on the flagged dish's row only", () => {
    const { host } = sheet()
    const warning = byLabel(host, 'Warning: Satay sauce: Possibly contains peanut.')
    expect(host.querySelector('[data-testid="dish-d3"]')!.contains(warning)).toBe(true)
    expect(warning.textContent).toContain('Possibly contains peanut')
    expect(host.querySelectorAll('[aria-label^="Warning:"]')).toHaveLength(1)
  })

  it('reorders with Move up and Move down, which are disabled at the ends', () => {
    const { host, calls } = sheet()
    expect(disabled(byLabel(host, 'Move Tacos up'))).toBe(true)
    expect(disabled(byLabel(host, 'Move Satay sauce down'))).toBe(true)
    byLabel(host, 'Move Rice up').click()
    byLabel(host, 'Move Rice down').click()
    byLabel(host, 'Move Tacos up').click() // disabled: nothing
    expect(calls.reorder).toEqual([
      ['d2', 'm1', 'd3'],
      ['m1', 'd3', 'd2'],
    ])
  })

  it('removes a dish at once while others remain', () => {
    const { host, calls } = sheet()
    byLabel(host, 'Remove Rice').click()
    // Not confirmed as a last dish: the mutation re-reads the meal and refuses if it is the last one by then.
    expect(calls.remove).toEqual([['d2', false]])
    expect(state.alerts).toEqual([])
  })

  it('asks before removing the last dish, because that removes the meal', () => {
    const { host, calls } = sheet({ dishes: [DISHES[1]] })
    byLabel(host, 'Remove Rice').click()
    expect(calls.remove).toEqual([])
    expect(state.alerts).toHaveLength(1)
    expect(state.alerts[0].title).toBe('Remove this meal?')
    expect(state.alerts[0].message).toContain('Rice is the only dish')
    state.alerts[0].buttons!.find((b) => b.text === 'Cancel')!.onPress?.()
    expect(calls.remove).toEqual([])
    state.alerts[0].buttons!.find((b) => b.text === 'Remove meal')!.onPress!()
    expect(calls.remove).toEqual([['d2', true]])
  })

  it('"Remove meal" asks first', () => {
    const { host, calls } = sheet()
    byLabel(host, 'Remove meal').click()
    expect(calls.removeMeal).toBe(0)
    expect(state.alerts[0].message).toContain('all 3 dishes')
    const confirm = state.alerts[0].buttons!.find((b) => b.text === 'Remove meal')!
    expect(confirm.style).toBe('destructive')
    confirm.onPress!()
    expect(calls.removeMeal).toBe(1)
  })

  it('renames a dish in place, refusing a blank name with a message', async () => {
    const { host, calls, act } = sheet()
    act(() => byLabel(host, 'Rename Rice').click())
    const input = byLabel(host, 'New name for Rice') as HTMLInputElement
    expect(input.value).toBe('Rice')
    const type = (value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      act(() => {
        setter.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    type('   ')
    await act(async () => byLabel(host, 'Save the new name for Rice').click())
    expect(calls.rename).toEqual([])
    expect(host.textContent).toContain('A dish needs a name.')
    expect(state.announced).toEqual(['A dish needs a name.'])
    type('Brown rice')
    await act(async () => byLabel(host, 'Save the new name for Rice').click())
    expect(calls.rename).toEqual([['d2', 'Brown rice']])
    expect(host.querySelector('[aria-label="New name for Rice"]')).toBeNull()
  })

  it('"Add dish" opens the picker, and is disabled at eight dishes', () => {
    const { host, calls } = sheet()
    byLabel(host, 'Add dish').click()
    expect(calls.add).toBe(1)
    const eight = Array.from({ length: 8 }, (_, i): DishView => ({ id: `x${i}`, title: `Dish ${i}`, recipeId: null, problem: null }))
    document.body.innerHTML = ''
    const full = sheet({ dishes: eight })
    const add = byLabel(full.host, 'Add dish')
    expect(disabled(add)).toBe(true)
    add.click()
    expect(full.calls.add).toBe(0)
    expect(full.host.textContent).toContain('A meal can have at most 8 dishes.')
  })

  it('every control waits while a change is saved, and the error is shown', () => {
    const { host } = sheet({ busy: true, error: 'That dish is no longer in this meal.' })
    for (const label of ['Rename Rice', 'Move Rice up', 'Remove Rice', 'Add dish', 'Remove meal']) expect(disabled(byLabel(host, label))).toBe(true)
    expect(host.textContent).toContain('That dish is no longer in this meal.')
    // VoiceOver hears it too (accessibilityLiveRegion only speaks on Android).
    expect(state.announced).toEqual(['That dish is no longer in this meal.'])
  })

  it('every control is at least 44 by 44 points', () => {
    const styles = makeMealSheetStyles(new Proxy({}, { get: (_t, k) => String(k) }) as never) as Record<string, Record<string, unknown>>
    for (const name of ['action', 'wideButton']) {
      expect(styles[name].minWidth).toBeGreaterThanOrEqual(44)
      expect(styles[name].minHeight).toBeGreaterThanOrEqual(44)
    }
    for (const name of ['headerButton', 'dishTitleButton', 'renameInput']) expect(styles[name].minHeight).toBeGreaterThanOrEqual(44)
    expect(styles.chip.minWidth).toBeGreaterThanOrEqual(44)
    expect(styles.chip.minHeight).toBeGreaterThanOrEqual(44)
  })

  it('does not announce an error a second time on Android, where the live region already reads it', () => {
    state.os = 'android'
    const { host } = sheet({ error: 'That dish is no longer in this meal.' })
    expect(host.textContent).toContain('That dish is no longer in this meal.')
    expect(state.announced).toEqual([])
  })
})

describe('the meal sheet\'s "For" chips', () => {
  const selected = (el: HTMLElement) => el.getAttribute('aria-selected') === 'true'

  it('offer "Everyone" and one chip per active member, as labelled buttons with their selected state', () => {
    const { host } = sheet()
    const section = host.querySelector<HTMLElement>('[data-testid="meal-for"]')!
    expect(Array.from(section.querySelectorAll('[role="header"]')).map((h) => h.textContent)).toEqual(['For'])
    const chips = Array.from(section.querySelectorAll<HTMLElement>('[role="button"]'))
    expect(chips.map((c) => c.getAttribute('aria-label'))).toEqual(['For everyone', 'For Ann', 'For Bo', 'For Cy'])
    expect(chips.map(selected)).toEqual([true, false, false, false])
    expect(chips[0].getAttribute('data-hint')).toBe('This meal is for the whole family')
    expect(chips[2].getAttribute('data-hint')).toBe('Plans this meal for Bo')
  })

  it('sit after the dishes and "Add dish" and before "Remove meal" in reading order', () => {
    const { host } = sheet()
    const labels = Array.from(host.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))
    const at = (l: string) => labels.indexOf(l)
    expect(at('Remove Satay sauce')).toBeLessThan(at('Add dish'))
    expect(at('Add dish')).toBeLessThan(at('For everyone'))
    expect(at('For Cy')).toBeLessThan(at('Remove meal'))
  })

  it('select several members at once', () => {
    const { host, calls } = sheet({ memberIds: ['bo'] })
    expect(selected(byLabel(host, 'For everyone'))).toBe(false)
    expect(selected(byLabel(host, 'For Bo'))).toBe(true)
    expect(byLabel(host, 'For Bo').getAttribute('data-hint')).toBe('Takes Bo off this meal')
    expect(byLabel(host, 'For Ann').getAttribute('data-hint')).toBe('Adds Ann to this meal')
    byLabel(host, 'For Ann').click()
    expect(calls.members).toEqual([['bo', 'ann']])
  })

  it('"Everyone", or taking the last member off, makes it the whole family\'s meal again', () => {
    const { host, calls } = sheet({ memberIds: ['bo', 'cy'] })
    byLabel(host, 'For everyone').click()
    expect(calls.members).toEqual([[]])
    document.body.innerHTML = ''
    const one = sheet({ memberIds: ['bo'] })
    byLabel(one.host, 'For Bo').click()
    expect(one.calls.members).toEqual([[]])
  })

  it('"Everyone" on a meal for everyone saves nothing', () => {
    const { host, calls } = sheet()
    byLabel(host, 'For everyone').click()
    expect(calls.members).toEqual([])
  })

  it('a meal whose members were all removed reads as for everyone', () => {
    const { host } = sheet({ memberIds: ['gone'] })
    expect(selected(byLabel(host, 'For everyone'))).toBe(true)
    expect(host.querySelectorAll('[data-testid="meal-for"] [aria-selected="true"]')).toHaveLength(1)
  })

  it('wait while a change is saved', () => {
    const { host, calls } = sheet({ busy: true })
    for (const label of ['For everyone', 'For Ann']) expect(disabled(byLabel(host, label))).toBe(true)
    byLabel(host, 'For Ann').click()
    expect(calls.members).toEqual([])
  })

  it('keep a member the sheet cannot show (still in sync quarantine) when a member is added', () => {
    const { host, calls } = sheet({ memberIds: ['bo', 'newkid'] })
    byLabel(host, 'For Cy').click()
    expect(calls.members).toEqual([['bo', 'cy', 'newkid']])
  })

  it('say under them that the calendar event follows, only when the meal has one', () => {
    const note = "This meal has a calendar event. Changing who it is for changes the event's people too."
    const { host } = sheet({ hasCalendarEvent: true })
    expect(host.querySelector('[data-testid="meal-for"]')!.textContent).toContain(note)
    document.body.innerHTML = ''
    const none = sheet()
    expect(none.host.textContent).not.toContain(note)
  })

  it('are not shown in a household without members', () => {
    const { host } = sheet({ members: [] })
    expect(host.querySelector('[data-testid="meal-for"]')).toBeNull()
  })
})

describe('the grid cell', () => {
  const FIVE = [
    { id: 'a', title: 'Tacos', problem: null },
    { id: 'b', title: 'Rice', problem: null },
    { id: 'c', title: 'Beans', problem: null },
    { id: 'd', title: 'Satay sauce', problem: 'Possibly contains peanut' },
    { id: 'e', title: 'Salsa', problem: null },
  ]
  function cell(dishes?: typeof FIVE, over: Partial<Parameters<typeof MealCell>[0]> = {}) {
    const calls = { add: [] as string[], open: [] as string[] }
    const m = mount(
      createElement(MealCell, {
        dishes,
        ...over,
        date: '2026-12-22',
        dayLabel: 'Tuesday 22 December',
        mealType: 'dinner',
        categoryName: 'Supper',
        stripeColor: 'mealRaspberry',
        onAddMeal: (date: string, t: string) => void calls.add.push(`${date} ${t}`),
        onOpenMeal: (date: string, t: string) => void calls.open.push(`${date} ${t}`),
      })
    )
    return { ...m, calls, button: m.host.querySelector<HTMLElement>('[role="button"]')! }
  }
  const texts = (el: HTMLElement) => Array.from(el.querySelectorAll('span')).map((s) => s.textContent)

  it('lists up to three dishes and "+N more" on a regular-width screen', () => {
    const { button } = cell(FIVE)
    expect(texts(button)).toEqual(['Tacos', 'Rice', 'Beans', '+2 more', 'Check diet'])
  })

  it('shows the first dish and a count on a compact screen', () => {
    state.breakpoint = 'compact'
    const { button } = cell(FIVE)
    expect(texts(button)).toEqual(['Tacos', '+4', 'Check diet'])
  })

  it('shows the diet badge for an extra dish, and its warning ends the VoiceOver sentence', () => {
    const { button } = cell(FIVE)
    expect(button.getAttribute('aria-label')).toBe(
      'Supper, Tuesday 22 December: Tacos, Rice, Beans, Satay sauce and Salsa. Warning: Satay sauce: Possibly contains peanut.'
    )
    const clean = cell(FIVE.filter((d) => !d.problem))
    expect(texts(clean.button)).not.toContain('Check diet')
  })

  it('a meal for some members shows their avatars, up to three then "+N", and names them in its sentence', () => {
    const two = cell(FIVE.slice(0, 2), { members: MEMBERS.slice(0, 2) })
    const avatars = two.host.querySelector<HTMLElement>('[data-testid="meal-cell-avatars"]')!
    expect(texts(avatars)).toEqual(['A', 'B'])
    expect(two.button.getAttribute('aria-label')).toBe('Supper, Tuesday 22 December: Tacos and Rice. For Ann and Bo.')
    document.body.innerHTML = ''
    const four = cell(FIVE.slice(0, 1), { members: [...MEMBERS, { id: 'dee', name: 'Dee', color: 'memberPink' }] })
    expect(texts(four.host.querySelector<HTMLElement>('[data-testid="meal-cell-avatars"]')!)).toEqual(['A', 'B', '+2'])
    expect(four.button.getAttribute('aria-label')).toBe('Supper, Tuesday 22 December: Tacos. For Ann, Bo, Cy and Dee.')
  })

  it('a meal for the whole family shows no avatars and names nobody', () => {
    const { host, button } = cell(FIVE.slice(0, 1), { members: [] })
    expect(host.querySelector('[data-testid="meal-cell-avatars"]')).toBeNull()
    expect(button.getAttribute('aria-label')).toBe('Supper, Tuesday 22 December: Tacos.')
  })

  it('the warnings still end the sentence after the members', () => {
    const { button } = cell(FIVE.slice(3, 4), { members: MEMBERS.slice(1, 2) })
    expect(button.getAttribute('aria-label')).toBe(
      'Supper, Tuesday 22 December: Satay sauce. For Bo. Warning: Satay sauce: Possibly contains peanut.'
    )
  })

  it('a slot the member filter leaves out shows no dishes and opens the meal, never the picker', () => {
    const { button, calls } = cell(undefined, { filteredOut: true })
    expect(button.getAttribute('aria-label')).toBe('Supper, Tuesday 22 December: planned for other members.')
    expect(texts(button)).toEqual(['For others'])
    button.click()
    expect(calls).toEqual({ add: [], open: ['2026-12-22 dinner'] })
  })

  it('a filled cell opens the meal sheet; an empty one opens the picker', () => {
    const filled = cell(FIVE)
    filled.button.click()
    expect(filled.calls).toEqual({ add: [], open: ['2026-12-22 dinner'] })
    const empty = cell(undefined)
    expect(empty.button.getAttribute('aria-label')).toBe('Add Supper for Tuesday 22 December')
    empty.button.click()
    expect(empty.calls).toEqual({ add: ['2026-12-22 dinner'], open: [] })
  })
})
