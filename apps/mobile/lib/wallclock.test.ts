import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { assertWallClock, deviceTimeZone, isWallClock, parseWallClock, toIsoUtc, toWallClock } from './wallclock'

// A zone with DST, so the spring-forward / fall-back cases are real.
const savedTz = process.env.TZ
const DEN = 'America/Denver' // the device zone below; tz is a required argument
beforeAll(() => {
  process.env.TZ = 'America/Denver'
})
afterAll(() => {
  // Assigning undefined would set the literal string 'undefined'.
  if (savedTz === undefined) delete process.env.TZ
  else process.env.TZ = savedTz
})

describe('toWallClock', () => {
  it('formats local time with no offset, Z or millis', () => {
    expect(toWallClock(new Date(2026, 11, 5, 9, 7, 3, 999), DEN)).toBe('2026-12-05T09:07:03')
  })

  it('handles midnight and the year edge', () => {
    expect(toWallClock(new Date(2026, 11, 5, 0, 0, 0), DEN)).toBe('2026-12-05T00:00:00')
    const nye = new Date(2026, 11, 31, 23, 59, 59)
    expect(toWallClock(nye, DEN)).toBe('2026-12-31T23:59:59')
    expect(toWallClock(new Date(nye.getTime() + 1000), DEN)).toBe('2027-01-01T00:00:00')
  })

  it('uses local time, not UTC (the toISOString bug)', () => {
    // 2026-12-06T03:00Z is still the evening of the 5th in Denver (UTC-7).
    expect(toWallClock(new Date('2026-12-06T03:00:00Z'), DEN)).toBe('2026-12-05T20:00:00')
  })

  it('follows DST: spring forward and fall back', () => {
    // 2026-03-08 02:00 MST jumps to 03:00 MDT.
    expect(toWallClock(new Date('2026-03-08T08:59:59Z'), DEN)).toBe('2026-03-08T01:59:59')
    expect(toWallClock(new Date('2026-03-08T09:00:00Z'), DEN)).toBe('2026-03-08T03:00:00')
    // 2026-11-01 02:00 MDT falls back to 01:00 MST: 01:30 happens twice.
    expect(toWallClock(new Date('2026-11-01T07:30:00Z'), DEN)).toBe('2026-11-01T01:30:00')
    expect(toWallClock(new Date('2026-11-01T08:30:00Z'), DEN)).toBe('2026-11-01T01:30:00')
  })

  it('throws on an invalid Date', () => {
    expect(() => toWallClock(new Date('nope'), DEN)).toThrow(/wall-clock/)
  })
})

describe('parseWallClock', () => {
  it('round-trips with toWallClock', () => {
    for (const s of ['2026-12-05T09:07:03', '2026-12-05T00:00:00', '2026-12-31T23:59:59', '2027-01-01T00:00:00', '2028-02-29T12:00:00']) {
      expect(toWallClock(parseWallClock(s, DEN), DEN)).toBe(s)
    }
  })

  it('parses as local time', () => {
    expect(parseWallClock('2026-12-05T20:00:00', DEN).toISOString()).toBe('2026-12-06T03:00:00.000Z')
    expect(parseWallClock('2026-07-01T00:00:00', DEN).toISOString()).toBe('2026-07-01T06:00:00.000Z') // MDT
  })

  it('resolves DST gaps forward and overlaps to the first occurrence', () => {
    expect(parseWallClock('2026-03-08T02:30:00', DEN).toISOString()).toBe('2026-03-08T09:30:00.000Z')
    expect(parseWallClock('2026-11-01T01:30:00', DEN).toISOString()).toBe('2026-11-01T07:30:00.000Z')
  })

  it('keeps two-digit years literal', () => {
    expect(parseWallClock('0099-01-01T00:00:00', DEN).getFullYear()).toBe(99)
  })

  it('throws on anything else', () => {
    for (const bad of [
      '2026-12-05T09:00:00Z',
      '2026-12-05T09:00:00.000',
      '2026-12-05 09:00:00',
      '2026-12-05',
      '2026-02-29T00:00:00',
      '2026-13-01T00:00:00',
      '2026-04-31T00:00:00',
      '2026-12-05T24:00:00',
    ]) {
      expect(() => parseWallClock(bad, DEN), bad).toThrow(/YYYY-MM-DDTHH:mm:ss/)
    }
  })
})

describe('assertWallClock / isWallClock', () => {
  it('names the field in the error', () => {
    expect(() => assertWallClock('2026-12-05T09:00:00.000Z', 'start_time')).toThrow(/^start_time must be a wall-clock/)
    expect(() => assertWallClock(null, 'end')).toThrow(/got null/)
    expect(() => assertWallClock('2026-12-05T09:00:00')).not.toThrow()
  })

  it('accepts a DST-skipped local time (a legitimate stored value)', () => {
    expect(isWallClock('2026-03-08T02:30:00')).toBe(true)
  })

  it('rejects non-strings', () => {
    expect(isWallClock(123)).toBe(false)
    expect(isWallClock(new Date())).toBe(false)
  })
})

describe('toIsoUtc', () => {
  it('is UTC with millis and Z', () => {
    expect(toIsoUtc(new Date(2026, 11, 5, 20, 0, 0))).toBe('2026-12-06T03:00:00.000Z')
    expect(() => toIsoUtc(new Date(NaN))).toThrow()
  })
})

