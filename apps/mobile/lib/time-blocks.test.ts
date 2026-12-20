import { describe, expect, it } from 'vitest'
import {
  BLOCK_CHANGE_MARGIN_MS,
  DEFAULT_TIME_BLOCK_BOUNDS,
  blockAtMinutes,
  currentTimeBlock,
  isTimeBlock,
  nextTimeBlockChange,
  normalizeTimeBlockBounds,
  parseTimeBlockBounds,
  serializeTimeBlockBounds,
  timeBlockBoundsProblem,
  timeBlockRangeLabel,
} from './time-blocks'
import { SLEEP_DEFAULTS, type SleepSettings } from './screensaver/sleep-window'
import { parseWallClock } from './wallclock'

const NY = 'America/New_York'
const at = (wall: string, tz = NY) => parseWallClock(wall, tz).getTime()
const D = DEFAULT_TIME_BLOCK_BOUNDS

describe('time block boundaries', () => {
  it('defaults: morning until 12:00, afternoon until 17:00, evening after', () => {
    expect(D).toEqual({ afternoon: '12:00', evening: '17:00' })
    expect(blockAtMinutes(0, D)).toBe('morning')
    expect(blockAtMinutes(11 * 60 + 59, D)).toBe('morning')
    expect(blockAtMinutes(12 * 60, D)).toBe('afternoon')
    expect(blockAtMinutes(16 * 60 + 59, D)).toBe('afternoon')
    expect(blockAtMinutes(17 * 60, D)).toBe('evening')
    expect(blockAtMinutes(23 * 60 + 59, D)).toBe('evening')
  })

  it('custom boundaries move the blocks', () => {
    const b = { afternoon: '11:30', evening: '18:15' }
    expect(blockAtMinutes(11 * 60 + 29, b)).toBe('morning')
    expect(blockAtMinutes(11 * 60 + 30, b)).toBe('afternoon')
    expect(blockAtMinutes(18 * 60 + 14, b)).toBe('afternoon')
    expect(blockAtMinutes(18 * 60 + 15, b)).toBe('evening')
  })

  it('problems: a missing time, an empty morning, an afternoon not before the evening', () => {
    expect(timeBlockBoundsProblem(D)).toBeNull()
    expect(timeBlockBoundsProblem({ afternoon: '', evening: '17:00' })).toMatch(/Pick a time/)
    expect(timeBlockBoundsProblem({ afternoon: '00:00', evening: '17:00' })).toMatch(/morning/)
    expect(timeBlockBoundsProblem({ afternoon: '17:00', evening: '17:00' })).toMatch(/before the evening/)
    expect(timeBlockBoundsProblem({ afternoon: '18:00', evening: '17:00' })).toMatch(/before the evening/)
  })

  it('reading stored values never throws and never trusts them', () => {
    expect(parseTimeBlockBounds(null)).toEqual(D)
    expect(parseTimeBlockBounds('not json')).toEqual(D)
    expect(parseTimeBlockBounds('[1,2]')).toEqual(D)
    expect(parseTimeBlockBounds('{"afternoon":"13:00"}')).toEqual({ afternoon: '13:00', evening: '17:00' })
    expect(parseTimeBlockBounds('{"afternoon":"25:00","evening":"19:00"}')).toEqual({ afternoon: '12:00', evening: '19:00' })
    // each field valid alone, but the pair is not: the defaults as a whole
    expect(parseTimeBlockBounds('{"afternoon":"20:00","evening":"19:00"}')).toEqual(D)
    expect(normalizeTimeBlockBounds(undefined)).toEqual(D)
    expect(parseTimeBlockBounds(serializeTimeBlockBounds({ afternoon: '11:00', evening: '16:30' }))).toEqual({
      afternoon: '11:00',
      evening: '16:30',
    })
  })

  it('isTimeBlock and the range labels', () => {
    expect(['morning', 'afternoon', 'evening'].every(isTimeBlock)).toBe(true)
    expect(isTimeBlock('night')).toBe(false)
    const fmt = (s: string) => `[${s}]`
    expect(timeBlockRangeLabel('morning', D, fmt)).toBe('Morning, until [12:00]')
    expect(timeBlockRangeLabel('afternoon', D, fmt)).toBe('Afternoon, [12:00] to [17:00]')
    expect(timeBlockRangeLabel('evening', D, fmt)).toBe('Evening, from [17:00]')
  })
})

