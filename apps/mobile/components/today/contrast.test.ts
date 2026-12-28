/** Every text of the Today screen on what it stands on, in every theme: 4.5:1 or more (docs/specs/today-screen.md 11). */
import { describe, expect, it, vi } from 'vitest'
import { EVENT_COLOR_OPTIONS } from '../../lib/event-colors'
import { SWATCH_TOKENS } from '../../lib/meal-plan/categories'
import { contrastRatio, mixHex } from '../../theme/color-math'
import { THEME_LIST } from '../../theme/themes'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('../household/MemberAvatarStack', () => ({ MemberAvatarStack: () => null }))
vi.mock('../../theme', async () => ({ useAppTheme: () => ({}), withAlpha: () => '' }))

const { CHIP_TINT } = await import('./AgendaRows')
const AA_TEXT = 4.5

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
