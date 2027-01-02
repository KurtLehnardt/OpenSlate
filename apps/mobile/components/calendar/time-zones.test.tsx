// @vitest-environment jsdom
/**
 * The calendar's views on a device in another time zone than the household's (#616): each shows an event on the day
 * that is written in it, and they agree. The zone of the process stands for the device's. The rule itself is tested in
 * lib/event-days.test.ts.
 */
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'
import { THEMES } from '../../theme/themes'

const h = vi.hoisted(() => ({ appState: new Set<(s: string) => void>() }))
vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  const { createElement: el } = await import('react')
  type Section = { dateKey: string; data: unknown[] }
  const SectionList = (p: { sections: Section[]; renderItem: (i: { item: unknown }) => ReactNode; renderSectionHeader: (s: { section: Section }) => ReactNode }) =>
    el('div', null, p.sections.map((s) => el('section', { key: s.dateKey, 'data-day': s.dateKey }, p.renderSectionHeader({ section: s }), s.data.map((item, i) => el('div', { key: i }, p.renderItem({ item }))))))
  return {
    ...base,
    SectionList,
    ActivityIndicator: () => null,
    useWindowDimensions: () => ({ width: 1024, height: 768, scale: 2, fontScale: 1 }),
    PanResponder: { create: () => ({ panHandlers: {} }) },
    AppState: {
      currentState: 'active',
      addEventListener: (_: string, f: (s: string) => void) => {
        h.appState.add(f)
        return { remove: () => h.appState.delete(f) }
      },
    },
  }
})
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', async () => ({
  ...(await import('../../theme/color-math')),
  ...(await import('../../theme/spacing')),
  useAppTheme: () => ({ accent: THEMES.light.palette.primary, colors: THEMES.light.palette }),
}))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1024, breakpoint: 'medium' }) }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [750, () => {}] }))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))
vi.mock('../../hooks/useTimeFormat', () => {
  const formatTime = () => 'time'
  return { useTimeFormat: () => ({ preference: '24h', formatTime, formatTimeRange: formatTime, formatHHmm: (v: string) => v, formatHour:(n: number) => `${n}h` }) }
})

const { default: MonthView } = await import('./MonthView')
const { default: ScheduleView } = await import('./ScheduleView')
const { default: WeekView } = await import('./WeekView')
const { default: DayView } = await import('./DayView')
const { parseWallClock, refreshDeviceTimeZone, toWallClock } = await import('../../lib/wallclock')

const processZone = process.env.TZ
function deviceIn(zone: string): void {
  process.env.TZ = zone
  refreshDeviceTimeZone()
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2027-03-10T18:00:00Z'))
  h.appState.clear()
})
afterEach(() => {
  vi.useRealTimers()
  if (processZone === undefined) delete process.env.TZ
  else process.env.TZ = processZone
  refreshDeviceTimeZone()
})

interface Event {
  id: string
  title: string
  start_time: string
  end_time?: string
  all_day?: boolean
}
const event = (title: string, start_time: string, end_time?: string, all_day = false): Event => ({ id: title, title, start_time, end_time, all_day })
/** March 2027: New York and Denver go to summer time on the 14th, Berlin on the 28th. */
const EVENTS: [Event, number[]][] = [
  [event('Birthday', '2027-03-17T00:00:00', '2027-03-17T23:59:59', true), [17]],
  [event('Ski trip', '2027-03-12T00:00:00', '2027-03-15T23:59:59', true), [12, 13, 14, 15]],
  [event('Late film', '2027-03-23T22:30:00', '2027-03-23T23:45:00'), [23]],
  [event('Early run', '2027-03-24T00:30:00', '2027-03-24T01:00:00'), [24]],
  [event('Party', '2027-03-19T22:30:00', '2027-03-20T00:30:00'), [19, 20]],
  // An end at midnight does not touch the day that begins then (#622).
  [event('Concert', '2027-03-25T22:00:00', '2027-03-26T00:00:00'), [25]],
  [event('Night before', '2027-03-13T23:00:00', '2027-03-14T00:00:00'), [13]],
  [event('Camp', '2027-03-05T17:00:00', '2027-03-08T00:00:00'), [5, 6, 7]],
  [event('Fasting', '2027-03-27T00:00:00', '2027-03-28T00:00:00'), [27]],
  // Without a later end: the hour that the grids draw stops at midnight (#624). A subscription writes the start as the end.
  [event('Deadline', '2027-03-16T23:59:00', '2027-03-16T23:59:00'), [16]],
  [event('Open end', '2027-03-13T23:30:00'), [13]],
  [event('Brunch','2027-03-14T11:00:00', '2027-03-14T12:00:00'), [14]],
  [event('Market', '2027-03-28T08:00:00', '2027-03-28T09:00:00'), [28]],
]

