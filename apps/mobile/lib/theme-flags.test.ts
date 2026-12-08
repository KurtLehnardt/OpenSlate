import { describe, expect, it } from 'vitest'
import { parseThemeMode } from '../theme/mode-codec'
import { THEME_MODES } from '../theme/themes'
import { BETA_THEME_MODES, THEMES_BETA_ENABLED, effectiveMode, selectableModes } from './theme-flags'

describe('theme beta flag', () => {
  it('ships with Dark and Auto offered', () => {
    expect(THEMES_BETA_ENABLED).toBe(true)
    expect([...BETA_THEME_MODES]).toEqual(['dark', 'auto'])
  })

  it('offers every mode by default, and only the light-family themes with the flag off', () => {
    expect([...selectableModes()]).toEqual([...THEME_MODES])
    expect([...selectableModes(false)]).toEqual(['light', 'high-contrast', 'sepia', 'pastel'])
  })

  it('offers every mode when enabled', () => {
    expect([...selectableModes(true)]).toEqual([...THEME_MODES])
  })

  it('the registry and parser still accept the hidden modes', () => {
    expect(parseThemeMode('dark')).toBe('dark')
    expect(parseThemeMode('auto')).toBe('auto')
  })

  it('applies a hidden stored mode as the default only while hidden', () => {
    expect(effectiveMode('dark', false)).toBe('pastel')
    expect(effectiveMode('auto', false)).toBe('pastel')
    expect(effectiveMode('sepia', false)).toBe('sepia')
    expect(effectiveMode('dark', true)).toBe('dark')
    expect(effectiveMode('auto', true)).toBe('auto')
  })
})