describe('household timezone (tz argument)', () => {
  // The device is in Denver (beforeAll); the household is elsewhere.
  it('formats an instant in the given zone, not the device zone', () => {
    const instant = new Date('2026-12-06T03:00:00Z')
    expect(toWallClock(instant, DEN)).toBe('2026-12-05T20:00:00') // device zone: no Intl
    expect(toWallClock(instant, 'Asia/Tokyo')).toBe('2026-12-06T12:00:00')
    expect(toWallClock(instant, 'UTC')).toBe('2026-12-06T03:00:00')
    expect(toWallClock(new Date('2026-12-06T15:00:00.999Z'), 'Asia/Tokyo')).toBe('2026-12-07T00:00:00') // midnight, millis dropped
  })

  it('parses in the given zone and round-trips', () => {
    expect(parseWallClock('2026-12-06T12:00:00', 'Asia/Tokyo').toISOString()).toBe('2026-12-06T03:00:00.000Z')
    expect(parseWallClock('2026-07-01T00:00:00', 'Europe/London').toISOString()).toBe('2026-06-30T23:00:00.000Z')
    for (const s of ['2026-12-05T09:07:03', '2027-01-01T00:00:00', '2028-02-29T12:00:00']) {
      expect(toWallClock(parseWallClock(s, 'Australia/Sydney'), 'Australia/Sydney')).toBe(s)
    }
  })

  it('resolves DST gaps forward and overlaps to the first occurrence, like the device-local path', () => {
    process.env.TZ = 'Asia/Tokyo' // device has no DST; the household does
    try {
      expect(parseWallClock('2026-03-08T02:30:00', 'America/Denver').toISOString()).toBe('2026-03-08T09:30:00.000Z')
      expect(parseWallClock('2026-11-01T01:30:00', 'America/Denver').toISOString()).toBe('2026-11-01T07:30:00.000Z')
      expect(toWallClock(new Date('2026-11-01T08:30:00Z'), 'America/Denver')).toBe('2026-11-01T01:30:00')
    } finally {
      process.env.TZ = 'America/Denver'
    }
  })

  it('throws on an unknown zone', () => {
    expect(() => toWallClock(new Date(), 'Not/AZone')).toThrow(RangeError)
    expect(() => parseWallClock('2026-12-05T09:00:00', 'Not/AZone')).toThrow(RangeError)
  })

  it('deviceTimeZone is the IANA zone of the device', () => {
    expect(deviceTimeZone()).toBe('America/Denver')
  })
})

describe('tz is required', () => {
  it('throws a clear error when tz is missing or empty (no silent device-zone default)', () => {
    // @ts-expect-error tz is required: omitting it must not compile
    expect(() => toWallClock(new Date(), undefined)).toThrow(/toWallClock requires an IANA timezone/)
    // @ts-expect-error tz is required
    expect(() => parseWallClock('2026-12-05T09:00:00')).toThrow(/parseWallClock requires an IANA timezone/)
    expect(() => toWallClock(new Date(), '')).toThrow(/requires an IANA timezone/)
    expect(() => parseWallClock('2026-12-05T09:00:00', '')).toThrow(/requires an IANA timezone/)
  })
})

describe('Intl handling', () => {
  afterEach(() => vi.restoreAllMocks())

  it('skips Intl entirely when tz is the device zone', () => {
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockImplementation(() => {
      throw new Error('Intl must not be used for the device zone')
    })
    expect(toWallClock(new Date('2026-12-06T03:00:00Z'), deviceTimeZone())).toBe('2026-12-05T20:00:00')
    expect(parseWallClock('2026-12-05T20:00:00', deviceTimeZone()).toISOString()).toBe('2026-12-06T03:00:00.000Z')
    expect(spy).not.toHaveBeenCalled()
  })

  it('uses Intl for any other zone', () => {
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    expect(toWallClock(new Date('2026-12-06T03:00:00Z'), 'Asia/Tokyo')).toBe('2026-12-06T12:00:00')
    expect(spy).toHaveBeenCalled()
  })

  const parts = (over: Partial<Record<Intl.DateTimeFormatPartTypes, string>>): Intl.DateTimeFormatPart[] =>
    (Object.entries({ year: '2026', month: '12', day: '6', hour: '12', minute: '0', second: '0', ...over }) as [
      Intl.DateTimeFormatPartTypes,
      string,
    ][]).map(([type, value]) => ({ type, value }))

  it('throws a clear error unless every field is a finite integer', () => {
    for (const bad of ['', ' ', 'NaN', 'abc', '1.5', '-3', '१२']) {
      vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue(parts({ hour: bad }))
      expect(() => toWallClock(new Date(0), 'Asia/Tokyo'), JSON.stringify(bad)).toThrow(/formatToParts returned no usable 'hour' field/)
      expect(() => parseWallClock('2026-12-06T12:00:00', 'Asia/Tokyo'), JSON.stringify(bad)).toThrow(/no usable 'hour' field/)
    }
  })

  it('throws when a field is missing entirely', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue(parts({}).filter((p) => p.type !== 'minute'))
    expect(() => toWallClock(new Date(0), 'Asia/Tokyo')).toThrow(/no usable 'minute' field/)
  })

  it('accepts well-formed parts, including a 24 for midnight', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue(parts({ hour: '24' }))
    expect(toWallClock(new Date(0), 'Asia/Tokyo')).toBe('2026-12-06T00:00:00')
  })
})
