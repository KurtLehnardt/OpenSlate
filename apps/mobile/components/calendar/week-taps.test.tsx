// @vitest-environment jsdom
/**
 * Taps in the week view (issue #546), rendered with the real theme palettes: the
 * selected day, the day headings, the offer of a new event on an empty slot and
 * the all-day row. The week shown is Sunday 20 to Saturday 26 December 2026, and
 * the clock stands at 12:00 on the Saturday.
 */
import { act, createElement, type ReactNode } from 'react'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'
import { accessibilityTap } from '../testing/rn-dom-mock'
import { THEMES, type ThemeName } from '../../theme/themes'
import { contrastRatio } from '../../theme/color-math'
import { shadedLine } from '../../theme/weekend'

const h = vi.hoisted(() => {
  const processTz = process.env.TZ
  process.env.TZ = 'America/New_York'
  return { processTz, theme: 'light' as string, width: 750, slotRenders: 0 }
})

vi.mock('react-native', async () => {
  const base = (await import('../testing/rn-dom-mock')).reactNativeMock
  const { createElement: el } = await import('react')
  const Base = base.Pressable as (p: Record<string, unknown>) => ReactNode
  return {
    ...base,
    // Marked, with the room its content keeps at the end.
    ScrollView: (p: { children?: ReactNode; contentContainerStyle?: unknown }) =>
      el('div', { 'data-scroll': JSON.stringify(p.contentContainerStyle ?? {}) }, p.children),
    // Counted, to see what a tap draws again.
    Pressable: (p: Record<string, unknown>) => {
      if (String(p.testID).startsWith('slot-')) h.slotRenders++
      return el(Base as never, p)
    },
    StyleSheet: { ...base.StyleSheet, absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } },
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
vi.mock('../weather/WeatherIcon', async () => {
  const { createElement: el } = await import('react')
  return { WeatherIcon: (p: { color: string }) => el('i', { 'data-color': p.color }) }
})
vi.mock('../../lib/weather/labels', () => ({ spokenDay: () => 'sunny, high 40' }))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: 1024, breakpoint: 'medium' }) }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [h.width, () => {}] }))
vi.mock('../../hooks/usePeriodSwipe', () => ({ usePeriodSwipe: () => ({ panHandlers: {}, accessibilityAction: () => {} }) }))
vi.mock('../../hooks/useTimeFormat', () => {
  const formatTimeRange = () => 'times'
  const formatHour = (n: number) => `${n}h`
  const formatTime = () => 'time'
  return { useTimeFormat: () => ({ preference: '24h', formatTime, formatTimeRange, formatHour }) }
})

const { default: WeekView } = await import('./WeekView')

afterAll(() => {
  if (h.processTz === undefined) delete process.env.TZ
  else process.env.TZ = h.processTz
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 26, 12, 0))
  h.theme = 'light'
  h.width = 750
  h.slotRenders = 0
})
afterEach(() => {
  vi.useRealTimers()
})

const palette = () => THEMES[h.theme as ThemeName].palette
const GUTTER = 50
const colWidth = () => (h.width - GUTTER) / 7
const START = new Date(2026, 11, 20)
const ALL_DAY = { id: 'a', title: 'Grandma visits', start_time: '2026-12-22T00:00:00', end_time: '2026-12-22T23:59:59', all_day: true }

const calls = {
  onSelectEvent: vi.fn(),
  onCreateAtTime: vi.fn(),
  onWeekChange: vi.fn(),
  onSelectSlot: vi.fn(),
  onSelectDay: vi.fn(),
  onOpenDay: vi.fn(),
}
beforeEach(() => Object.values(calls).forEach((f) => f.mockClear()))

const view = (over: object = {}) =>
  createElement(WeekView, { events: [], currentWeekStart: START, selectedDate: new Date(2026, 11, 23), draft: null, ...calls, ...over })
const week = (over: object = {}) => mount(view(over))

const style = (el: Element | null | undefined): Record<string, unknown> => JSON.parse(el?.getAttribute('data-style') ?? '{}')
const all = (host: HTMLElement, sel: string) => Array.from(host.querySelectorAll<HTMLElement>(sel))
const byId = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const labelled = (host: HTMLElement, label: string | RegExp) =>
  all(host, '[aria-label]').find((e) => {
    const l = e.getAttribute('aria-label')!
    return typeof label === 'string' ? l === label : label.test(l)
  })!
