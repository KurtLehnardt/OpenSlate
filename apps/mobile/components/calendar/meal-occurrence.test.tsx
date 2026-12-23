// @vitest-environment jsdom
/**
 * A repeating meal on the calendar (P7, issue #311; spec 8 and 10.7), rendered by the day view the way the Calendar
 * screen hands it over (externalToCalendarEvent): the provider's swatch key is resolved with the current theme, so
 * switching between a light theme and the dark theme recolours the occurrence without reading it again; the
 * occurrence has a VoiceOver label naming the meal, its time, who it is for and that it repeats; tapping it hands the
 * event to the screen, whose provider routes it to the Meals tab at its week.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { mount } from '../testing/mount'
import { THEMES } from '../../theme/themes'
import type { Palette } from '../../theme/colors'

const state = vi.hoisted(() => ({ palette: null as unknown as Palette, inks: [] as string[] }))

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
// providers.ts (the registry routeForExternalEvent reads) pulls in the hook's context and database imports.
vi.mock('expo-calendar', () => ({}))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../../lib/db/client', () => ({ getDb: async () => ({}), getRepos: async () => ({}) }))
vi.mock('../../lib/db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ accent: state.palette.accent, colors: state.palette }),
  // The ink is picked from the block colour, so the colours the view draws blocks in are the ones passed here.
  readableOnLoose: (c: string) => (state.inks.push(c), c),
  withAlpha: (c: string) => c,
}))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1000, breakpoint: 'regular' }) }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [600, () => {}] }))
vi.mock('../../hooks/usePeriodSwipe', () => ({ usePeriodSwipe: () => ({ panHandlers: {}, accessibilityAction: () => {} }) }))
vi.mock('../../hooks/useTimeFormat', () => ({
  useTimeFormat: () => ({ formatTimeRange: () => '6:00 PM to 6:45 PM', formatHour: (h: number) => `${h}:00` }),
}))

const { default: DayView } = await import('./DayView')
const { externalToCalendarEvent } = await import('../../lib/external-calendar/to-calendar-event')
const { mealSeriesEvents } = await import('../../lib/external-calendar/meals/provider')
const { routeForExternalEvent } = await import('../../lib/external-calendar/providers')
const { mealWeekRoute } = await import('../../lib/external-calendar/meals/provider')

const TZ = 'UTC'
const MEMBERS = [{ id: 'ann', name: 'Ann', color: '#123456' }]
const [OCCURRENCE] = mealSeriesEvents({
  household: { id: 'h1', timezone: TZ, settings: {} },
  rows: [
    {
      id: 's1',
      household_id: 'h1',
      meal_type: 'dinner',
      title: 'Tacos',
      recipe_id: null,
      first_dish_id: null,
      extra_dishes: [],
      member_ids: ['ann'],
      recurrence: 'RRULE:FREQ=DAILY',
      start_date: '2027-01-04',
      end_date: null,
      skip_dates: [],
      split_from: null,
      created_at: '2027-01-01T00:00:00.000Z',
      updated_at: '2027-01-01T00:00:00.000Z',
    },
  ],
  range: { start: new Date('2027-01-04T00:00:00Z'), end: new Date('2027-01-05T00:00:00Z') },
})
const EVENT = externalToCalendarEvent(OCCURRENCE, { tz: TZ, members: MEMBERS })
const LABEL = 'Tacos, 6:00 PM to 6:45 PM, Ann, Dinner, repeating meal'

const view = (onSelectEvent: (e: unknown) => void = () => {}) =>
  createElement(DayView, {
    events: [EVENT],
    // The event's wall-clock start is read as device time by the view, so the day is the device's 2027-01-04.
    selectedDate: new Date(2027, 0, 4),
    onSelectEvent,
    onCreateAtTime: () => {},
    onDayChange: () => {},
  })

beforeEach(() => {
  state.palette = THEMES.light.palette
  state.inks = []
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('a repeating meal in the day view', () => {
  it('is drawn in the category colour of the current theme, and recoloured by a theme switch without a refetch', () => {
    const light = THEMES.light.palette.mealRaspberry
    const dark = THEMES.dark.palette.mealRaspberry
    expect(light).not.toBe(dark)
    // The member has a colour of their own; the category colour wins.
    const m = mount(view())
    expect(state.inks).toContain(light)
    expect(state.inks).not.toContain(MEMBERS[0].color)

    state.inks = []
    state.palette = THEMES.dark.palette
    m.rerender(view())
    expect(state.inks).toContain(dark)
    expect(state.inks).not.toContain(light)
    // The same event object both times: nothing was read again.
    expect(EVENT.swatch).toBe('raspberry')
  })

  it('has a VoiceOver label with the meal, its time, who it is for and that it repeats, and the role of a button', () => {
    const { host } = mount(view())
    const block = host.querySelector<HTMLElement>(`[aria-label="${LABEL}"]`)
    expect(block).toBeTruthy()
    expect(block!.getAttribute('role')).toBe('button')
  })

  it('a tap hands the event to the screen, and its provider opens the Meals tab at its week', () => {
    const tapped: unknown[] = []
    const { host, act } = mount(view((e) => tapped.push(e)))
    act(() => host.querySelector<HTMLElement>(`[aria-label="${LABEL}"]`)!.click())
    expect(tapped).toEqual([EVENT])
    expect(routeForExternalEvent(EVENT.external)).toBe(mealWeekRoute('2027-01-04'))
  })
})
