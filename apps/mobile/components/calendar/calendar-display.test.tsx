// @vitest-environment jsdom
/**
 * The calendar display settings (#254) on the views, rendered with the real
 * theme palettes: the week start in the month grid, dimmed past events and
 * shaded weekends in the month, week, day and schedule views, and that all of
 * it is off unless asked for. The clock stands at 12:00 on Saturday,
 * 26 December 2026.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { THEMES, type ThemeName } from '../../theme/themes'
import { dimmedColors } from '../../theme/dim'
import { shadedLine } from '../../theme/weekend'

const h = vi.hoisted(() => {
  // Before anything makes a Date: the events and months below are made when this file is read.
  const processTz = process.env.TZ
  process.env.TZ = 'America/New_York'
  return { processTz, theme: 'light' as string, appState: new Set<(s: string) => void>(), window: 1024 }
})

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  const { createElement: el, useMemo } = await import('react')
  type Section = { dateKey: string; data: { id: string }[] }
  // Like the native list, rows are drawn again only when the sections or extraData change.
  function SectionList(p: {
    sections: Section[]
    extraData?: unknown
    renderItem: (i: { item: unknown }) => ReactNode
    renderSectionHeader: (s: { section: Section }) => ReactNode
  }) {
    const rows = useMemo(
      () =>
        p.sections.map((section) =>
          el(
            'section',
            { key: section.dateKey, 'data-day': section.dateKey },
            p.renderSectionHeader({ section }),
            section.data.map((item) => el('div', { key: item.id }, p.renderItem({ item })))
          )
        ),
      [p.sections, p.extraData]
    )
    return el('div', null, rows)
  }
  return {
    ...base,
    SectionList,
    ActivityIndicator: () => null,
    useWindowDimensions: () => ({ width: h.window, height: 768, scale: 2, fontScale: 1 }),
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
  useAppTheme: () => {
    const colors = THEMES[h.theme as ThemeName].palette
    return { accent: colors.primary, colors }
  },
}))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1024, breakpoint: 'medium' }) }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [750, () => {}] }))
vi.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))
vi.mock('../../hooks/usePeriodSwipe', () => ({ usePeriodSwipe: () => ({ panHandlers: {}, accessibilityAction: () => {} }) }))
// The same functions on every render, as the real hook gives them.
vi.mock('../../hooks/useTimeFormat', () => {
  const formatTimeRange = () => 'times'
  const formatHour = (n: number) => `${n}h`
  const formatTime = () => 'time'
  const formatHHmm = (v: string) => v
  return { useTimeFormat: () => ({ preference: '24h', formatTime, formatTimeRange, formatHHmm, formatHour }) }
})

const { default: MonthView } = await import('./MonthView')
const { default: WeekView } = await import('./WeekView')
const { default: DayView } = await import('./DayView')
const { default: ScheduleView } = await import('./ScheduleView')

const TZ = 'America/New_York'
afterAll(() => {
  if (h.processTz === undefined) delete process.env.TZ
  else process.env.TZ = h.processTz
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 26, 12, 0))
  h.theme = 'light'
  h.appState.clear()
  h.window = 1024
})
afterEach(() => {
  vi.useRealTimers()
})

const palette = () => THEMES[h.theme as ThemeName].palette
const RED = MEMBER_COLORS[3]
const event = (id: string, title: string, start_time: string, end_time: string, over: object = {}) => ({
  id, title, start_time, end_time, color_override: RED, ...over,
})
const DONE = event('done', 'Swim lesson', '2026-12-26T09:00:00', '2026-12-26T10:00:00')
const NEXT = event('next', 'Pizza night', '2026-12-26T18:00:00', '2026-12-26T19:00:00')
const TODAY_ALL_DAY = event('day', 'Grandma visits', '2026-12-26T00:00:00', '2026-12-26T23:59:59', { all_day: true })
const GONE_ALL_DAY = event('gone', 'School fair', '2026-12-25T00:00:00', '2026-12-25T23:59:59', { all_day: true })
const EVENTS = [DONE, NEXT, TODAY_ALL_DAY, GONE_ALL_DAY]

const noop = () => {}
const style = (el: Element | null | undefined): Record<string, unknown> => JSON.parse(el?.getAttribute('data-style') ?? '{}')
const labelled = (host: HTMLElement, start: string) =>
  Array.from(host.querySelectorAll<HTMLElement>('[aria-label]')).find((e) => e.getAttribute('aria-label')!.startsWith(start))!
const textEl = (root: Element, text: string) => Array.from(root.querySelectorAll('span')).find((e) => e.textContent === text)!

const monthProps = {
  events: EVENTS,
  selectedDate: new Date(2026, 11, 22),
  onSelectDate: noop,
  onQuickCreate: noop,
  onSelectEvent: noop,
  currentMonth: new Date(2026, 11, 1),
  onMonthChange: noop,
  householdTimezone: TZ,
}
const month = (over: object = {}) => mount(createElement(MonthView, { ...monthProps, ...over }))
const week = (over: object = {}) =>
  // The selected day is outside the week shown: the settings here are what marks the days.
  mount(createElement(WeekView, { events: EVENTS, currentWeekStart: new Date(2026, 11, 20), selectedDate: new Date(2026, 0, 1), onSelectEvent: noop, onCreateAtTime: noop, onSelectSlot: noop, onSelectDay: noop, onOpenDay: noop, onWeekChange: noop, householdTimezone: TZ, ...over }))
const day = (over: object = {}) =>
  mount(createElement(DayView, { events: EVENTS, selectedDate: new Date(2026, 11, 26), onSelectEvent: noop, onCreateAtTime: noop, onDayChange: noop, householdTimezone: TZ, ...over }))
const schedule = (over: object = {}) =>
  mount(createElement(ScheduleView, { events: EVENTS, selectedDate: new Date(2026, 11, 26), onSelectEvent: noop, householdTimezone: TZ, ...over }))

/** The month cell of a day of December. */
const cell = (host: HTMLElement, d: number) => labelled(host, `December ${d},`)
const headerRow = (host: HTMLElement) => Array.from(host.querySelectorAll('span')).find((e) => e.textContent === 'Sun')!.parentElement!.parentElement!
const headers = (host: HTMLElement) => Array.from(headerRow(host).children).map((e) => e.textContent)
/** The seven cells of the month row that holds a day. */
const rowOf = (host: HTMLElement, d: number) => Array.from(cell(host, d).parentElement!.children) as HTMLElement[]
const rowDays = (host: HTMLElement, d: number) =>
  rowOf(host, d).map((c) => c.getAttribute('aria-label')?.match(/^December (\d+),/)?.[1] ?? '')