const heading = (host: HTMLElement, i: number) => byId(host, `day-heading-${i}`)!
const click = (el: HTMLElement) => act(() => el.click())

describe.each(Object.keys(THEMES))('the selected day, %s theme', (theme) => {
  beforeEach(() => {
    h.theme = theme
  })

  it.each([false, true])('is a filled heading and a tinted, ruled column (weekends shaded: %s)', (shadeWeekends) => {
    const { host } = week({ shadeWeekends })
    const head = heading(host, 3)
    expect(head.getAttribute('aria-selected')).toBe('true')
    expect(style(head).backgroundColor).toBe(palette().primary)
    const words = head.querySelector('span')!
    expect(style(words).color).toBe(palette().textOnAccent)
    expect(contrastRatio(palette().textOnAccent, palette().primary)).toBeGreaterThanOrEqual(4.5)
    // No other heading is filled like that: today (Saturday) keeps its own pale fill.
    for (const i of [0, 1, 2, 4, 5, 6]) {
      expect(heading(host, i).getAttribute('aria-selected')).toBe('false')
      expect(style(heading(host, i)).backgroundColor).not.toBe(palette().primary)
    }
    expect(style(heading(host, 6)).backgroundColor).toBe(palette().primaryLight)

    const column = byId(host, 'selected-column')!
    expect(style(column)).toMatchObject({
      left: GUTTER + 3 * colWidth(),
      width: colWidth(),
      backgroundColor: palette().primarySelected,
      // Not by colour alone: rules down both sides.
      borderLeftWidth: 2,
      borderRightWidth: 2,
      borderColor: palette().primary,
    })
    expect(column.getAttribute('data-pointer-events')).toBe('none')
    for (const other of [palette().surface, palette().surfaceSecondary, palette().primaryLight])
      expect(palette().primarySelected).not.toBe(other)
    // The hour lines go on over the tint, in a colour that shows on it.
    const lines = Array.from(column.children, style)
    expect(lines).toHaveLength(24)
    expect(new Set(lines.map((l) => l.borderTopColor))).toEqual(new Set([shadedLine(palette(), palette().primarySelected)]))
  })

  it('on today has a ring inside the fill, and on a weekend keeps the fill', () => {
    const { host } = week({ shadeWeekends: true, selectedDate: new Date(2026, 11, 26) })
    expect(style(heading(host, 6))).toMatchObject({ backgroundColor: palette().primary, borderWidth: 2, borderColor: palette().textOnAccent })
    const other = week({ shadeWeekends: true, selectedDate: new Date(2026, 11, 20) })
    expect(style(heading(other.host, 0)).backgroundColor).toBe(palette().primary)
    expect(style(heading(other.host, 0)).borderWidth).toBeUndefined()
  })

  it('has an offer of a new event that reads on the tint', () => {
    const { host } = week({ draft: { day: '2026-12-23', hour: 14 } })
    const block = byId(host, 'new-event-draft')!
    expect(style(block)).toMatchObject({ borderWidth: 2, borderColor: palette().primary, backgroundColor: palette().surface })
    for (const words of all(block, 'span'))
      expect(contrastRatio(style(words).color as string, palette().surface)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('the selected day', () => {
  it('marks nothing when it is in another week', () => {
    const { host } = week({ selectedDate: new Date(2026, 11, 30) })
    expect(byId(host, 'selected-column')).toBeNull()
    for (let i = 0; i < 7; i++) expect(heading(host, i).getAttribute('aria-selected')).toBe('false')
  })

  it('tints its cell of the all-day row, and the weather icon reads on the filled heading', () => {
    const { host } = week({ events: [ALL_DAY], forecast: [{ date: '2026-12-23', code: 0 }] })
    expect(style(byId(host, 'all-day-3'))).toMatchObject({ backgroundColor: palette().primarySelected, borderColor: palette().primary })
    expect(style(byId(host, 'all-day-2')).backgroundColor).toBeUndefined()
    expect(heading(host, 3).querySelector('i')!.getAttribute('data-color')).toBe(palette().textOnAccent)
  })
})

describe('a day heading', () => {
  it('is a button of at least 44 pt that opens its day, with the weather in its label', () => {
    const { host } = week({ forecast: [{ date: '2026-12-23', code: 0 }] })
    const head = heading(host, 3)
    expect(head.getAttribute('role')).toBe('button')
    expect(head.getAttribute('aria-label')).toBe('Open Wednesday, December 23, sunny, high 40')
    expect(heading(host, 0).getAttribute('aria-label')).toBe('Open Sunday, December 20')
    expect(style(head).minHeight).toBeGreaterThanOrEqual(44)
    click(head)
    expect(calls.onOpenDay.mock.calls).toEqual([[new Date(2026, 11, 23)]])
    expect(calls.onSelectDay).not.toHaveBeenCalled()
  })
})

describe('an empty slot', () => {
  it('can be scrolled clear of the floating Today and + buttons, also in the last hours', () => {
    const { host } = week()
    const scroll = host.querySelector('[data-scroll]')!
    expect(JSON.parse(scroll.getAttribute('data-scroll')!).paddingBottom).toBe(96)
  })

  const slot = (host: HTMLElement) => labelled(host, 'Create event on Wed 23 at 14h')

  it('a tap asks for the offer, not the form; VoiceOver opens the form at once', () => {
    const { host } = week()
    click(slot(host))
    expect(calls.onSelectSlot.mock.calls).toEqual([[new Date(2026, 11, 23), 14]])
    expect(calls.onCreateAtTime).not.toHaveBeenCalled()
    act(() => accessibilityTap(slot(host)))
    expect(calls.onCreateAtTime.mock.calls).toEqual([[new Date(2026, 11, 23), 14, 0]])
    expect(calls.onSelectSlot).toHaveBeenCalledTimes(1)
  })

  it('the offer stands at the hour, in the column, and opens the form', () => {
    const { host } = week({ draft: { day: '2026-12-23', hour: 14 } })
    const block = byId(host, 'new-event-draft')!
    expect(block.getAttribute('role')).toBe('button')
    expect(block.getAttribute('aria-label')).toBe('New event on Wednesday, December 23 at 14h')
    expect(all(block, 'span').map((s) => s.textContent)).toEqual(['+ New event', '14h'])
    expect(style(block)).toMatchObject({ top: 14 * 60, left: GUTTER + 3 * colWidth(), height: 60 })
    click(block)
    expect(calls.onCreateAtTime.mock.calls).toEqual([[new Date(2026, 11, 23), 14, 0]])
  })

  it('a narrow column has room for the words only', () => {
    h.width = 390
    const { host } = week({ draft: { day: '2026-12-23', hour: 14 } })
    expect(all(byId(host, 'new-event-draft')!, 'span').map((s) => s.textContent)).toEqual(['+ New event'])
  })

  it('shows no offer for a day of another week', () => {
    expect(byId(week({ draft: { day: '2026-12-30', hour: 14 } }).host, 'new-event-draft')).toBeNull()
  })

  it('keeps its words clear of an event over the top of the hour', () => {
    const early = { id: 'e', title: 'Choir', start_time: '2026-12-23T13:30:00', end_time: '2026-12-23T14:30:00' }
    const draft = { day: '2026-12-23', hour: 14 }
    expect(style(byId(week({ events: [early], draft }).host, 'new-event-draft')).justifyContent).toBe('flex-end')
    expect(style(byId(week({ draft }).host, 'new-event-draft')).justifyContent).toBe('flex-start')
  })

  it('a change of the selected day or of the offer draws no slot again', () => {
    const m = week()
    expect(h.slotRenders).toBe(168)
    m.rerender(view({ selectedDate: new Date(2026, 11, 24), draft: { day: '2026-12-24', hour: 9 } }))
    m.rerender(view({ selectedDate: new Date(2026, 11, 25), draft: null }))
    expect(h.slotRenders).toBe(168)
    // Another week does.
    m.rerender(view({ currentWeekStart: new Date(2026, 11, 27) }))
    expect(h.slotRenders).toBe(336)
  })
})

describe('the all-day row', () => {
  it('a tap on its empty part selects the day, a tap on an event opens the event only', () => {
    const { host } = week({ events: [ALL_DAY] })
    click(byId(host, 'select-all-day-4')!)
    expect(calls.onSelectDay.mock.calls).toEqual([[new Date(2026, 11, 24)]])
    calls.onSelectDay.mockClear()
    click(labelled(host, /^Grandma visits/))
    expect(calls.onSelectEvent).toHaveBeenCalledTimes(1)
    expect(calls.onSelectDay).not.toHaveBeenCalled()
    // The empty part is behind the events, never around them, and VoiceOver passes it by (the heading does this).
    expect(byId(host, 'select-all-day-2')!.querySelector('[aria-label]')).toBeNull()
    expect(byId(host, 'select-all-day-2')!.getAttribute('data-accessible')).toBe('false')
  })
})
