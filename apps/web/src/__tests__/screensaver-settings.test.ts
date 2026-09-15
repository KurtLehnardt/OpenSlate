import { describe, it, expect } from 'vitest'
import {
  parseSettings,
  SCREENSAVER_DEFAULTS,
} from '@/lib/screensaver-settings'

describe('parseSettings -- non-object input', () => {
  it('returns defaults for null', () => {
    expect(parseSettings(null)).toEqual(SCREENSAVER_DEFAULTS)
  })

  it('returns defaults for undefined', () => {
    expect(parseSettings(undefined)).toEqual(SCREENSAVER_DEFAULTS)
  })

  it('returns defaults for a string', () => {
    expect(parseSettings('not an object')).toEqual(SCREENSAVER_DEFAULTS)
  })

  it('returns defaults for a number', () => {
    expect(parseSettings(42)).toEqual(SCREENSAVER_DEFAULTS)
  })

  it('returns defaults for an empty object', () => {
    expect(parseSettings({})).toEqual(SCREENSAVER_DEFAULTS)
  })
})

describe('parseSettings -- valid input', () => {
  it('passes through a fully populated settings object', () => {
    const input = {
      screensaver_idle_timeout: 60000,
      screensaver_cycle_interval: 5000,
      screensaver_transition: 'slide',
      screensaver_photo_order: 'newest',
    }
    expect(parseSettings(input)).toEqual(input)
  })

  it('ignores unrelated household settings keys', () => {
    expect(
      parseSettings({ time_format: '24h', theme: 'dark' })
    ).toEqual(SCREENSAVER_DEFAULTS)
  })

  it('accepts every transition style', () => {
    for (const style of ['fade', 'slide', 'ken-burns']) {
      expect(
        parseSettings({ screensaver_transition: style }).screensaver_transition
      ).toBe(style)
    }
  })

  it('accepts every photo order', () => {
    for (const order of ['shuffle', 'newest', 'oldest']) {
      expect(
        parseSettings({ screensaver_photo_order: order }).screensaver_photo_order
      ).toBe(order)
    }
  })

  it('accepts 0 as a timeout (screensaver disabled)', () => {
    expect(parseSettings({ screensaver_idle_timeout: 0 }).screensaver_idle_timeout).toBe(0)
  })
})

describe('parseSettings -- malformed fields', () => {
  it('falls back for an unrecognised transition style', () => {
    expect(
      parseSettings({ screensaver_transition: 'wipe' }).screensaver_transition
    ).toBe(SCREENSAVER_DEFAULTS.screensaver_transition)
  })

  it('falls back for an unrecognised photo order', () => {
    expect(
      parseSettings({ screensaver_photo_order: 'random' }).screensaver_photo_order
    ).toBe(SCREENSAVER_DEFAULTS.screensaver_photo_order)
  })

  it('falls back when a numeric field arrives as a string', () => {
    expect(
      parseSettings({ screensaver_idle_timeout: '300000' })
        .screensaver_idle_timeout
    ).toBe(SCREENSAVER_DEFAULTS.screensaver_idle_timeout)
  })

  it('falls back for NaN rather than propagating it', () => {
    expect(
      parseSettings({ screensaver_cycle_interval: NaN })
        .screensaver_cycle_interval
    ).toBe(SCREENSAVER_DEFAULTS.screensaver_cycle_interval)
  })

  it('falls back for Infinity rather than propagating it', () => {
    expect(
      parseSettings({ screensaver_idle_timeout: Infinity })
        .screensaver_idle_timeout
    ).toBe(SCREENSAVER_DEFAULTS.screensaver_idle_timeout)
  })

  it('falls back for null fields', () => {
    expect(
      parseSettings({
        screensaver_transition: null,
        screensaver_idle_timeout: null,
      })
    ).toEqual(SCREENSAVER_DEFAULTS)
  })

  it('recovers each field independently', () => {
    const result = parseSettings({
      screensaver_idle_timeout: 120000,
      screensaver_cycle_interval: 'bad',
      screensaver_transition: 'slide',
      screensaver_photo_order: 'invalid',
    })
    expect(result).toEqual({
      screensaver_idle_timeout: 120000,
      screensaver_cycle_interval: SCREENSAVER_DEFAULTS.screensaver_cycle_interval,
      screensaver_transition: 'slide',
      screensaver_photo_order: SCREENSAVER_DEFAULTS.screensaver_photo_order,
    })
  })
})

describe('parseSettings -- purity', () => {
  it('does not hand back the shared defaults object for callers to mutate', () => {
    const result = parseSettings({ screensaver_idle_timeout: 1000 })
    expect(result).not.toBe(SCREENSAVER_DEFAULTS)
  })

  it('does not mutate its input', () => {
    const input = { screensaver_transition: 'wipe' }
    parseSettings(input)
    expect(input).toEqual({ screensaver_transition: 'wipe' })
  })
})
