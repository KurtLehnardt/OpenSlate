import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  toUTC,
  toHouseholdTime,
  formatEventTime,
  isDSTTransition,
  getTimezoneOffsetMinutes,
} from '../utils/timezone'

/**
 * Every assertion here is written to be independent of the machine's own
 * timezone: inputs are built with `Date.UTC(...)` and outputs are compared as
 * ISO strings. The vitest config additionally pins TZ to a non-UTC zone so
 * that any accidental reliance on the host zone shows up as a failure rather
 * than passing silently on a UTC CI runner.
 */

/** Build the "wall clock" Date that `toUTC` expects (UTC components = wall clock). */
function wall(
  y: number,
  m: number,
  d: number,
  h = 0,
  min = 0,
  s = 0
): Date {
  return new Date(Date.UTC(y, m - 1, d, h, min, s))
}

afterEach(() => {
  vi.useRealTimers()
})

describe('toUTC -- whole-hour zones', () => {
  it('converts a UTC wall clock to itself', () => {
    expect(toUTC(wall(2024, 1, 15, 12, 0), 'UTC').toISOString()).toBe(
      '2024-01-15T12:00:00.000Z'
    )
  })

  it('converts a winter New York wall clock using EST (-5)', () => {
    expect(
      toUTC(wall(2024, 1, 15, 9, 0), 'America/New_York').toISOString()
    ).toBe('2024-01-15T14:00:00.000Z')
  })

  it('converts a summer New York wall clock using EDT (-4)', () => {
    expect(
      toUTC(wall(2024, 7, 15, 9, 0), 'America/New_York').toISOString()
    ).toBe('2024-07-15T13:00:00.000Z')
  })

  it('converts an eastern whole-hour zone', () => {
    expect(toUTC(wall(2024, 1, 15, 12, 0), 'Asia/Tokyo').toISOString()).toBe(
      '2024-01-15T03:00:00.000Z'
    )
  })
})

describe('toUTC -- half- and quarter-hour zones', () => {
  // Regression guard: parsing "GMT-3:30" as parseInt('-3') * 60 + parseInt('30')
  // yields -150 minutes instead of -210, silently shifting every negative
  // half-hour zone by twice its minute component.
  it('IST (+5:30) -- positive half-hour offset', () => {
    expect(
      toUTC(wall(2024, 1, 15, 12, 0), 'Asia/Kolkata').toISOString()
    ).toBe('2024-01-15T06:30:00.000Z')
  })

  it('NST (-3:30) -- negative half-hour offset applies the sign to the minutes too', () => {
    expect(
      toUTC(wall(2024, 1, 15, 12, 0), 'America/St_Johns').toISOString()
    ).toBe('2024-01-15T15:30:00.000Z')
  })

  it('NDT (-2:30) -- negative half-hour offset during DST', () => {
    expect(
      toUTC(wall(2024, 7, 15, 12, 0), 'America/St_Johns').toISOString()
    ).toBe('2024-07-15T14:30:00.000Z')
  })

  it('Marquesas (-9:30) -- negative half-hour offset with no DST', () => {
    expect(
      toUTC(wall(2024, 1, 15, 12, 0), 'Pacific/Marquesas').toISOString()
    ).toBe('2024-01-15T21:30:00.000Z')
  })

  it('NPT (+5:45) -- quarter-hour offset', () => {
    expect(
      toUTC(wall(2024, 1, 15, 12, 0), 'Asia/Kathmandu').toISOString()
    ).toBe('2024-01-15T06:15:00.000Z')
  })

  it('Chatham (-/+12:45) -- quarter-hour offset east of Greenwich', () => {
    expect(
      toUTC(wall(2024, 1, 15, 12, 0), 'Pacific/Chatham').toISOString()
    ).toBe('2024-01-14T22:15:00.000Z')
  })
})