describe('month grid: the week start', () => {
  it('starts on Sunday unless told otherwise', () => {
    const { host } = month()
    expect(headers(host)).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
    expect(rowDays(host, 1)).toEqual(['', '', '1', '2', '3', '4', '5'])
  })

  it.each([
    [1, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], ['', '1', '2', '3', '4', '5', '6'], ['28', '29', '30', '31', '', '', '']],
    [6, ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'], ['', '', '', '1', '2', '3', '4'], ['26', '27', '28', '29', '30', '31', '']],
  ] as const)('starting on %i: headers and every row follow', (weekStart, names, first, last) => {
    const { host } = month({ weekStart })
    expect(headers(host)).toEqual(names)
    expect(rowDays(host, 1)).toEqual(first)
    expect(rowDays(host, 31)).toEqual(last)
  })

  it('lays the open month out again when the week start changes', () => {
    const m = month()
    m.rerender(createElement(MonthView, { ...monthProps, weekStart: 1 }))
    expect(rowDays(m.host, 1)).toEqual(['', '1', '2', '3', '4', '5', '6'])
  })

  it('lays a multi-day event over the columns of the chosen week', () => {
    const trip = [event('trip', 'Ski trip', '2026-12-12T00:00:00', '2026-12-13T23:59:59', { all_day: true })]
    const bars = (over: object) =>
      Array.from(month({ events: trip, ...over }).host.querySelectorAll<HTMLElement>('[aria-label^="Ski trip"]')).map((e) => [style(e).left, style(e).width])
    const w = (1024 - 16) / 7 // the window, before the grid is measured
    // Saturday and Sunday: two rows from Sunday, one from Monday and from Saturday.
    expect(bars({ weekStart: 0 })).toEqual([[6 * w + 2, w - 4], [2, w - 4]])
    expect(bars({ weekStart: 1 })).toEqual([[5 * w + 2, 2 * w - 4]])
    expect(bars({ weekStart: 6 })).toEqual([[2, 2 * w - 4]])
  })
})