const noop = () => {}
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1)
const monthView = (events: Event[], householdTimezone: string, over: object = {}) =>
  createElement(MonthView, {
    events, householdTimezone, selectedDate: new Date(2027, 2, 2), currentMonth: new Date(2027, 2, 10),
    onSelectDate: noop, onQuickCreate: noop, onSelectEvent: noop, onMonthChange: noop, ...over,
  })
const cell = (host: HTMLElement, d: number) => host.querySelector<HTMLElement>(`[aria-label^="March ${d}, "]`)!

/** The days of March on which each view has `event`, as a person sees them. */
function seenOn(e: Event, household: string): Record<string, number[]> {
  const named = (host: HTMLElement) => Array.from(host.querySelectorAll(`[aria-label^="${e.title}, "]`))
  const once = <T,>(element: Parameters<typeof mount>[0], read: (host: HTMLElement) => T): T => {
    const m = mount(element)
    const seen = read(m.host)
    m.unmount()
    return seen
  }
  const views = { onSelectEvent: noop, onCreateAtTime: noop, householdTimezone: household }
  return {
    month: once(monthView([e], household), (host) => DAYS.filter((d) => cell(host, d).getAttribute('aria-label')!.endsWith(', 1 event'))),
    pane: DAYS.filter((d) => once(createElement(ScheduleView, { ...views, events: [e], selectedDate: new Date(2027, 2, d), singleDay: true }), (host) => named(host).length > 0)),
    // From the 1st to the 31st.
    schedule: once(createElement(ScheduleView, { ...views, events: [e], selectedDate: new Date(2027, 2, 2, 12) }), (host) => named(host).map((el) => Number(el.closest('[data-day^="2027-03-"]')!.getAttribute('data-day')!.slice(8)))),
    day: DAYS.filter((d) => once(createElement(DayView, { ...views, events: [e], selectedDate: new Date(2027, 2, d), onDayChange: noop }), (host) => named(host).length > 0)),
    week: [0, 7, 14, 21, 28].flatMap((w) =>
      once(
        createElement(WeekView, {
          ...views, events: [e], currentWeekStart: new Date(2027, 1, 28 + w), selectedDate: new Date(2026, 0, 1),
          onSelectSlot: noop, onSelectDay: noop, onOpenDay: noop, onWeekChange: noop,
        }),
        (host) =>
          named(host).map((el) => {
            const allDay = el.closest('[data-testid^="all-day-"]')?.getAttribute('data-testid')
            const column = allDay ? Number(allDay.slice(-1)) : Math.floor((JSON.parse(el.getAttribute('data-style')!).left - 50) / 100)
            return w + column
          })
      )
    ),
  }
}

const PAIRS: [name: string, device: string, household: string][] = [
  ['in the same zone', 'America/New_York', 'America/New_York'],
  ['30 minutes ahead', 'Asia/Karachi', 'Asia/Kolkata'],
  ['30 minutes behind', 'Asia/Kolkata', 'Asia/Karachi'],
  ['2 hours ahead', 'America/Denver', 'America/New_York'],
  ['2 hours behind', 'America/New_York', 'America/Denver'],
  ['a day ahead, over the date line', 'Pacific/Honolulu', 'Pacific/Kiritimati'],
  ['a day behind, over the date line', 'Pacific/Kiritimati', 'Pacific/Honolulu'],
  ['ahead, with another clock change', 'America/New_York', 'Europe/Berlin'],
]