describe('toUTC -- DST transitions', () => {
  // US spring forward 2024: 02:00 EST -> 03:00 EDT on March 10 (07:00Z).
  it('uses EST for a wall clock before the spring-forward boundary', () => {
    expect(
      toUTC(wall(2024, 3, 10, 1, 30), 'America/New_York').toISOString()
    ).toBe('2024-03-10T06:30:00.000Z')
  })

  it('uses EDT for a wall clock after the spring-forward boundary', () => {
    // Resolving the offset at the wall-clock stand-in instant would still see
    // EST here and land an hour late (08:30Z).
    expect(
      toUTC(wall(2024, 3, 10, 3, 30), 'America/New_York').toISOString()
    ).toBe('2024-03-10T07:30:00.000Z')
  })

  it('uses EDT later on spring-forward day', () => {
    expect(
      toUTC(wall(2024, 3, 10, 14, 0), 'America/New_York').toISOString()
    ).toBe('2024-03-10T18:00:00.000Z')
  })

  // US fall back 2024: 02:00 EDT -> 01:00 EST on November 3 (06:00Z).
  it('uses EDT for a wall clock before the fall-back boundary', () => {
    expect(
      toUTC(wall(2024, 11, 3, 0, 30), 'America/New_York').toISOString()
    ).toBe('2024-11-03T04:30:00.000Z')
  })

  it('uses EST for a wall clock after the fall-back boundary', () => {
    // A single-pass lookup sees EDT here and lands an hour early (07:30Z).
    expect(
      toUTC(wall(2024, 11, 3, 3, 30), 'America/New_York').toISOString()
    ).toBe('2024-11-03T08:30:00.000Z')
  })

  it('resolves an ambiguous (repeated) wall clock to the first occurrence', () => {
    expect(
      toUTC(wall(2024, 11, 3, 1, 30), 'America/New_York').toISOString()
    ).toBe('2024-11-03T05:30:00.000Z')
  })

  it('handles the southern-hemisphere transition direction too', () => {
    // Sydney falls back 03:00 AEDT -> 02:00 AEST on 2024-04-07 (16:00Z Apr 6).
    expect(
      toUTC(wall(2024, 4, 7, 10, 0), 'Australia/Sydney').toISOString()
    ).toBe('2024-04-07T00:00:00.000Z')
  })
})

describe('toUTC -- offset is resolved at the target instant, not at "now"', () => {
  it('uses EST for a January wall clock even when the clock says July', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2024-07-04T12:00:00Z'))

    expect(
      toUTC(wall(2024, 1, 15, 9, 0), 'America/New_York').toISOString()
    ).toBe('2024-01-15T14:00:00.000Z')
  })

  it('uses EDT for a July wall clock even when the clock says January', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2024-01-04T12:00:00Z'))

    expect(
      toUTC(wall(2024, 7, 15, 9, 0), 'America/New_York').toISOString()
    ).toBe('2024-07-15T13:00:00.000Z')
  })
})

describe('toUTC -- unrecognised zones', () => {
  it('returns the input unchanged rather than throwing', () => {
    const input = wall(2024, 1, 15, 12, 0)
    expect(toUTC(input, 'Not/AZone').toISOString()).toBe(input.toISOString())
  })
})

describe('getTimezoneOffsetMinutes', () => {
  it('reports whole-hour offsets', () => {
    expect(
      getTimezoneOffsetMinutes(new Date('2024-01-15T12:00:00Z'), 'America/New_York')
    ).toBe(-300)
  })

  it('reports negative half-hour offsets with the sign on the minutes', () => {
    expect(
      getTimezoneOffsetMinutes(new Date('2024-01-15T12:00:00Z'), 'America/St_Johns')
    ).toBe(-210)
  })

  it('reports positive half-hour offsets', () => {
    expect(
      getTimezoneOffsetMinutes(new Date('2024-01-15T12:00:00Z'), 'Asia/Kolkata')
    ).toBe(330)
  })

  it('reports zero for UTC rather than null', () => {
    expect(
      getTimezoneOffsetMinutes(new Date('2024-01-15T12:00:00Z'), 'UTC')
    ).toBe(0)
  })

  it('returns null for an unrecognised zone', () => {
    expect(
      getTimezoneOffsetMinutes(new Date('2024-01-15T12:00:00Z'), 'Not/AZone')
    ).toBeNull()
  })
})

describe('toHouseholdTime', () => {
  it('reads back the household wall clock from a UTC instant', () => {
    const d = toHouseholdTime(new Date('2024-01-15T14:00:00Z'), 'America/New_York')
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([2024, 1, 15])
    expect([d.getHours(), d.getMinutes()]).toEqual([9, 0])
  })

  it('applies the half-hour offset for IST', () => {
    const d = toHouseholdTime(new Date('2024-01-15T06:30:00Z'), 'Asia/Kolkata')
    expect([d.getHours(), d.getMinutes()]).toEqual([12, 0])
  })

  it('rolls the date backwards when the household is west of the date line', () => {
    const d = toHouseholdTime(new Date('2024-01-15T02:00:00Z'), 'America/Los_Angeles')
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([2024, 1, 14])
    expect(d.getHours()).toBe(18)
  })

  it('renders midnight as hour 0, not 24', () => {
    const d = toHouseholdTime(new Date('2024-01-15T05:00:00Z'), 'America/New_York')
    expect(d.getHours()).toBe(0)
  })
})

