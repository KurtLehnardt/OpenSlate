import { describe, it, expect } from 'vitest'

/**
 * Re-implement parseSettings for isolated testing since it's not exported
 * from use-screensaver.tsx (it's a module-private function).
 * Logic is copied verbatim from the source.
 */

interface ScreensaverSettings {
  screensaver_idle_timeout: number
  screensaver_cycle_interval: number
  screensaver_transition: 'fade' | 'slide' | 'ken-burns'
  screensaver_photo_order: 'shuffle' | 'newest' | 'oldest'
}

const DEFAULTS: ScreensaverSettings = {
  screensaver_idle_timeout: 300000,
  screensaver_cycle_interval: 10000,
  screensaver_transition: 'fade',
  screensaver_photo_order: 'shuffle',
}

function parseSettings(settings: unknown): ScreensaverSettings {
  if (!settings || typeof settings !== 'object') return DEFAULTS
  const s = settings as Record<string, unknown>
  return {
    screensaver_idle_timeout:
      typeof s.screensaver_idle_timeout === 'number'
        ? s.screensaver_idle_timeout
        : DEFAULTS.screensaver_idle_timeout,
    screensaver_cycle_interval:
      typeof s.screensaver_cycle_interval === 'number'
        ? s.screensaver_cycle_interval
        : DEFAULTS.screensaver_cycle_interval,
    screensaver_transition:
      s.screensaver_transition === 'fade' ||
      s.screensaver_transition === 'slide' ||
      s.screensaver_transition === 'ken-burns'
        ? s.screensaver_transition
        : DEFAULTS.screensaver_transition,
    screensaver_photo_order:
      s.screensaver_photo_order === 'shuffle' ||
      s.screensaver_photo_order === 'newest' ||
      s.screensaver_photo_order === 'oldest'
        ? s.screensaver_photo_order
        : DEFAULTS.screensaver_photo_order,
  }
}

describe('parseSettings', () => {
  it('returns defaults when settings is null', () => {
    expect(parseSettings(null)).toEqual(DEFAULTS)
  })

  it('returns defaults when settings is undefined', () => {
    expect(parseSettings(undefined)).toEqual(DEFAULTS)
  })

  it('returns defaults when settings is a string', () => {
    expect(parseSettings('not an object')).toEqual(DEFAULTS)
  })

  it('returns defaults when settings is an empty object', () => {
    expect(parseSettings({})).toEqual(DEFAULTS)
  })

  it('parses valid settings correctly', () => {
    const input = {
      screensaver_idle_timeout: 60000,
      screensaver_cycle_interval: 5000,
      screensaver_transition: 'slide',
      screensaver_photo_order: 'newest',
    }
    expect(parseSettings(input)).toEqual(input)
  })

  it('uses default for invalid transition style', () => {
    const input = {
      screensaver_transition: 'wipe',
    }
    const result = parseSettings(input)
    expect(result.screensaver_transition).toBe('fade')
  })

  it('uses default for invalid photo order', () => {
    const input = {
      screensaver_photo_order: 'random',
    }
    const result = parseSettings(input)
    expect(result.screensaver_photo_order).toBe('shuffle')
  })

  it('uses default when timeout is a string instead of number', () => {
    const input = {
      screensaver_idle_timeout: '300000',
    }
    const result = parseSettings(input)
    expect(result.screensaver_idle_timeout).toBe(DEFAULTS.screensaver_idle_timeout)
  })

  it('accepts 0 as a valid timeout (means disabled)', () => {
    const input = { screensaver_idle_timeout: 0 }
    const result = parseSettings(input)
    expect(result.screensaver_idle_timeout).toBe(0)
  })

  it('accepts ken-burns as transition style', () => {
    const input = { screensaver_transition: 'ken-burns' }
    const result = parseSettings(input)
    expect(result.screensaver_transition).toBe('ken-burns')
  })

  it('accepts oldest as photo order', () => {
    const input = { screensaver_photo_order: 'oldest' }
    const result = parseSettings(input)
    expect(result.screensaver_photo_order).toBe('oldest')
  })

  it('mixes valid and invalid fields correctly', () => {
    const input = {
      screensaver_idle_timeout: 120000,
      screensaver_cycle_interval: 'bad',
      screensaver_transition: 'slide',
      screensaver_photo_order: 'invalid',
    }
    const result = parseSettings(input)
    expect(result.screensaver_idle_timeout).toBe(120000)
    expect(result.screensaver_cycle_interval).toBe(DEFAULTS.screensaver_cycle_interval)
    expect(result.screensaver_transition).toBe('slide')
    expect(result.screensaver_photo_order).toBe(DEFAULTS.screensaver_photo_order)
  })
})