describe.each(PAIRS)('the household is %s', (_name, device, household) => {
  it.each(EVENTS.map(([e, days]) => [e.title, e, days] as const))('%s is on its days in every view', (_title, e, days) => {
    deviceIn(device)
    expect(seenOn(e, household)).toEqual({ month: days, pane: days, schedule: days, day: days, week: days })
  })

  it('only what goes on over days is a bar in the month', () => {
    deviceIn(device)
    const m = mount(monthView(EVENTS.map(([e]) => e), household))
    const bars = Array.from(m.host.querySelectorAll('[aria-label*="multi-day event"]')).map((b) => b.getAttribute('aria-label')!.split(',')[0])
    expect(new Set(bars)).toEqual(new Set(['Ski trip', 'Party', 'Camp']))
  })
})

it('an event at 11:59 PM is drawn inside the grid of its day, where it can be tapped', () => {
  deviceIn('America/New_York')
  const props = { events: [event('Deadline', '2027-03-16T23:59:00', '2027-03-16T23:59:00')], householdTimezone: 'America/New_York', selectedDate: new Date(2027, 2, 16), onSelectEvent: noop, onCreateAtTime: noop }
  const week = createElement(WeekView, { ...props, currentWeekStart: new Date(2027, 2, 14), onSelectSlot: noop, onSelectDay: noop, onOpenDay: noop, onWeekChange: noop })
  for (const view of [week, createElement(DayView, { ...props, onDayChange: noop })]) {
    const blocks = Array.from(mount(view).host.querySelectorAll('[aria-label^="Deadline, "]')).map((el) => JSON.parse(el.getAttribute('data-style')!))
    // 24 hours of 60 points.
    expect(blocks.map((b) => b.top + b.height <= 1440 && b.height >= 20)).toEqual([true])
  }
})

const todayIs = (host: HTMLElement) => DAYS.filter((d) => cell(host, d).getAttribute('data-style')!.includes(`"backgroundColor":"${THEMES.light.palette.primaryLight}"`))

/** The time that the line in a day or week grid points at, or null without one. */
function lineAt(host: HTMLElement): string | null {
  const dot = Array.from(host.querySelectorAll<HTMLElement>('[data-style]')).find((e) => JSON.parse(e.getAttribute('data-style')!).backgroundColor === THEMES.light.palette.currentTime)
  if (!dot) return null
  // An hour is 60 points high.
  const top = Math.round(JSON.parse(dot.parentElement!.getAttribute('data-style')!).top)
  return `${Math.floor(top / 60)}:${String(top % 60).padStart(2, '0')}`
}

/** Every view of March 2027 at once, and what each says is today. */
function openViews(household: string) {
  const grid = { events: [], onSelectEvent: noop, onCreateAtTime: noop, householdTimezone: household }
  const month = mount(monthView([], household))
  const days = DAYS.map((d) => mount(createElement(DayView, { ...grid, selectedDate: new Date(2027, 2, d), onDayChange: noop })))
  const panes = DAYS.map((d) => mount(createElement(ScheduleView, { ...grid, selectedDate: new Date(2027, 2, d), singleDay: true })))
  const weeks = [0, 7, 14, 21, 28].map((w) =>
    mount(createElement(WeekView, { ...grid, currentWeekStart: new Date(2027, 1, 28 + w), selectedDate: new Date(2026, 0, 1), onSelectSlot: noop, onSelectDay: noop, onOpenDay: noop, onWeekChange: noop })))
  const schedule = mount(createElement(ScheduleView, { ...grid, selectedDate: new Date(2027, 2, 2) }))
  const marked = (el: Element, style: string) => el.getAttribute('data-style')?.includes(style) ?? false
  const headed = (host: HTMLElement) => Array.from(host.querySelectorAll('[data-day]')).filter((s) => s.textContent!.includes('Today')).map((s) => Number(s.getAttribute('data-day')!.slice(8)))
  return {
    pass: (ms: number) => month.act(() => void vi.advanceTimersByTime(ms)),
    today: () => ({
      month: todayIs(month.host),
      pane: panes.flatMap((m) => headed(m.host)),
      schedule: headed(schedule.host),
      day: DAYS.filter((_, i) => lineAt(days[i].host) !== null),
      week: weeks.flatMap((m, w) => [0, 1, 2, 3, 4, 5, 6].filter((i) => marked(m.host.querySelector(`[data-testid="day-heading-${i}"]`)!, `"backgroundColor":"${THEMES.light.palette.primaryLight}"`)).map((i) => w * 7 + i)),
    }),
    line: () => [...days, ...weeks].map((m) => lineAt(m.host)).filter((t) => t !== null),
  }
}
const allSay = (day: number) => ({ month: [day], pane: [day], schedule: [day], day: [day], week: [day] })

