import { describe, expect, it } from 'vitest'
import { INITIAL_THEME_STATE, themeReducer, type ThemeAction } from './provider-state'
import { parseThemeMode, clearLegacyAccent, LEGACY_ACCENT_KEY } from './mode-codec'
import { DEFAULT_THEME_MODE } from './themes'

const run = (...actions: ThemeAction[]) => actions.reduce(themeReducer, INITIAL_THEME_STATE)

describe('ThemeProvider state', () => {
  it('starts on the default, not loaded', () => {
    expect(INITIAL_THEME_STATE).toEqual({ mode: DEFAULT_THEME_MODE, loaded: false, chosen: false })
  })

  it('takes the stored mode when it loads', () => {
    expect(run({ type: 'loaded', stored: 'sepia' })).toEqual({ mode: 'sepia', loaded: true, chosen: false })
  })

  it('a choice made before the load finishes wins over the stored value', () => {
    const s = run({ type: 'choose', mode: 'high-contrast' }, { type: 'loaded', stored: 'sepia' })
    expect(s.mode).toBe('high-contrast')
    expect(s.loaded).toBe(true)
  })

  it('a choice after the load replaces the stored value', () => {
    expect(run({ type: 'loaded', stored: 'sepia' }, { type: 'choose', mode: 'light' }).mode).toBe('light')
  })

  it('a failed load keeps the default and still unblocks rendering', () => {
    expect(run({ type: 'load-failed' })).toEqual({ mode: DEFAULT_THEME_MODE, loaded: true, chosen: false })
  })

  it('an unknown stored id falls back to the default through parseThemeMode', () => {
    expect(run({ type: 'loaded', stored: parseThemeMode('solarized') }).mode).toBe(DEFAULT_THEME_MODE)
  })
})

describe('legacy accent cleanup', () => {
  it('deletes the old accent key', async () => {
    const deleted: string[] = []
    await clearLegacyAccent(async (k) => {
      deleted.push(k)
    })
    expect(deleted).toEqual([LEGACY_ACCENT_KEY])
    expect(LEGACY_ACCENT_KEY).toBe('skylite_accent_color')
  })
})
