// @vitest-environment jsdom
/** Every text of the Today screen on what it stands on, in every theme: 4.5:1 or more (docs/specs/today-screen.md 11). */
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { EVENT_COLOR_OPTIONS } from '../../lib/event-colors'
import { SWATCH_TOKENS } from '../../lib/meal-plan/categories'
import { contrastRatio, mixHex } from '../../theme/color-math'
import { THEME_LIST } from '../../theme/themes'
import type { Palette } from '../../theme/colors'
import { mount } from '../testing/mount'

/** The theme that is drawn, the colour the chip's icon got, and whether the last update of the forecast failed. */
const h = vi.hoisted(() => ({ colors: null as unknown, icon: '', day: null as unknown, failed: true }))
const DAY = { date: '2026-12-01', code: 0, high: 54, low: 38 }

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('../household/MemberAvatarStack', () => ({ MemberAvatarStack: () => null }))
vi.mock('../../theme', async () => ({ useAppTheme: () => ({ colors: h.colors, accent: (h.colors as Palette | null)?.primary }), withAlpha: () => '', MIN_TAP_TARGET: 44 }))
vi.mock('@expo/vector-icons', () => ({ Ionicons: (p: { color: string }) => ((h.icon = p.color), null) }))
vi.mock('../weather/WeatherIcon', () => ({ WeatherIcon: (p: { color: string }) => ((h.icon = p.color), null) }))
vi.mock('../weather/ForecastSheet', () => ({ ForecastSheet: () => null }))
vi.mock('../../hooks/useHouseholdToday', () => ({ useHouseholdToday: () => '2026-12-01' }))
vi.mock('../../hooks/useWeather', () => ({
  useWeather: () => ({ settings: { enabled: true, unit: 'f', place: { name: 'X', lat: 0, lon: 0 } }, days: h.day ? [h.day] : [], fetchedAt: 1, zone: null, failure: h.failed ? { message: 'x' } : null }),
  useWeatherRefreshNow: () => async () => {},
}))

const { CHIP_TINT } = await import('./AgendaRows')
const { WeatherChip, WallWeatherChip } = await import('../weather/WeatherChip')
const AA_TEXT = 4.5

/** The chip as it is drawn: its words and icon on its fill, with any fading of the whole chip taken into account. */
function drawnChip(p: Palette, chip: Parameters<typeof createElement>[0], props: object | null) {
  h.colors = p
  const m = mount(createElement(chip, props))
  const button = m.host.querySelector<HTMLElement>('[role=button]')!
  const { backgroundColor, opacity = 1 } = JSON.parse(button.dataset.style!)
  const words = JSON.parse(button.querySelector<HTMLElement>('span')!.dataset.style!).color as string
  m.unmount()
  const seen = (c: string) => mixHex(p.background, c, opacity)
  return { words, icon: h.icon, ratios: [contrastRatio(seen(words), seen(backgroundColor)), contrastRatio(seen(h.icon), seen(backgroundColor))] }
}

describe.each(THEME_LIST.map((t) => [t.name, t.palette] as const))('%s', (_, p) => {
  it.each([
    ['date, clock, titles', 'textPrimary', 'background'],
    ['times, day names', 'textSecondary', 'background'],
    ['footer', 'primaryDark', 'background'],
    ['a running event', 'textPrimary', 'surface'],
    ['until when', 'textSecondary', 'surface'],
    ['Now', 'primaryDark', 'surface'],
    ['the large card', 'textPrimary', 'primaryLight'],
    ['Next, in 48 minutes', 'primaryDark', 'primaryLight'],
    ['+2', 'textPrimary', 'surfaceSecondary'],
    ['all chores done', 'successText', 'surface'],
  ] as const)('%s', (_what, text, on) => expect(contrastRatio(p[text], p[on])).toBeGreaterThanOrEqual(AA_TEXT))

  const look = { icon: 32, text: 26, factor: 1 }
  const forecast = { weather: null as unknown, todayKey: '2026-12-01', today: DAY }
  it.each([
    ['on the calendar', DAY, () => drawnChip(p, WeatherChip, null)],
    ['on the calendar, without a forecast for the day', null, () => drawnChip(p, WeatherChip, null)],
    ['on Today', DAY, () => drawnChip(p, WallWeatherChip, { look, forecast: { ...forecast, weather: { settings: { enabled: true, place: { name: 'X' } }, days: [DAY], fetchedAt: 1, failure: { message: 'x' } } } })],
  ])('the weather chip that is out of date %s', (_where, day, draw) => {
    h.day = day
    const { words, icon, ratios } = draw()
    // Muted, and still readable.
    expect([words, icon]).toEqual([p.textSecondary, p.textSecondary])
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it('the dinner tile, in every colour its category can have', () => {
    // Label, dish and side dishes: textSecondary has only 4.2:1 on a tint in the light theme.
    for (const { tint } of Object.values(SWATCH_TOKENS)) expect(contrastRatio(p.textPrimary, p[tint]), tint).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it('the Add button and the Plan button', () => {
    expect(contrastRatio(p.textOnAccent, p.primary)).toBeGreaterThanOrEqual(AA_TEXT)
    expect(contrastRatio(p.primaryDark, p.primaryLight)).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it('all-day events, in every colour an event can have', () => {
    const colors = [...EVENT_COLOR_OPTIONS.map((o) => o.value), ...Object.values(SWATCH_TOKENS).map((s) => p[s.color]), p.primary]
    for (const color of colors) expect(contrastRatio(p.textPrimary, mixHex(p.background, color, CHIP_TINT)), color).toBeGreaterThanOrEqual(AA_TEXT)
  })
})