describe('formatEventTime', () => {
  it('formats in the household timezone', () => {
    expect(formatEventTime('2024-01-15T14:00:00Z', 'America/New_York')).toBe(
      '9:00 AM'
    )
  })

  it('formats the same instant differently in another zone', () => {
    expect(formatEventTime('2024-01-15T14:00:00Z', 'Asia/Kolkata')).toBe(
      '7:30 PM'
    )
  })

  it('honours caller-supplied format options', () => {
    expect(
      formatEventTime('2024-01-15T14:00:00Z', 'America/New_York', {
        hour12: false,
      })
    ).toBe('09:00')
  })
})

describe('isDSTTransition', () => {
  it('is true on the day the clocks spring forward', () => {
    expect(
      isDSTTransition(new Date('2024-03-10T12:00:00Z'), 'America/New_York')
    ).toBe(true)
  })

  it('is true on the day the clocks fall back', () => {
    expect(
      isDSTTransition(new Date('2024-11-03T12:00:00Z'), 'America/New_York')
    ).toBe(true)
  })

  it('is false on an ordinary day', () => {
    expect(
      isDSTTransition(new Date('2024-06-15T12:00:00Z'), 'America/New_York')
    ).toBe(false)
  })

  it('is false in a zone that never observes DST', () => {
    expect(
      isDSTTransition(new Date('2024-03-10T12:00:00Z'), 'Asia/Kolkata')
    ).toBe(false)
  })
})

describe('toUTC / toHouseholdTime round trip', () => {
  const zones = [
    'UTC',
    'America/New_York',
    'America/St_Johns',
    'Asia/Kolkata',
    'Asia/Kathmandu',
    'Pacific/Marquesas',
  ]

  for (const tz of zones) {
    it(`preserves the wall clock through toUTC for ${tz}`, () => {
      const utc = toUTC(wall(2024, 6, 12, 15, 45), tz)
      expect(formatEventTime(utc.toISOString(), tz, { hour12: false })).toBe(
        '15:45'
      )
    })
  }
})

/** Counts `new Intl.DateTimeFormat(...)` calls while `fn` runs; the real class does the work. */
function countFormatters(fn: () => void): number {
  const Real = Intl.DateTimeFormat
  let count = 0
  class Counting extends Real {
    constructor(...args: ConstructorParameters<typeof Real>) {
      super(...args)
      count++
    }
  }
  Intl.DateTimeFormat = Counting as typeof Intl.DateTimeFormat
  try {
    fn()
  } finally {
    Intl.DateTimeFormat = Real
  }
  return count
}

describe('formatter reuse (calendar month change cost)', () => {
  // Zones no other test in this file uses, so the module's per-zone cache starts empty for them.
  it('toHouseholdTime builds one Intl.DateTimeFormat per zone, not one per call', () => {
    const hours: number[] = []
    const built = countFormatters(() => {
      hours.push(toHouseholdTime(new Date('2024-01-15T14:00:00Z'), 'America/Halifax').getHours())
      for (let i = 0; i < 200; i++) toHouseholdTime(new Date(Date.UTC(2024, 0, 1, i)), 'America/Halifax')
      hours.push(toHouseholdTime(new Date('2024-01-15T14:00:00Z'), 'America/Halifax').getHours())
    })
    expect(built).toBe(1)
    // Same answer from the reused formatter: 14:00Z is 10:00 AST.
    expect(hours).toEqual([10, 10])
  })

  it('the offset lookup builds one formatter per zone too', () => {
    let summer: number | null = null
    const built = countFormatters(() => {
      for (let i = 0; i < 50; i++) getTimezoneOffsetMinutes(new Date(Date.UTC(2024, 0, 1, i)), 'Europe/Helsinki')
      summer = getTimezoneOffsetMinutes(new Date('2024-07-15T12:00:00Z'), 'Europe/Helsinki')
    })
    expect(built).toBe(1)
    expect(summer).toBe(180)
  })

  it('an unknown zone is not cached: it fails the same way on every call', () => {
    expect(() => toHouseholdTime(new Date(), 'Not/AZone')).toThrow(RangeError)
    expect(() => toHouseholdTime(new Date(), 'Not/AZone')).toThrow(RangeError)
    expect(getTimezoneOffsetMinutes(new Date(), 'Not/AZone')).toBeNull()
    expect(getTimezoneOffsetMinutes(new Date(), 'Not/AZone')).toBeNull()
  })

  it('stays correct past the cache cap (cleared, not grown without bound)', () => {
    // Intl accepts case variants of a zone name, so each of these is a distinct cache key.
    const letters = 'america/new_york'.split('')
    for (let k = 0; k < 150; k++) {
      const zone = letters.map((c, n) => ((k >> (n % 8)) & 1 ? c.toUpperCase() : c)).join('')
      expect(toHouseholdTime(new Date('2024-01-15T14:00:00Z'), zone).getHours()).toBe(9)
    }
    expect(toHouseholdTime(new Date('2024-01-15T14:00:00Z'), 'America/Halifax').getHours()).toBe(10)
  })
})
