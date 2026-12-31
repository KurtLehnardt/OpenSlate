// @vitest-environment jsdom
/**
 * The calendar display settings (#254) as a person meets them: the Calendar group on Settings > Appearance, and the
 * weekday chips of the repeat editor, the task form and sleep mode, which stand in the order of the chosen week
 * without changing what they save.
 */
import { act, createElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../testing/mount'
import type { CalendarDisplay } from '../../lib/calendar-display'

const h = vi.hoisted(() => ({
  display: { weekStart: null, dimPast: false, shadeWeekends: false } as CalendarDisplay,
  saved: [] as object[],
  sleepPatches: [] as { days?: number[] }[],
  days: [1, 2] as number[],
}))

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => {} }) }))
vi.mock('../../theme', async () => ({
  ...(await import('../../theme/spacing')),
  ...(await import('../../theme/color-math')),
  THEMES: (await import('../../theme/themes')).THEMES,
  useAppTheme: () => ({ colors: new Proxy({}, { get: (_t, k) => String(k) }), accent: 'accent', themeName: 'light' }),
}))
vi.mock('../layout/ScreenContainer', async () => {
  const { createElement: el } = await import('react')
  return { ScreenContainer: ({ children }: { children?: ReactNode }) => el('div', null, children), useContentStyle: () => ({}) }
})
vi.mock('../../hooks/useCalendarDisplay', () => ({
  useCalendarDisplay: () => ({ ...h.display, loaded: true }),
  useSetCalendarDisplay: () => async (change: object) => void h.saved.push(change),
}))
vi.mock('../../hooks/useTextDisplay', () => ({
  useTextDisplay: () => ({ textSize: 'normal', spacing: 'compact' }),
  useSetTextDisplay: () => async () => {},
}))
vi.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ mode: 'auto', setMode: () => {} }) }))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ household: { timezone: 'UTC' } }) }))
vi.mock('../../hooks/useCelebrationLevel', () => ({ useCelebrationLevel: () => ({ level: 'all', setLevel: async () => {} }) }))
vi.mock('../../hooks/useCountdowns', () => ({ useCountdownsAlways: () => ({ always: false, setAlways: async () => {} }) }))
vi.mock('../../hooks/useTimeFormat', () => ({
  useTimeFormat: () => ({ preference: 'auto', setPreference: async () => {}, formatTime: () => '3 PM', formatTimeRange: () => '5 PM - 6 PM', formatHHmm: (v: string) => v, timeOptions: () => [] }),
}))
vi.mock('../../hooks/useNotificationScheduler', () => ({ rescheduleNotifications: () => {} }))
vi.mock('../../lib/theme-flags', () => ({ selectableModes: () => ['auto'] }))
vi.mock('../../hooks/useAdminGate', () => ({ useAdminGate: () => ({ allowed: true }) }))
vi.mock('../../lib/pin-guard', () => ({ requireAdminAccess: async () => true }))
vi.mock('../../hooks/useSleepSettings', () => ({
  useSleepSettings: () => ({
    settings: { enabled: true, bedtime: '20:00', wakeTime: '06:00', days: h.days, showClock: false },
    loading: false,
    update: async (patch: (cur: { days: number[] }) => { days: number[] }) => void h.sleepPatches.push(patch({ days: h.days })),
  }),
}))

const { default: AppearanceScreen } = await import('../../app/settings/appearance')
const { default: SleepScreen } = await import('../../app/settings/sleep')
const { CustomRepeatEditor } = await import('../events/CustomRepeatEditor')
const { TaskScheduleFields } = await import('../tasks/TaskScheduleFields')
const { DEFAULT_SCHEDULE_FORM } = await import('../../lib/task-form-schedule')

beforeEach(() => {
  h.display = { weekStart: null, dimPast: false, shadeWeekends: false }
  h.saved = []
  h.sleepPatches = []
  h.days = [1, 2]
})

