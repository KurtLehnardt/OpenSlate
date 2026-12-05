import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertWallClock, isWallClock, parseWallClock, toIsoUtc, toWallClock } from './wallclock'

// A zone with DST, so the spring-forward / fall-back cases are real.
const savedTz = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'America/Denver'
})
afterAll(() => {
  process.env.TZ = savedTz
})

describe('toWallClock', () => {
  it('formats local time with no offset, Z or millis', () => {
    expect(toWallClock(new Date(2026, 11, 5, 9, 7, 3, 999))).toBe('2026-12-05T09:07:03')
  })

  it('handles midnight and the year edge', () => {
    expect(toWallClock(new Date(2026, 11, 5, 0, 0, 0))).toBe('2026-12-05T00:00:00')
    const nye = new Date(2026, 11, 31, 23, 59, 59)
    expect(toWallClock(nye)).toBe('2026-12-31T23:59:59')
    expect(toWallClock(new Date(nye.getTime() + 1000))).toBe('2027-01-01T00:00:00')
  })

  it('uses local time, not UTC (the toISOString bug)', () => {
    // 2026-12-06T03:00Z is still the evening of the 5th in Denver (UTC-7).
    expect(toWallClock(new Date('2026-12-06T03:00:00Z'))).toBe('2026-12-05T20:00:00')
  })

  it('follows DST: spring forward and fall back', () => {
    // 2026-03-08 02:00 MST jumps to 03:00 MDT.
    expect(toWallClock(new Date('2026-03-08T08:59:59Z'))).toBe('2026-03-08T01:59:59')
    expect(toWallClock(new Date('2026-03-08T09:00:00Z'))).toBe('2026-03-08T03:00:00')
    // 2026-11-01 02:00 MDT falls back to 01:00 MST: 01:30 happens twice.
    expect(toWallClock(new Date('2026-11-01T07:30:00Z'))).toBe('2026-11-01T01:30:00')
    expect(toWallClock(new Date('2026-11-01T08:30:00Z'))).toBe('2026-11-01T01:30:00')
  })

  it('throws on an invalid Date', () => {
    expect(() => toWallClock(new Date('nope'))).toThrow(/wall-clock/)
  })
})

describe('parseWallClock', () => {
  it('round-trips with toWallClock', () => {
    for (const s of ['2026-12-05T09:07:03', '2026-12-05T00:00:00', '2026-12-31T23:59:59', '2027-01-01T00:00:00', '2028-02-29T12:00:00']) {
      expect(toWallClock(parseWallClock(s))).toBe(s)
    }
  })

  it('parses as local time', () => {
    expect(parseWallClock('2026-12-05T20:00:00').toISOString()).toBe('2026-12-06T03:00:00.000Z')
    expect(parseWallClock('2026-07-01T00:00:00').toISOString()).toBe('2026-07-01T06:00:00.000Z') // MDT
  })

  it('resolves DST gaps forward and overlaps to the first occurrence', () => {
    expect(parseWallClock('2026-03-08T02:30:00').toISOString()).toBe('2026-03-08T09:30:00.000Z')
    expect(parseWallClock('2026-11-01T01:30:00').toISOString()).toBe('2026-11-01T07:30:00.000Z')
  })

  it('keeps two-digit years literal', () => {
    expect(parseWallClock('0099-01-01T00:00:00').getFullYear()).toBe(99)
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
      expect(() => parseWallClock(bad), bad).toThrow(/YYYY-MM-DDTHH:mm:ss/)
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