describe('currentTimeBlock', () => {
  it('reads the clock in the household zone, not UTC or the device', () => {
    // 15:00 UTC is 10:00 in New York and 04:00 the next day in Auckland.
    const now = Date.parse('2026-12-19T15:00:00Z')
    expect(currentTimeBlock(now, NY, D)).toBe('morning')
    expect(currentTimeBlock(now, 'UTC', D)).toBe('afternoon')
    expect(currentTimeBlock(now, 'Pacific/Auckland', D)).toBe('morning')
    expect(currentTimeBlock(now, 'Asia/Kolkata', D)).toBe('evening') // 20:30
  })

  it('an unusable zone falls back instead of throwing', () => {
    expect(() => currentTimeBlock(Date.now(), 'Not/AZone', D)).not.toThrow()
  })

  it('on DST change days the wall clock decides', () => {
    expect(currentTimeBlock(at('2026-03-08T11:59:00'), NY, D)).toBe('morning')
    expect(currentTimeBlock(at('2026-03-08T12:00:00'), NY, D)).toBe('afternoon')
    expect(currentTimeBlock(at('2026-11-01T17:00:00'), NY, D)).toBe('evening')
  })

  describe('with display sleep mode', () => {
    const sleep: SleepSettings = { ...SLEEP_DEFAULTS, enabled: true, bedtime: '20:00', wakeTime: '07:00' }

    it('is evening from bedtime to midnight and morning from midnight to the wake time', () => {
      expect(currentTimeBlock(at('2026-12-19T20:30:00'), NY, D, sleep)).toBe('evening')
      expect(currentTimeBlock(at('2026-12-20T05:30:00'), NY, D, sleep)).toBe('morning')
      expect(currentTimeBlock(at('2026-12-20T07:00:00'), NY, D, sleep)).toBe('morning')
    })

    it('wins over boundaries that would say otherwise', () => {
      const late = { afternoon: '12:00', evening: '22:00' }
      // Asleep at 21:00: evening, although the boundaries say afternoon.
      expect(currentTimeBlock(at('2026-12-19T21:00:00'), NY, late, sleep)).toBe('evening')
      // Not asleep (sleep mode off): the boundaries decide.
      expect(currentTimeBlock(at('2026-12-19T21:00:00'), NY, late, { ...sleep, enabled: false })).toBe('afternoon')
      expect(currentTimeBlock(at('2026-12-19T21:00:00'), NY, late, null)).toBe('afternoon')
    })

    it('a night that does not cross midnight is morning before noon, whatever the bedtime', () => {
      const early = { ...sleep, bedtime: '00:30', wakeTime: '06:00' }
      expect(currentTimeBlock(at('2026-12-20T01:00:00'), NY, D, early)).toBe('morning')
    })

    it('a bedtime at midnight wakes into the morning routine, not the evening one', () => {
      const midnight = { ...sleep, bedtime: '00:00', wakeTime: '06:30' }
      expect(currentTimeBlock(at('2026-12-20T05:45:00'), NY, D, midnight)).toBe('morning')
      expect(currentTimeBlock(at('2026-12-20T00:00:00'), NY, D, midnight)).toBe('morning')
    })

    it('is evening from noon while asleep, and re-decides at noon', () => {
      const nap = { ...sleep, bedtime: '11:00', wakeTime: '14:00' }
      expect(currentTimeBlock(at('2026-12-20T11:30:00'), NY, D, nap)).toBe('morning')
      expect(currentTimeBlock(at('2026-12-20T12:30:00'), NY, D, nap)).toBe('evening')
      expect(nextTimeBlockChange(at('2026-12-20T11:30:00'), NY, D, nap)).toBe(at('2026-12-20T12:00:00') + BLOCK_CHANGE_MARGIN_MS)
    })
  })
})

describe('nextTimeBlockChange', () => {
  it('is the next boundary (plus a margin)', () => {
    expect(nextTimeBlockChange(at('2026-12-19T10:00:00'), NY, D)).toBe(at('2026-12-19T12:00:00') + BLOCK_CHANGE_MARGIN_MS)
    expect(nextTimeBlockChange(at('2026-12-19T12:00:00'), NY, D)).toBe(at('2026-12-19T17:00:00') + BLOCK_CHANGE_MARGIN_MS)
    expect(nextTimeBlockChange(at('2026-12-19T18:00:00'), NY, D)).toBe(at('2026-12-20T00:00:00') + BLOCK_CHANGE_MARGIN_MS)
  })

  it('counts the household midnight (the day changes there) and follows DST', () => {
    // On the spring-forward day the 12:00 boundary is 23 real hours after the previous midnight.
    expect(nextTimeBlockChange(at('2026-03-08T00:00:00'), NY, D)).toBe(at('2026-03-08T12:00:00') + BLOCK_CHANGE_MARGIN_MS)
    expect(nextTimeBlockChange(at('2026-11-01T17:30:00'), NY, D)).toBe(at('2026-11-02T00:00:00') + BLOCK_CHANGE_MARGIN_MS)
  })

  it('includes the sleep boundaries', () => {
    const sleep: SleepSettings = { ...SLEEP_DEFAULTS, enabled: true, bedtime: '20:00', wakeTime: '07:00' }
    expect(nextTimeBlockChange(at('2026-12-19T18:00:00'), NY, D, sleep)).toBe(at('2026-12-19T20:00:00') + BLOCK_CHANGE_MARGIN_MS)
    expect(nextTimeBlockChange(at('2026-12-20T03:00:00'), NY, D, sleep)).toBe(at('2026-12-20T07:00:00') + BLOCK_CHANGE_MARGIN_MS)
  })

  it('a change computed at any instant is always in the future', () => {
    for (let h = 0; h < 48; h++) {
      const now = Date.parse('2026-11-01T00:00:00Z') + h * 3_600_000 + 17_000
      expect(nextTimeBlockChange(now, NY, D)).toBeGreaterThan(now)
    }
  })
})
