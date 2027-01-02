// @vitest-environment jsdom
/**
 * The time on a week view block: never cut short. A phone's columns leave it out (the block's place in the grid
 * shows it); wider screens say AM or PM once and may wrap, and leave it out where it still does not fit. VoiceOver
 * reads the whole time everywhere.
 */
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'
import { formatTime, formatTimeRange } from '../../lib/dates'
import { THEMES } from '../../theme/themes'

const h = vi.hoisted(() => ({ bp: 'expanded', width: 932 }))

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('../../theme', () => ({
  useAppTheme: () => ({ accent: THEMES.light.palette.accent, colors: THEMES.light.palette }),
  readableOnLoose: (c: string) => c,
  withAlpha: (c: string) => c,
}))
vi.mock('../../hooks/useBreakpoint', () => ({ useBreakpoint: () => ({ width: h.width, breakpoint: h.bp }) }))
vi.mock('../../hooks/useLayoutWidth', () => ({ useLayoutWidth: () => [h.width, () => {}] }))
vi.mock('../../hooks/usePeriodSwipe', () => ({ usePeriodSwipe: () => ({ panHandlers: {}, accessibilityAction: () => {} }) }))
vi.mock('../../hooks/useTimeFormat', () => ({
  useTimeFormat: () => ({
    formatTime: (d: Date) => formatTime(d, '12h'),
    formatTimeRange: (a: Date, b: Date | null, o?: { separator?: string }) => formatTimeRange(a, b, '12h', o),
    formatHour: (n: number) => `${n}h`,
  }),
}))

const { default: WeekView } = await import('./WeekView')

const event = (id: string, title: string, day: number, from: string, to: string) => ({
  id, title, start_time: `2027-01-0${day}T${from}:00`, end_time: `2027-01-0${day}T${to}:00`,
})
const EVENTS = [
  event('a', 'Yoga', 4, '08:00', '09:00'),
  event('b', 'Hike', 5, '10:30', '12:00'),
  event('c', 'Bank', 6, '10:00', '10:45'),
]
const noop = () => {}

function week(bp: string, width: number) {
  h.bp = bp
  h.width = width
  const { host } = mount(createElement(WeekView, { events: EVENTS, currentWeekStart: new Date(2027, 0, 3), selectedDate: new Date(2027, 0, 3), onSelectEvent: noop, onCreateAtTime: noop, onWeekChange: noop, onSelectSlot: noop, onSelectDay: noop, onOpenDay: noop }))
  const block = (title: string) => host.querySelector<HTMLElement>(`[aria-label^="${title},"]`)!
  /** The time line of a block, the text after its title. */
  const time = (title: string) => block(title).querySelectorAll('span')[1] as HTMLElement | undefined
  /** Its words, with the no-break spaces shown as "_". */
  const words = (title: string) => time(title)?.textContent?.replace(/\u00a0/g, '_')
  return { block, time, words }
}

describe('the time on a week view block', () => {
  it('on a 13-inch iPad says AM once and fits on one line, and keeps AM with its time', () => {
    const { time, words } = week('expanded', 932)
    expect(words('Yoga')).toBe('8:00 to 9:00_AM')
    expect(words('Bank')).toBe('10:00 to 10:45_AM')
    expect(time('Bank')?.getAttribute('data-lines')).toBe('1')
    expect(words('Hike')).toBe('10:30_AM to 12:00_PM')
    expect(time('Hike')?.getAttribute('data-lines')).toBe('2')
  })

  it('on an iPad 768pt wide wraps, and leaves out what a short block cannot hold', () => {
    const { time } = week('medium', 768)
    expect(time('Hike')?.getAttribute('data-lines')).toBe('2')
    expect(time('Bank')).toBeUndefined()
  })

  it('is left out on a phone', () => {
    const { time } = week('compact', 402)
    for (const title of ['Yoga', 'Hike', 'Bank']) expect(time(title), title).toBeUndefined()
  })

  it.each([['compact', 402], ['medium', 768]] as const)('is read in full by VoiceOver, %s', (bp, width) => {
    expect(week(bp, width).block('Bank').getAttribute('aria-label')).toBe('Bank, 10:00 AM to 10:45 AM')
  })
})