describe.each(Object.keys(THEMES))('shade weekends, %s', (theme) => {
  beforeEach(() => {
    h.theme = theme
  })

  it('month: the weekend columns, their headers and empty cells, and no other', () => {
    const { host } = month({ shadeWeekends: true, weekStart: 1, selectedDate: new Date(2026, 11, 22) })
    const shade = palette().surfaceSecondary
    expect(Array.from(headerRow(host).children).map((e) => style(e).backgroundColor === shade)).toEqual([false, false, false, false, false, true, true])
    for (const d of [5, 6, 19, 20, 27]) expect(style(cell(host, d)).backgroundColor, `Dec ${d}`).toBe(shade)
    for (const d of [4, 7, 18, 21]) expect(style(cell(host, d)).backgroundColor, `Dec ${d}`).toBeUndefined()
    // The last row ends Thu 31, then an empty Friday, Saturday and Sunday.
    expect(rowOf(host, 31).slice(4).map((c) => style(c).backgroundColor)).toEqual([undefined, shade, shade])
  })

  it('month: today on a weekend keeps its own fill and gets a ring; the selected day keeps its fill', () => {
    const { host } = month({ shadeWeekends: true, selectedDate: new Date(2026, 11, 20) })
    expect(style(cell(host, 26))).toMatchObject({ backgroundColor: palette().primaryLight, borderWidth: 2, borderColor: palette().primary })
    expect(style(cell(host, 20)).backgroundColor).toBe(palette().primarySelected)
    expect(palette().primarySelected).not.toBe(palette().surfaceSecondary)
    expect(style(cell(host, 19)).borderWidth).toBeUndefined()
  })

  it('week: the header, the all-day cell and the hours of Saturday and Sunday', () => {
    const { host } = week({ shadeWeekends: true })
    const shade = palette().surfaceSecondary
    const headersOf = ['Sun 20', 'Mon 21', 'Fri 25', 'Sat 26'].map((t) => style(textEl(host, t).parentElement))
    expect(headersOf.map((s) => s.backgroundColor)).toEqual([shade, undefined, undefined, palette().primaryLight])
    // Today keeps its own fill and gets a ring.
    expect(headersOf[3]).toMatchObject({ borderWidth: 2, borderColor: palette().primary })
    const columns = Array.from(host.querySelectorAll('[data-testid^="weekend-shade-"]'))
    const w = (750 - 50) / 7
    expect(columns.map((c) => [style(c).left, style(c).width, style(c).backgroundColor])).toEqual([[50, w, shade], [50 + 6 * w, w, shade]])
    for (const c of columns) expectHourLines(c)
    expect(Array.from(host.querySelectorAll('[data-testid^="all-day-"]')).map((c) => style(c).backgroundColor)).toEqual([shade, undefined, undefined, undefined, undefined, undefined, shade])
  })

  it('day: the header and the hours of a weekend day, not of a weekday', () => {
    const shade = palette().surfaceSecondary
    const saturday = day({ shadeWeekends: true })
    expect(style(textEl(saturday.host, 'Saturday, December 26').parentElement).backgroundColor).toBe(shade)
    const grid = saturday.host.querySelector('[data-testid="weekend-shade"]')!
    expect(style(grid).backgroundColor).toBe(shade)
    expectHourLines(grid)
    const friday = day({ shadeWeekends: true, selectedDate: new Date(2026, 11, 25) })
    expect(style(textEl(friday.host, 'Friday, December 25').parentElement).backgroundColor).toBeUndefined()
    expect(friday.host.querySelector('[data-testid="weekend-shade"]')).toBeNull()
  })

  /** A shaded column covers the full-width hour lines, so it draws its own, in a line colour that shows on it. */
  const expectHourLines = (column: Element) => {
    const lines = Array.from(column.children, style)
    expect(lines.map((l) => l.top)).toEqual(Array.from({ length: 24 }, (_, hour) => hour * 60))
    expect(new Set(lines.map((l) => l.borderTopColor))).toEqual(new Set([shadedLine(palette())]))
    // After the hour rows (drawn over their lines), before the event blocks.
    const grid = Array.from(column.parentElement!.children)
    const lastHour = grid.map((e) => Boolean(e.textContent?.includes('23h'))).lastIndexOf(true)
    expect(grid.indexOf(column)).toBeGreaterThan(lastHour)
    expect(column.nextElementSibling).not.toBeNull()
  }

  it('month: the selected day has a ring too, unlike the one of today', () => {
    const { host } = month({ shadeWeekends: true, selectedDate: new Date(2026, 11, 19) })
    expect(style(cell(host, 19))).toMatchObject({ backgroundColor: palette().primarySelected, borderWidth: 1, borderColor: palette().textTertiary })
    expect(style(cell(host, 26))).toMatchObject({ borderWidth: 2, borderColor: palette().primary })
    expect(palette().textTertiary).not.toBe(palette().primary)
    // A selected today keeps today's ring.
    const today = month({ shadeWeekends: true, selectedDate: new Date(2026, 11, 26) })
    expect(style(cell(today.host, 26))).toMatchObject({ borderWidth: 2, borderColor: palette().primary })
    expect(style(cell(month({ selectedDate: new Date(2026, 11, 19) }).host, 19)).borderWidth).toBeUndefined()
  })

  it('day: the all-day strip too, with words that read on it', () => {
    const strip = (over: object) => {
      const label = textEl(day(over).host, 'All Day')
      return [style(label.parentElement).backgroundColor, style(label).color]
    }
    expect(strip({ shadeWeekends: true })).toEqual([palette().surfaceSecondary, palette().textSecondary])
    expect(strip({})).toEqual([undefined, palette().textTertiary])
    expect(strip({ shadeWeekends: true, selectedDate: new Date(2026, 11, 25) })).toEqual([undefined, palette().textTertiary])
  })

  it('schedule: the weekend day headings, today keeping its own fill', () => {
    const { host } = schedule({ shadeWeekends: true })
    const heading = (d: string) => style(host.querySelector(`[data-day="${d}"]`)!.firstElementChild).backgroundColor
    expect(heading('2026-12-27')).toBe(palette().surfaceSecondary)
    expect(heading('2026-12-25')).toBe(palette().background)
    expect(heading('2026-12-26')).toBe(palette().primaryLight)
  })

  it('month: the count of further events reads on a shaded cell', () => {
    const many = Array.from({ length: 6 }, (_, i) => event(`m${i}`, `M${i}`, '2026-12-19T09:00:00', '2026-12-19T10:00:00'))
    const more = (over: object) => style(Array.from(cell(month({ events: many, ...over }).host, 19).querySelectorAll('span')).find((e) => e.textContent!.startsWith('+'))).color
    expect(more({ shadeWeekends: true })).toBe(palette().textSecondary)
    expect(more({})).not.toBe(palette().textSecondary)
  })

  it('is off unless asked for', () => {
    const shade = palette().surfaceSecondary
    const m = month()
    expect(style(cell(m.host, 19)).backgroundColor).toBeUndefined()
    expect(style(cell(m.host, 26)).borderWidth).toBeUndefined()
    const w = week()
    expect(w.host.querySelector('[data-testid^="weekend-shade"]')).toBeNull()
    expect(style(textEl(w.host, 'Sun 20').parentElement).backgroundColor).not.toBe(shade)
    expect(style(textEl(w.host, 'Sat 26').parentElement).borderWidth).toBeUndefined()
    expect(day().host.querySelector('[data-testid="weekend-shade"]')).toBeNull()
    expect(style(schedule().host.querySelector('[data-day="2026-12-27"]')!.firstElementChild).backgroundColor).toBe(palette().background)
  })
})