const labelled = (host: HTMLElement, label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!
const style = (el: Element) => JSON.parse(el.getAttribute('data-style') ?? '{}') as { minHeight?: number }
const press = (host: HTMLElement, label: string) => act(async () => labelled(host, label).click())

const USUAL = 'Week starts on: Usual. Calendar from Sunday, meal plan from Monday'
const CHOICES = [USUAL, 'Week starts on: Sunday', 'Week starts on: Monday', 'Week starts on: Saturday']

describe('Settings > Appearance > Calendar', () => {
  it('offers the week start as radios of at least 44 points, the stored one selected', () => {
    h.display = { ...h.display, weekStart: 6 }
    const { host } = mount(createElement(AppearanceScreen))
    expect(Array.from(host.querySelectorAll('[role="header"]')).map((e) => e.textContent)).toContain('Calendar')
    const radios = CHOICES.map((l) => labelled(host, l))
    expect(radios.map((r) => r.getAttribute('role'))).toEqual(['radio', 'radio', 'radio', 'radio'])
    expect(radios.map((r) => r.getAttribute('aria-selected'))).toEqual(['false', 'false', 'false', 'true'])
    for (const r of radios) expect(style(r).minHeight).toBeGreaterThanOrEqual(44)
  })

  it('saves the chosen day, and Usual forgets it', async () => {
    const { host } = mount(createElement(AppearanceScreen))
    expect(labelled(host, USUAL).getAttribute('aria-selected')).toBe('true')
    for (const l of [CHOICES[2], CHOICES[1], CHOICES[3], CHOICES[0]]) await press(host, l)
    expect(h.saved).toEqual([{ weekStart: 1 }, { weekStart: 0 }, { weekStart: 6 }, { weekStart: null }])
  })

  it.each([
    ['Dim past events', 'dimPast'],
    ['Shade weekends', 'shadeWeekends'],
  ] as const)('%s is a switch of at least 44 points that saves', async (label, key) => {
    const off = mount(createElement(AppearanceScreen))
    const row = labelled(off.host, label)
    expect([row.getAttribute('role'), row.getAttribute('aria-checked')]).toEqual(['switch', 'false'])
    expect(style(row).minHeight).toBeGreaterThanOrEqual(44)
    await press(off.host, label)
    expect(h.saved).toEqual([{ [key]: true }])
    off.unmount()
    h.display = { ...h.display, [key]: true }
    expect(labelled(mount(createElement(AppearanceScreen)).host, label).getAttribute('aria-checked')).toBe('true')
  })
})

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SHORT = DAYS.map((d) => d.slice(0, 3))
/** The weekday chips in the order drawn. */
const chips = (host: HTMLElement, names: string[]) =>
  Array.from(host.querySelectorAll('[role="checkbox"]'))
    .map((e) => e.getAttribute('aria-label')!)
    .filter((l) => names.includes(l))
const from = (names: string[], start: number) => [...names.slice(start), ...names.slice(0, start)]

describe.each([
  [null, 0],
  [0, 0],
  [1, 1],
  [6, 6],
] as const)('weekday chips, week start %s', (weekStart, first) => {
  beforeEach(() => {
    h.display = { ...h.display, weekStart }
  })

  it('the custom repeat editor: order follows, the chosen days are the same', () => {
    const changes: unknown[] = []
    const { host } = mount(
      createElement(CustomRepeatEditor, {
        value: { freq: 'WEEKLY', interval: 1, byDay: ['SU', 'MO'], end: { kind: 'never' } },
        startDate: '2026-12-27',
        onChange: (v) => void changes.push(v),
      })
    )
    expect(chips(host, DAYS)).toEqual(from(DAYS, first))
    expect(DAYS.filter((d) => labelled(host, d).getAttribute('aria-checked') === 'true')).toEqual(['Sunday', 'Monday'])
    act(() => labelled(host, 'Saturday').click())
    expect(changes).toEqual([{ freq: 'WEEKLY', interval: 1, byDay: ['SU', 'MO', 'SA'], end: { kind: 'never' } }])
  })

  it('the task form: order follows, and the days are saved in the usual order', () => {
    const changes: { weekdays: string[] }[] = []
    const { host } = mount(
      createElement(TaskScheduleFields, {
        form: { ...DEFAULT_SCHEDULE_FORM, repeat: 'weekdays', weekdays: ['SU', 'MO'] },
        today: '2026-12-26',
        onChange: (v) => void changes.push(v),
      })
    )
    expect(chips(host, DAYS)).toEqual(from(DAYS, first))
    act(() => labelled(host, 'Saturday').click())
    expect(changes[0].weekdays).toEqual(['SU', 'MO', 'SA'])
  })

  it('the sleep mode nights: order follows, the stored days stay weekday numbers', async () => {
    const { host } = mount(createElement(SleepScreen))
    expect(chips(host, SHORT)).toEqual(from(SHORT, first))
    await press(host, 'Sat')
    expect(h.sleepPatches).toEqual([{ days: [1, 2, 6] }])
  })
})