describe.each(PAIRS)('today, the household %s', (_name, device, household) => {
  it('is the household’s in every view, and its midnight moves it', () => {
    deviceIn(device)
    const midnight = parseWallClock('2027-03-11T00:00:00', household).getTime()
    vi.setSystemTime(midnight - 60_000)
    const views = openViews(household)
    expect(views.today()).toEqual(allSay(10))
    expect(views.line()).toEqual(['23:59', '23:59'])
    views.pass(2 * 60_000)
    expect(views.today()).toEqual(allSay(11))
    expect(views.line()).toEqual(['0:01', '0:01'])
    // The device's own midnight changes nothing.
    const own = new Date(vi.getMockedSystemTime()!)
    views.pass(new Date(own.getFullYear(), own.getMonth(), own.getDate() + 1).getTime() - own.getTime() + 60_000)
    expect(views.today()).toEqual(allSay(Number(toWallClock(new Date(Date.now()), household).slice(8, 10))))
  })
})

it.each([
  // 1:59 is followed by 3:00, and 1:59 by 1:00. In Havana 23:59 is followed by 1:00.
  ['America/New_York', '2027-03-14T06:59:00Z', ['1:59', 14], ['3:00', 14]],
  ['America/Havana', '2027-03-14T04:59:00Z', ['23:59', 13], ['1:00', 14]],
  ['Europe/Berlin', '2027-03-28T00:59:00Z', ['1:59', 28], ['3:00', 28]],
])('the clocks change in %s: the line and today follow, on a device in Kolkata', (household, at, before, after) => {
  deviceIn('Asia/Kolkata')
  vi.setSystemTime(new Date(at))
  const views = openViews(household)
  const seen = () => [views.line()[0], views.today()]
  expect(seen()).toEqual([before[0], allSay(before[1] as number)])
  // The midnight timer has a margin of half a second.
  views.pass(61_000)
  expect(seen()).toEqual([after[0], allSay(after[1] as number)])
})

it.each(['America/Denver', 'Asia/Tokyo'])('the device goes to %s while the month is open', (zone) => {
  deviceIn('America/New_York')
  const events = EVENTS.map(([e]) => e)
  const picked: string[] = []
  const over = { onSelectDate: (d: Date) => picked.push(d.toDateString()), currentMonth: new Date(2027, 2, 10), selectedDate: new Date(2027, 2, 2, 12) }
  const m = mount(monthView(events, 'America/New_York', over))
  const labels = () => Array.from(m.host.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'))
  const before = labels()

  deviceIn(zone)
  m.act(() => h.appState.forEach((f) => f('active')))
  // The same list of events: nothing was read again. Then a list that was, with the same strings.
  for (const list of [events, [...events]]) {
    m.rerender(monthView(list, 'America/New_York', { ...over, dimPast: list !== events }))
    expect(labels()).toEqual(before)
    expect(todayIs(m.host)).toEqual([10])
  }
  m.act(() => cell(m.host, 17).click())
  expect(picked).toEqual(['Wed Mar 17 2027'])
})