describe.each(['light', 'dark', 'high-contrast'])('dim past events, %s', (theme) => {
  beforeEach(() => {
    h.theme = theme
  })
  const dim = () => dimmedColors(RED, palette())

  /** [fill, text colour] of the chip, block or bar labelled `start`, whose title is `title`. */
  const drawn = (host: HTMLElement, start: string, title: string) => {
    const el = labelled(host, start)
    return [style(el).backgroundColor, style(textEl(el, title)).color]
  }
  const faded = () => [dim().fill, dim().text]

  it.each([
    ['week', week],
    ['day', day],
  ])('%s: what has ended is faded, what is on or ahead is not', (_name, view) => {
    const { host } = view({ dimPast: true })
    expect(drawn(host, 'Swim lesson', 'Swim lesson')).toEqual(faded())
    expect(drawn(host, 'Pizza night', 'Pizza night')[0]).toBe(RED)
    expect(drawn(host, 'Grandma visits', 'Grandma visits')[0]).toBe(RED)
    // The all-day event of yesterday is on the week view only.
    if (view === week) expect(drawn(host, 'School fair', 'School fair')).toEqual(faded())
  })

  it('month: the dots of a narrow grid', () => {
    h.window = 320 // too narrow for titles
    const narrow = month({ dimPast: true, events: [DONE, NEXT] })
    // A ring for what is over, in the event's own colour so that it does not vanish; a full dot for what is ahead.
    const [past, ahead] = Array.from(cell(narrow.host, 26).lastElementChild!.children, style)
    expect(past).toMatchObject({ borderWidth: 1, borderColor: RED })
    expect(past.backgroundColor).toBeUndefined()
    expect(ahead).toMatchObject({ backgroundColor: RED })
    expect(ahead.borderWidth).toBeUndefined()
  })

  it('month: title chips', () => {
    const { host } = month({ dimPast: true })
    expect(style(textEl(cell(host, 26), 'Swim lesson').parentElement).backgroundColor).toBe(dim().fill)
    expect(style(textEl(cell(host, 26), 'Swim lesson')).color).toBe(dim().text)
    expect(style(textEl(cell(host, 26), 'Pizza night').parentElement).backgroundColor).toBe(RED)
  })

  it('month: a multi-day bar once all of it is over', () => {
    const span = (id: string, title: string, a: string, b: string) => event(id, title, `${a}T00:00:00`, `${b}T23:59:59`, { all_day: true })
    const { host } = month({ dimPast: true, events: [span('a', 'Fair', '2026-12-21', '2026-12-22'), span('b', 'Camp', '2026-12-24', '2026-12-26')] })
    expect(drawn(host, 'Fair', 'Fair')).toEqual(faded())
    expect(drawn(host, 'Camp', 'Camp')[0]).toBe(RED)
  })

  it('schedule: the initials of who goes are quieter too', () => {
    const assignees = [{ id: 'm', name: 'Robin', color: MEMBER_COLORS[0] }]
    const { host } = schedule({ dimPast: true, events: [{ ...DONE, assignees }, { ...NEXT, assignees }] })
    const quiet = dimmedColors(MEMBER_COLORS[0], palette())
    const initial = (title: string) => textEl(labelled(host, title), 'R')
    expect([style(initial('Swim lesson').parentElement).backgroundColor, style(initial('Swim lesson')).color]).toEqual([quiet.fill, quiet.text])
    expect(style(initial('Pizza night').parentElement).backgroundColor).toBe(MEMBER_COLORS[0])
  })

  it('schedule: an event of several days, on all of them once all of it is over', () => {
    const trip = event('trip', 'Ski trip', '2026-12-25T18:00:00', '2026-12-27T11:00:00', { location: 'Alta' })
    const over = event('fair', 'Fair', '2026-12-24T00:00:00', '2026-12-25T23:59:59', { all_day: true })
    const picked: unknown[] = []
    const { host } = schedule({ dimPast: true, events: [over, trip], onSelectEvent: (e: unknown) => picked.push(e) })
    const rows = (title: string) => Array.from(host.querySelectorAll<HTMLElement>(`[aria-label^="${title}, "]`))
    expect(rows('Ski trip').map((r) => [r.closest('[data-day]')!.getAttribute('data-day'), r.getAttribute('aria-label')])).toEqual([
      ['2026-12-25', 'Ski trip, From 18:00, day 1 of 3, at Alta'],
      ['2026-12-26', 'Ski trip, All day, day 2 of 3, at Alta'],
      ['2026-12-27', 'Ski trip, Until 11:00, day 3 of 3, at Alta'],
    ])
    // It is the 26th: the trip goes on, and only its day that is over is past.
    expect(rows('Ski trip').map((r) => style(r.firstElementChild).backgroundColor)).toEqual([undefined, RED, RED])
    expect(style(rows('Ski trip')[0].firstElementChild)).toMatchObject({ borderWidth: 2, borderColor: RED })
    const plain = schedule({ events: [trip] }).host.querySelectorAll('[aria-label^="Ski trip, "]')
    expect(Array.from(plain, (r) => style(r.firstElementChild).backgroundColor)).toEqual([RED, RED, RED])
    // The list starts on the 25th: the fair began the day before.
    expect(rows('Fair').map((r) => r.getAttribute('aria-label'))).toEqual(['Fair, All day, day 2 of 2'])
    expect(style(rows('Fair')[0].firstElementChild)).toMatchObject({ borderWidth: 2, borderColor: RED })
    // Every row opens the event itself.
    for (const row of rows('Ski trip')) act(() => row.click())
    expect(picked).toEqual([trip, trip, trip])
    expect(picked.every((e) => e === trip)).toBe(true)
  })

  it('schedule: title, place and dot are quieter', () => {
    const at = { location: 'Town pool' }
    const { host } = schedule({ dimPast: true, events: [{ ...DONE, ...at }, { ...NEXT, ...at }] })
    const done = labelled(host, 'Swim lesson')
    expect(style(textEl(done, 'Swim lesson'))).toMatchObject({ color: palette().textSecondary, fontWeight: '400' })
    expect(style(textEl(done, 'Town pool')).color).toBe(palette().textSecondary)
    expect(style(done.firstElementChild)).toMatchObject({ borderWidth: 2, borderColor: RED })
    expect(style(done.firstElementChild).backgroundColor).toBeUndefined()
    const next = labelled(host, 'Pizza night')
    expect(style(textEl(next, 'Pizza night')).color).toBe(palette().textPrimary)
    expect(style(next.firstElementChild).backgroundColor).toBe(RED)
  })

  it('is off unless asked for, and sets no timer', () => {
    const m = month()
    expect(style(textEl(cell(m.host, 26), 'Swim lesson').parentElement).backgroundColor).toBe(RED)
    m.unmount()
    expect(vi.getTimerCount()).toBe(0)
    for (const view of [week, day]) expect(drawn(view().host, 'Swim lesson', 'Swim lesson')[0]).toBe(RED)
  })

  it('VoiceOver hears the same', () => {
    const labels = (over: object) =>
      [month, week, day, schedule].map((view) => Array.from(view(over).host.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label')))
    expect(labels({ dimPast: true })).toEqual(labels({}))
  })
})

describe('dim past events while the calendar stays open', () => {
  const fillOf = (host: HTMLElement, title: string) => style(labelled(host, title)).backgroundColor
  const faded = () => dimmedColors(RED, palette()).fill
  const elapse = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

  it.each([
    ['month', month],
    ['week', week],
    ['day', day],
    ['schedule', schedule],
  ])('%s: an event fades when it ends', async (name, view) => {
    const events = [event('next', 'Pizza night', '2026-12-26T18:00:00', '2026-12-26T19:00:00')]
    const { host } = view({ dimPast: true, events })
    const fill = () =>
      name === 'month' ? style(textEl(cell(host, 26), 'Pizza night').parentElement).backgroundColor
      : name === 'schedule' ? style(labelled(host, 'Pizza night').firstElementChild).backgroundColor ?? faded()
      : fillOf(host, 'Pizza night')
    expect(fill()).toBe(RED)
    await elapse(6.9 * 3_600_000) // 18:54
    expect(fill()).toBe(RED)
    await elapse(0.11 * 3_600_000) // past 19:00
    expect(fill()).toBe(faded())
  })

  it('one timer for the next end, not one per event, and none when all is past', async () => {
    const events = Array.from({ length: 20 }, (_, i) => event(`e${i}`, `E${i}`, `2026-12-26T13:00:00`, `2026-12-26T${13 + (i % 2)}:30:00`))
    // The list keeps one timer of its own for the midnight that moves "Today".
    const off = schedule({ events })
    const without = vi.getTimerCount()
    off.unmount()
    const m = schedule({ dimPast: true, events })
    expect(vi.getTimerCount()).toBe(without + 1)
    await elapse(3 * 3_600_000)
    expect(vi.getTimerCount()).toBe(without)
    m.unmount()
  })

  it('an all-day event fades at the household midnight', async () => {
    const { host } = day({ dimPast: true, events: [TODAY_ALL_DAY] })
    await elapse(11.9 * 3_600_000)
    expect(fillOf(host, 'Grandma visits')).toBe(RED)
    await elapse(0.2 * 3_600_000)
    expect(fillOf(host, 'Grandma visits')).toBe(faded())
  })

  it('reads the clock again on returning to the app, where timers did not run', () => {
    const { host } = day({ dimPast: true, events: [NEXT] })
    vi.setSystemTime(new Date(2026, 11, 29, 8, 0))
    expect(fillOf(host, 'Pizza night')).toBe(RED)
    act(() => h.appState.forEach((f) => f('active')))
    expect(fillOf(host, 'Pizza night')).toBe(faded())
  })

  it.each([
    ['week', week],
    ['day', day],
  ])('%s: every word on a faded block has the full faded colour, with no alpha', (name, view) => {
    const swim = { ...DONE, members: { name: 'Robin' }, assignees: [{ id: 'm', name: 'Robin', color: MEMBER_COLORS[0] }] }
    const words = (over: object) => {
      const block = labelled(view({ events: [swim], ...over }).host, 'Swim lesson')
      return Array.from(block.querySelectorAll('span'), (e) => style(e).color)
    }
    const faded = words({ dimPast: true })
    expect(faded).toHaveLength(name === 'day' ? 3 : 2)
    expect(new Set(faded)).toEqual(new Set([dimmedColors(RED, palette()).text]))
    // On an event that is not faded the lesser words are soft, so the check above can tell.
    expect(new Set(words({})).size).toBeGreaterThan(1)
  })

  it('leaves nothing behind when it goes', () => {
    const m = schedule({ dimPast: true })
    m.unmount()
    expect([vi.getTimerCount(), h.appState.size]).toEqual([0, 0])
  })
})

describe('a calendar left open over two midnights', () => {
  const elapse = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  const H = 3_600_000
  const fill = () => palette().primaryLight

  it('month: the mark of today moves, with nothing else redrawing the grid', async () => {
    const { host } = month()
    const marked = () => [26, 27, 28].filter((d) => style(cell(host, d)).backgroundColor === fill())
    expect(marked()).toEqual([26])
    await elapse(13 * H) // 01:00 on the 27th
    expect(marked()).toEqual([27])
    await elapse(24 * H)
    expect(marked()).toEqual([28])
  })

  it('week: the header and the line of the time move to the new day', async () => {
    const { host } = week({ currentWeekStart: new Date(2026, 11, 26) })
    const marked = () => ['Sat 26', 'Sun 27', 'Mon 28'].filter((t) => style(textEl(host, t).parentElement).backgroundColor === fill())
    const line = () => Array.from(host.querySelectorAll('[data-style]'), style).find((s) => s.zIndex === 10)!.left
    expect([marked(), line()]).toEqual([['Sat 26'], 50])
    await elapse(13 * H)
    expect([marked(), line()]).toEqual([['Sun 27'], 150])
    await elapse(24 * H)
    expect([marked(), line()]).toEqual([['Mon 28'], 250])
  })

  it('schedule: the "Today" heading moves, also with nothing dimmed', async () => {
    const { host } = schedule({ events: [] })
    const today = () => Array.from(host.querySelectorAll('section'))
      .filter((s) => textEl(s.firstElementChild!, 'Today'))
      .map((s) => s.getAttribute('data-day'))
    expect(today()).toEqual(['2026-12-26'])
    await elapse(13 * H)
    expect(today()).toEqual(['2026-12-27'])
    await elapse(24 * H)
    expect(today()).toEqual(['2026-12-28'])
  })
})
