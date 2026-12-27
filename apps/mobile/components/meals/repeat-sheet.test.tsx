// @vitest-environment jsdom
/**
 * Repeating meals (#310), rendered: a cell's repeat glyph and sentence, the meal sheet of a slot that only holds
 * repeats, an occurrence's section (labels, roles, reading order, the confirmations), a meal's repeat row, the
 * trimmed repeat editor, the repeat sheet's error (announced on iOS only), and every new control's size.
 * docs/specs/meal-planner-depth.md 10.1, 10.2, 10.5.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'
import type { DishView } from '../../lib/meal-sheet'

const state = vi.hoisted(() => ({
  alerts: [] as { title: string; message?: string; buttons?: { text: string; style?: string; onPress?: () => void }[] }[],
  announced: [] as string[],
  os: 'ios' as string,
}))

vi.mock('react-native', async () => {
  const { reactNativeMock } = await import('../testing/rn-dom-mock')
  return {
    ...reactNativeMock,
    AccessibilityInfo: { ...reactNativeMock.AccessibilityInfo, announceForAccessibility: (m: string) => void state.announced.push(m) },
    Platform: {
      ...reactNativeMock.Platform,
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
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1000, breakpoint: 'regular' }) }))
vi.mock('../../hooks/useCalendarDisplay', () => ({ useCalendarDisplay: () => ({ weekStart: null, dimPast: false, shadeWeekends: false, loaded: true }) }))

const { MealCell } = await import('./MealCell')
const { MealSheet } = await import('./MealSheet')
const { OccurrenceSection, MealRepeatRow, makeRepeatSectionStyles } = await import('./RepeatSection')
const { RepeatRuleSheet, makeRepeatRuleSheetStyles } = await import('./RepeatRuleSheet')

const DAY = 'Tuesday 5 January'
const byLabel = (host: HTMLElement, label: string) => {
  const el = host.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  if (!el) throw new Error(`nothing labelled "${label}"; have: ${Array.from(host.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))}`)
  return el
}
const labels = (host: HTMLElement) => Array.from(host.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))
const noop = () => {}

beforeEach(() => {
  state.alerts = []
  state.announced = []
  state.os = 'ios'
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('a cell with repeats', () => {
  it('draws the repeat glyph on the repeat\'s lines only, and says it repeats in its sentence', () => {
    const dishes: Pick<DishView, 'id' | 'title' | 'problem' | 'repeat'>[] = [
      { id: 'm1', title: 'Rice', problem: null },
      { id: 's1', title: 'Taco night', problem: null, repeat: true },
    ]
    const { host } = mount(
      createElement(MealCell, {
        dishes,
        date: '2027-01-05',
        dayLabel: DAY,
        mealType: 'dinner',
        categoryName: 'Dinner',
        stripeColor: 'mealRaspberry',
        onAddMeal: noop,
        onOpenMeal: noop,
        repeats: ['Taco night repeats every week on Tue.'],
      })
    )
    const cell = host.querySelector('[role="button"]')!
    expect(cell.getAttribute('aria-label')).toBe(`Dinner, ${DAY}: Rice and Taco night. Taco night repeats every week on Tue.`)
    expect(host.querySelectorAll('i[data-icon="repeat"]').length).toBe(1)
  })
})

describe('the meal sheet of a slot that only holds repeats', () => {
  it('offers to plan a meal, shows the repeats, and has no dish or removal buttons of its own', () => {
    let planned = 0
    const { host } = mount(
      createElement(
        MealSheet,
        {
          categoryName: 'Dinner',
          categoryColor: 'mealRaspberry',
          categoryTint: 'mealRaspberryTint',
          dayLabel: DAY,
          dishes: [],
          planned: false,
          onPlanMeal: () => void planned++,
          onClose: noop,
          onOpenRecipe: noop,
          onAddDish: noop,
          onRename: async () => true,
          onReorder: noop,
          onRemoveDish: noop,
          onRemoveMeal: noop,
        },
        createElement('div', { 'data-testid': 'repeats' })
      )
    )
    byLabel(host, `Plan a meal for Dinner on ${DAY}`).click()
    expect(planned).toBe(1)
    expect(labels(host)).not.toContain('Add dish')
    expect(labels(host)).not.toContain('Remove meal')
    expect(host.querySelector('[data-testid="repeats"]')).toBeTruthy()
  })
})

describe('an occurrence in the sheet', () => {
  const dishes: DishView[] = [
    { id: 's1', title: 'Taco night', recipeId: 'tacos', problem: null, repeat: true },
    { id: 'd2', title: 'Satay sauce', recipeId: 'satay', problem: 'Possibly contains peanut', repeat: true },
  ]
  const section = (calls: string[], firstDay = false) =>
    mount(
      createElement(OccurrenceSection, {
        title: 'Taco night',
        repeatText: 'Repeats every week on Tue',
        dishes,
        dayLabel: DAY,
        firstDay,
        onOpenRecipe: (id: string) => void calls.push(`open:${id}`),
        onSkip: () => void calls.push('skip'),
        onEdit: () => void calls.push('edit'),
        onStop: () => void calls.push('stop'),
      })
    )

  it('reads its heading, each dish with its link and warning, then Skip this day, Edit and Stop repeating', () => {
    const { host } = section([])
    expect(host.querySelector('[role="header"]')!.textContent).toBe('Taco night: Repeats every week on Tue')
    expect(labels(host)).toEqual([
      'Open the recipe for Taco night',
      'Open the recipe for Satay sauce',
      'Warning: Satay sauce: Possibly contains peanut.',
      `Skip Taco night on ${DAY}`,
      `Edit Taco night on ${DAY}`,
      `Stop repeating Taco night from ${DAY}`,
    ])
    expect(byLabel(host, `Skip Taco night on ${DAY}`).getAttribute('role')).toBe('button')
    expect(byLabel(host, 'Open the recipe for Taco night').getAttribute('role')).toBe('link')
  })

  it('Skip and Stop ask first; Edit and a recipe go at once', () => {
    const calls: string[] = []
    const { host } = section(calls, true)
    byLabel(host, `Skip Taco night on ${DAY}`).click()
    byLabel(host, `Stop repeating Taco night from ${DAY}`).click()
    expect(calls).toEqual([])
    expect(state.alerts.map((a) => [a.title, a.buttons!.map((b) => b.text)])).toEqual([
      ['Skip this day?', ['Cancel', 'Skip this day']],
      ['Stop repeating?', ['Cancel', 'Stop repeating']],
    ])
    expect(state.alerts[1].message).toBe(`Taco night will not be planned on ${DAY} or any day after it.`)
    state.alerts[0].buttons![1].onPress!()
    state.alerts[1].buttons![1].onPress!()
    byLabel(host, `Edit Taco night on ${DAY}`).click()
    byLabel(host, 'Open the recipe for Satay sauce').click()
    expect(calls).toEqual(['skip', 'stop', 'edit', 'open:satay'])
  })
})

describe("a meal's repeat row", () => {
  it('offers "Make this meal repeat" when it does not repeat', () => {
    let made = 0
    const { host } = mount(createElement(MealRepeatRow, { title: 'Tacos', dayLabel: DAY, repeatText: null, onMake: () => void made++, onChange: noop, onStop: noop }))
    byLabel(host, 'Make this meal repeat').click()
    expect(made).toBe(1)
  })

  it('shows its repeat, a change button and Stop repeating, which asks first', () => {
    const calls: string[] = []
    const { host } = mount(
      createElement(MealRepeatRow, {
        title: 'Tacos',
        dayLabel: DAY,
        repeatText: 'Repeats every week on Tue, until Tuesday 2 February',
        onMake: noop,
        onChange: () => void calls.push('change'),
        onStop: () => void calls.push('stop'),
      })
    )
    expect(host.querySelector('[role="header"]')!.textContent).toBe('Repeats every week on Tue, until Tuesday 2 February')
    byLabel(host, 'Change how Tacos repeats').click()
    byLabel(host, 'Stop repeating Tacos').click()
    expect(calls).toEqual(['change'])
    state.alerts[0].buttons!.find((b) => b.text === 'Stop repeating')!.onPress!()
    expect(calls).toEqual(['change', 'stop'])
  })
})

describe('the repeat sheet', () => {
  const sheet = (error: string | null, value = { freq: 'WEEKLY' as const, interval: 1, byDay: ['TU' as const], end: { kind: 'never' as const } }) =>
    mount(
      createElement(RepeatRuleSheet, {
        title: 'Make Tacos repeat',
        value,
        anchor: '2027-01-05',
        onChange: noop,
        onCancel: noop,
        onSave: noop,
        error,
      })
    )

  it('offers Daily and Weekly, never and on a date, and the start weekday locked', () => {
    const { host } = sheet(null)
    expect(labels(host).filter((l) => /^Repeat /.test(l ?? ''))).toEqual(['Repeat daily', 'Repeat weekly', 'Repeat interval in weeks'])
    expect(labels(host).filter((l) => /ends|Ends/.test(l ?? ''))).toEqual(['Never ends', 'Ends on a date'])
    expect(byLabel(host, 'Tuesday').getAttribute('aria-disabled')).toBe('true')
    expect(byLabel(host, 'Wednesday').getAttribute('aria-disabled')).toBeNull()
    expect(host.querySelector('[data-testid="meal-repeat-summary"]')!.textContent).toBe('Every week on Tue')
  })

  it('daily has no interval stepper', () => {
    const { host } = sheet(null, { freq: 'DAILY' as never, interval: 1, byDay: [], end: { kind: 'never' } } as never)
    expect(host.querySelector('[aria-label="Repeat interval in days"]')).toBeNull()
    expect(host.querySelector('[data-testid="meal-repeat-summary"]')!.textContent).toBe('Every day')
  })

  it('announces an error on iOS only, where VoiceOver does not read the live region', () => {
    sheet('This repeat no longer exists.')
    expect(state.announced).toEqual(['This repeat no longer exists.'])
    document.body.innerHTML = ''
    state.announced = []
    state.os = 'android'
    const { host } = sheet('This repeat no longer exists.')
    expect(state.announced).toEqual([])
    expect(host.textContent).toContain('This repeat no longer exists.')
  })
})

describe('sizes', () => {
  it('every new control is at least 44 by 44 points', () => {
    const colors = new Proxy({}, { get: (_t, k) => String(k) }) as never
    const repeat = makeRepeatSectionStyles(colors) as Record<string, Record<string, unknown>>
    for (const name of ['action', 'wide']) {
      expect(repeat[name].minWidth).toBeGreaterThanOrEqual(44)
      expect(repeat[name].minHeight).toBeGreaterThanOrEqual(44)
    }
    expect(repeat.dishTitleButton.minHeight).toBeGreaterThanOrEqual(44)
    const rule = makeRepeatRuleSheetStyles(colors) as Record<string, Record<string, unknown>>
    expect(rule.headerButton.minWidth).toBeGreaterThanOrEqual(44)
    expect(rule.headerButton.minHeight).toBeGreaterThanOrEqual(44)
  })
})

describe('the event form\'s repeat editor, untrimmed', () => {
  it('still offers four frequencies, an interval up to 99, a count end, and no locked weekday', async () => {
    const { CustomRepeatEditor } = await import('../events/CustomRepeatEditor')
    const changes: unknown[] = []
    const { host } = mount(
      createElement(CustomRepeatEditor, {
        value: { freq: 'WEEKLY', interval: 98, byDay: ['TU', 'TH'], end: { kind: 'never' } },
        startDate: '2027-01-05',
        onChange: (next: unknown) => void changes.push(next),
      })
    )
    expect(labels(host).filter((l) => /^Repeat (daily|weekly|monthly|yearly)$/.test(l ?? ''))).toEqual([
      'Repeat daily',
      'Repeat weekly',
      'Repeat monthly',
      'Repeat yearly',
    ])
    expect(labels(host)).toEqual(expect.arrayContaining(['Never ends', 'Ends on a date', 'Ends after a number of times']))
    byLabel(host, 'Increase Repeat interval in weeks').click()
    expect(changes.at(-1)).toMatchObject({ interval: 99 })
    expect(byLabel(host, 'Tuesday').getAttribute('aria-disabled')).toBeNull()
    byLabel(host, 'Tuesday').click()
    expect(changes.at(-1)).toMatchObject({ byDay: ['TH'] })
    byLabel(host, 'Ends on a date').click()
    expect(changes.at(-1)).toMatchObject({ end: { kind: 'until', date: '2027-01-05' } })
  })
})
