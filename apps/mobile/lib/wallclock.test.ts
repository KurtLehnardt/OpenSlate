import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  assertWallClock,
  deviceTimeZone,
  isWallClock,
  parseWallClock,
  refreshDeviceTimeZone,
  toIsoUtc,
  toWallClock,
  setDefaultAppStateSubscribeForTests,
  watchDeviceTimeZone,
} from './wallclock'

// A zone with DST, so the spring-forward / fall-back cases are real.
const savedTz = process.env.TZ
const DEN = 'America/Denver' // the device zone below; tz is a required argument
beforeAll(() => {
  process.env.TZ = 'America/Denver'
  refreshDeviceTimeZone()
})
afterAll(() => {
  // Assigning undefined would set the literal string 'undefined'.
  if (savedTz === undefined) delete process.env.TZ
  else process.env.TZ = savedTz
  refreshDeviceTimeZone()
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
    refreshDeviceTimeZone()
    try {
      expect(parseWallClock('2026-03-08T02:30:00', 'America/Denver').toISOString()).toBe('2026-03-08T09:30:00.000Z')
      expect(parseWallClock('2026-11-01T01:30:00', 'America/Denver').toISOString()).toBe('2026-11-01T07:30:00.000Z')
      expect(toWallClock(new Date('2026-11-01T08:30:00Z'), 'America/Denver')).toBe('2026-11-01T01:30:00')
    } finally {
      process.env.TZ = 'America/Denver'
      refreshDeviceTimeZone()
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

  it('uses Intl for the device zone too: one algorithm for every zone', () => {
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    expect(toWallClock(new Date('2026-12-06T03:00:00Z'), deviceTimeZone())).toBe('2026-12-05T20:00:00')
    expect(parseWallClock('2026-12-05T20:00:00', deviceTimeZone()).toISOString()).toBe('2026-12-06T03:00:00.000Z')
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

  it('rejects era and dayPeriod parts (the engine ignored the pinned options)', () => {
    for (const type of ['era', 'dayPeriod'] as const) {
      vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue([...parts({}), { type, value: 'x' }])
      expect(() => toWallClock(new Date(0), 'Asia/Tokyo'), type).toThrow(new RegExp(`unexpected '${type}' part`))
    }
  })

  it('range-checks every field', () => {
    const cases: [Intl.DateTimeFormatPartTypes, string][] = [
      ['month', '0'],
      ['month', '13'],
      ['day', '0'],
      ['day', '32'],
      ['hour', '25'],
      ['minute', '60'],
      ['second', '60'],
      ['year', '10000'],
    ]
    for (const [type, value] of cases) {
      vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue(parts({ [type]: value }))
      expect(() => toWallClock(new Date(0), 'Asia/Tokyo'), `${type}=${value}`).toThrow(new RegExp(`out-of-range '${type}' field`))
    }
  })

  it('rejects an implausible UTC offset (more than 14 hours)', () => {
    // Constant fields regardless of the instant: the "offset" becomes huge.
    vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue(parts({}))
    expect(() => parseWallClock('2026-12-06T12:00:00', 'Asia/Tokyo')).toThrow(/implausible UTC offset/)
  })

  it('pins the Gregorian calendar and Latin digits on the formatter', () => {
    const real = Intl.DateTimeFormat
    const seen: Intl.DateTimeFormatOptions[] = []
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale?: unknown, options?: Intl.DateTimeFormatOptions) {
      seen.push(options ?? {})
      return new real(locale as string, options)
    } as unknown as typeof Intl.DateTimeFormat)
    // A zone nothing else in this file formats, so the formatter is built here.
    expect(toWallClock(new Date('2026-12-06T03:00:00Z'), 'Africa/Nairobi')).toBe('2026-12-06T06:00:00')
    expect(seen.find((o) => o.timeZone === 'Africa/Nairobi')).toMatchObject({ calendar: 'gregory', numberingSystem: 'latn' })
  })
})

// The device-local Date constructor resolves DST gaps and overlaps with the
// engine's own rule (and Hermes differs from V8), so parseWallClock must not
// use it. These cases pin the one Intl algorithm to the standard resolution
// (gap: moved forward by the jump; overlap: first occurrence), which V8's
// native Date also implements, with the device set to the same zone.
describe('one algorithm for the device zone and an equal explicit zone', () => {
  const cases: [zone: string, wall: string, why: string][] = [
    ['America/New_York', '2026-03-08T02:30:00', 'spring-forward gap'],
    ['America/New_York', '2026-11-01T01:30:00', 'fall-back overlap'],
    ['Australia/Lord_Howe', '2026-10-04T02:15:00', '30-minute gap'],
    ['Australia/Lord_Howe', '2026-04-05T01:45:00', '30-minute overlap'],
    ['Pacific/Chatham', '2026-09-27T03:00:00', 'gap in a +12:45 zone'],
    ['Pacific/Chatham', '2026-04-05T03:00:00', 'overlap in a +12:45 zone'],
    ['America/Santiago', '2026-09-06T00:00:00', 'midnight skipped by DST'],
    ['America/Santiago', '2026-09-06T00:30:00', 'inside the skipped midnight hour'],
    ['America/Santiago', '2026-04-04T23:30:00', 'overlap at the end of DST'],
  ]
  afterEach(() => {
    process.env.TZ = 'America/Denver' // the file-level device zone
    refreshDeviceTimeZone()
  })

  for (const [zone, wall, why] of cases) {
    it(`${zone} ${wall} (${why}) matches the native resolution and round-trips`, () => {
      process.env.TZ = zone
      refreshDeviceTimeZone()
      expect(deviceTimeZone()).toBe(zone)
      const [y, mo, d, h, mi, s] = wall.split(/[-T:]/).map(Number)
      const native = new Date(y, mo - 1, d, h, mi, s, 0)
      const viaDevice = parseWallClock(wall, deviceTimeZone())
      const viaExplicit = parseWallClock(wall, zone)
      expect(viaDevice.getTime()).toBe(viaExplicit.getTime())
      expect(viaExplicit.toISOString()).toBe(native.toISOString())
      // A skipped wall time normalises forward; any real one round-trips.
      const back = toWallClock(viaExplicit, zone)
      expect(back >= wall).toBe(true)
      expect(toWallClock(viaExplicit, deviceTimeZone())).toBe(back)
    })
  }
})

describe('deviceTimeZone cache', () => {
  afterEach(() => {
    process.env.TZ = 'America/Denver'
    refreshDeviceTimeZone()
  })

  it('is cached until refreshed', () => {
    expect(deviceTimeZone()).toBe('America/Denver')
    process.env.TZ = 'Asia/Tokyo'
    expect(deviceTimeZone()).toBe('America/Denver') // still cached
    refreshDeviceTimeZone()
    expect(deviceTimeZone()).toBe('Asia/Tokyo')
  })

  it("refreshes when the app becomes 'active' through an injected AppState subscription", () => {
    let onChange: (state: string) => void = () => undefined
    watchDeviceTimeZone((cb) => {
      onChange = cb
    })
    expect(deviceTimeZone()).toBe('America/Denver')
    process.env.TZ = 'Asia/Tokyo'
    onChange('background')
    expect(deviceTimeZone()).toBe('America/Denver')
    onChange('active')
    expect(deviceTimeZone()).toBe('Asia/Tokyo')
  })

  it('installs the default AppState watch only once, however often it is called', () => {
    let subscriptions = 0
    setDefaultAppStateSubscribeForTests(() => {
      subscriptions++
    })
    try {
      watchDeviceTimeZone()
      watchDeviceTimeZone()
      deviceTimeZone()
      watchDeviceTimeZone()
      expect(subscriptions).toBe(1)
      // An injected subscription is the caller's own and always subscribes.
      let injected = 0
      watchDeviceTimeZone(() => {
        injected++
      })
      watchDeviceTimeZone(() => {
        injected++
      })
      expect(injected).toBe(2)
      expect(subscriptions).toBe(1)
    } finally {
      setDefaultAppStateSubscribeForTests(null)
    }
  })

  it('does not throw when there is no react-native to watch (Node)', () => {
    expect(() => watchDeviceTimeZone()).not.toThrow()
    expect(() => watchDeviceTimeZone(() => { throw new Error('no AppState') })).not.toThrow()
  })
})
