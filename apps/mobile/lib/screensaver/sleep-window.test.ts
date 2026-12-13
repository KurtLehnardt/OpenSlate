import { describe, expect, it } from 'vitest'
import {
  SLEEP_DEFAULTS,
  applySleepPatch,
  crossesMidnight,
  hasSleepWindow,
  isInSleepWindow,
  nextSleepBoundary,
  normalizeSleepSettings,
  parseHHmm,
  parseSleepSettings,
  serializeSleepSettings,
  sleepWindowAt,
  toHHmm,
  type SleepSettings,
} from './sleep-window'

const on = (over: Partial<SleepSettings> = {}): SleepSettings => ({ ...SLEEP_DEFAULTS, days: [...SLEEP_DEFAULTS.days], enabled: true, ...over })
const at = (iso: string) => Date.parse(iso)
const UTC = 'UTC'

describe('HH:mm helpers', () => {
  it('parses valid times and rejects the rest', () => {
    expect(parseHHmm('00:00')).toBe(0)
    expect(parseHHmm('21:30')).toBe(1290)
    expect(parseHHmm('23:59')).toBe(1439)
    for (const bad of ['24:00', '9:00', '09:60', '', 'x', null, 5, undefined]) expect(parseHHmm(bad)).toBeNull()
  })
  it('formats minutes back, wrapping', () => {
    expect(toHHmm(1290)).toBe('21:30')
    expect(toHHmm(1440)).toBe('00:00')
    expect(toHHmm(-15)).toBe('23:45')
  })
})

describe('settings normalization', () => {
  it('defaults for nothing, junk and bad JSON', () => {
    expect(parseSleepSettings(null)).toEqual(SLEEP_DEFAULTS)
    expect(parseSleepSettings('not json')).toEqual(SLEEP_DEFAULTS)
    expect(normalizeSleepSettings([])).toEqual(SLEEP_DEFAULTS)
    expect(normalizeSleepSettings('x')).toEqual(SLEEP_DEFAULTS)
  })
  it('checks each field on its own', () => {
    const s = normalizeSleepSettings({ enabled: true, bedtime: '99:99', wakeTime: '07:15', days: [6, 1, 1, 9, 'x'], showClock: 'no' })
    expect(s).toEqual({ enabled: true, bedtime: SLEEP_DEFAULTS.bedtime, wakeTime: '07:15', days: [1, 6], showClock: true })
  })
  it('an empty or non-array day list means every day', () => {
    expect(normalizeSleepSettings({ days: [] }).days).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(normalizeSleepSettings({ days: 'mon' }).days).toEqual([0, 1, 2, 3, 4, 5, 6])
  })
  it('does not share the default day array', () => {
    const s = normalizeSleepSettings(null)
    s.days.push(99)
    expect(SLEEP_DEFAULTS.days).toEqual([0, 1, 2, 3, 4, 5, 6])
  })
  it('round-trips and re-checks a patch', () => {
    const s = applySleepPatch(on(), { bedtime: '22:15', days: [1, 2] })
    expect(parseSleepSettings(serializeSleepSettings(s))).toEqual(s)
    expect(applySleepPatch(s, { wakeTime: 'bad' }).wakeTime).toBe(SLEEP_DEFAULTS.wakeTime)
  })
  it('describes the window', () => {
    expect(crossesMidnight(on())).toBe(true)
    expect(crossesMidnight(on({ bedtime: '13:00', wakeTime: '15:00' }))).toBe(false)
    expect(hasSleepWindow(on({ bedtime: '07:00', wakeTime: '07:00' }))).toBe(false)
  })
})

describe('isInSleepWindow', () => {
  it('is never asleep when disabled', () => {
    expect(isInSleepWindow(at('2026-03-10T23:00:00Z'), on({ enabled: false }), UTC)).toBe(false)
  })

  it('crosses midnight: 21:00 to 06:00', () => {
    const s = on()
    expect(isInSleepWindow(at('2026-03-10T20:59:59Z'), s, UTC)).toBe(false)
    expect(isInSleepWindow(at('2026-03-10T21:00:00Z'), s, UTC)).toBe(true)
    expect(isInSleepWindow(at('2026-03-10T23:59:59Z'), s, UTC)).toBe(true)
    expect(isInSleepWindow(at('2026-03-11T00:00:00Z'), s, UTC)).toBe(true)
    expect(isInSleepWindow(at('2026-03-11T05:59:59Z'), s, UTC)).toBe(true)
    expect(isInSleepWindow(at('2026-03-11T06:00:00Z'), s, UTC)).toBe(false)
    expect(isInSleepWindow(at('2026-03-11T12:00:00Z'), s, UTC)).toBe(false)
  })

  it('a same-day window (13:00 to 15:00) includes its start and not its end', () => {
    const s = on({ bedtime: '13:00', wakeTime: '15:00' })
    expect(isInSleepWindow(at('2026-03-10T12:59:59Z'), s, UTC)).toBe(false)
    expect(isInSleepWindow(at('2026-03-10T13:00:00Z'), s, UTC)).toBe(true)
    expect(isInSleepWindow(at('2026-03-10T14:59:59Z'), s, UTC)).toBe(true)
    expect(isInSleepWindow(at('2026-03-10T15:00:00Z'), s, UTC)).toBe(false)
  })

  it('equal bedtime and wake time is off, never all day', () => {
    const s = on({ bedtime: '07:00', wakeTime: '07:00' })
    for (const h of [0, 6, 7, 12, 23]) expect(isInSleepWindow(at(`2026-03-10T${String(h).padStart(2, '0')}:00:00Z`), s, UTC)).toBe(false)
    expect(nextSleepBoundary(at('2026-03-10T07:00:00Z'), s, UTC)).toBeNull()
  })

  it('reads the clock in the household zone, not the device zone', () => {
    const s = on()
    // 03:00Z is 21:00 the evening before in Denver (UTC-6 in January): asleep. 21:00Z is 15:00 there: awake.
    expect(isInSleepWindow(at('2026-01-15T03:00:00Z'), s, 'America/Denver')).toBe(true)
    expect(isInSleepWindow(at('2026-01-15T21:00:00Z'), s, 'America/Denver')).toBe(false)
    expect(isInSleepWindow(at('2026-01-15T21:00:00Z'), s, UTC)).toBe(true)
  })

  it('falls back to a usable zone for an unknown one', () => {
    expect(() => isInSleepWindow(at('2026-01-15T03:00:00Z'), on(), 'Not/AZone')).not.toThrow()
  })

  describe('weekday selection (the day the night starts on)', () => {
    // 2026-03-09 is a Monday.
    const monOnly = on({ days: [1] })
    it('Monday night sleeps through Tuesday morning', () => {
      expect(isInSleepWindow(at('2026-03-09T22:00:00Z'), monOnly, UTC)).toBe(true)
      expect(isInSleepWindow(at('2026-03-10T03:00:00Z'), monOnly, UTC)).toBe(true)
      expect(isInSleepWindow(at('2026-03-10T06:00:00Z'), monOnly, UTC)).toBe(false)
    })
    it('Tuesday night and the Monday morning before are awake', () => {
      expect(isInSleepWindow(at('2026-03-10T22:00:00Z'), monOnly, UTC)).toBe(false)
      expect(isInSleepWindow(at('2026-03-11T03:00:00Z'), monOnly, UTC)).toBe(false)
      expect(isInSleepWindow(at('2026-03-09T03:00:00Z'), monOnly, UTC)).toBe(false)
    })
    it('Sunday night (day 0) runs into Monday morning', () => {
      const sun = on({ days: [0] })
      expect(isInSleepWindow(at('2026-03-08T23:00:00Z'), sun, UTC)).toBe(true)
      expect(isInSleepWindow(at('2026-03-09T02:00:00Z'), sun, UTC)).toBe(true)
      expect(isInSleepWindow(at('2026-03-09T23:00:00Z'), sun, UTC)).toBe(false)
    })
    it('a same-day window uses its own day', () => {
      const s = on({ bedtime: '13:00', wakeTime: '15:00', days: [2] })
      expect(isInSleepWindow(at('2026-03-10T14:00:00Z'), s, UTC)).toBe(true)
      expect(isInSleepWindow(at('2026-03-11T14:00:00Z'), s, UTC)).toBe(false)
    })
    it('weekday is the household zone date', () => {
      // 2026-03-10T03:00Z is still Monday 21:00 in Denver (UTC-6 before DST on the 8th? DST began 03-08: UTC-6 MDT).
      const s = on({ days: [1] })
      expect(isInSleepWindow(at('2026-03-10T03:30:00Z'), s, 'America/Denver')).toBe(true)
      expect(isInSleepWindow(at('2026-03-10T03:30:00Z'), on({ days: [2] }), 'America/Denver')).toBe(false)
    })
  })

  describe('DST', () => {
    const denver = 'America/Denver'
    it('spring forward 2026-03-08: 21:00 to 06:00 sleeps one real hour less, and wakes at 06:00 local', () => {
      const s = on()
      // MST until 02:00 local (09:00Z), MDT after. Wake 06:00 MDT = 12:00Z.
      expect(isInSleepWindow(at('2026-03-09T11:59:59Z'), s, denver)).toBe(true)
      expect(isInSleepWindow(at('2026-03-09T12:00:00Z'), s, denver)).toBe(false)
      // 2026-03-08 21:00 MDT = 03:00Z on the 9th.
      expect(isInSleepWindow(at('2026-03-09T02:59:59Z'), s, denver)).toBe(false)
      expect(isInSleepWindow(at('2026-03-09T03:00:00Z'), s, denver)).toBe(true)
      // The night that crosses the jump: 07-03-07 21:00 MST = 04:00Z the 8th, wake 06:00 MDT = 12:00Z the 8th.
      expect(isInSleepWindow(at('2026-03-08T04:00:00Z'), s, denver)).toBe(true)
      expect(isInSleepWindow(at('2026-03-08T11:59:59Z'), s, denver)).toBe(true)
      expect(isInSleepWindow(at('2026-03-08T12:00:00Z'), s, denver)).toBe(false)
    })

    it('a bedtime inside the skipped hour starts at the first instant after the jump', () => {
      const s = on({ bedtime: '02:30', wakeTime: '06:00' })
      // 02:30 on 2026-03-08 does not exist: it resolves to 03:30 MDT = 09:30Z.
      expect(isInSleepWindow(at('2026-03-08T09:29:59Z'), s, denver)).toBe(false)
      expect(isInSleepWindow(at('2026-03-08T09:30:00Z'), s, denver)).toBe(true)
      expect(nextSleepBoundary(at('2026-03-08T08:00:00Z'), s, denver)).toBe(at('2026-03-08T09:30:00Z'))
    })

    it('a wake time inside the skipped hour is the first instant after the jump', () => {
      const s = on({ bedtime: '22:00', wakeTime: '02:30' })
      const w = sleepWindowAt(at('2026-03-08T05:00:00Z'), s, denver)
      expect(w?.end).toBe(at('2026-03-08T09:30:00Z'))
    })

    it('fall back 2026-11-01: the night is an hour longer in real time and wakes once at 06:00 local', () => {
      const s = on()
      // 21:00 MDT on 10-31 = 03:00Z on 11-01; 06:00 MST on 11-01 = 13:00Z.
      expect(isInSleepWindow(at('2026-11-01T02:59:59Z'), s, denver)).toBe(false)
      expect(isInSleepWindow(at('2026-11-01T03:00:00Z'), s, denver)).toBe(true)
      expect(isInSleepWindow(at('2026-11-01T12:59:59Z'), s, denver)).toBe(true)
      expect(isInSleepWindow(at('2026-11-01T13:00:00Z'), s, denver)).toBe(false)
    })

    it('a wake time inside the repeated hour wakes at its FIRST occurrence and does not sleep again', () => {
      const s = on({ bedtime: '22:00', wakeTime: '01:30' })
      // 01:30 happens at 07:30Z (MDT) and again at 08:30Z (MST). The first one wakes the screen.
      expect(isInSleepWindow(at('2026-11-01T07:29:59Z'), s, denver)).toBe(true)
      expect(isInSleepWindow(at('2026-11-01T07:30:00Z'), s, denver)).toBe(false)
      expect(isInSleepWindow(at('2026-11-01T08:00:00Z'), s, denver)).toBe(false)
      expect(isInSleepWindow(at('2026-11-01T08:30:00Z'), s, denver)).toBe(false)
    })

    it('Auckland: spring forward on 2026-09-27 and fall back on 2027-04-04 keep the wake time', () => {
      const s = on()
      const nz = 'Pacific/Auckland'
      // 2026-09-27 02:00 NZST jumps to 03:00 NZDT. Wake 06:00 NZDT (UTC+13) = 17:00Z on the 26th.
      expect(isInSleepWindow(at('2026-09-26T16:59:59Z'), s, nz)).toBe(true)
      expect(isInSleepWindow(at('2026-09-26T17:00:00Z'), s, nz)).toBe(false)
      // 2027-04-04 03:00 NZDT falls back to 02:00 NZST. Wake 06:00 NZST (UTC+12) = 18:00Z on the 3rd.
      expect(isInSleepWindow(at('2027-04-03T17:59:59Z'), s, nz)).toBe(true)
      expect(isInSleepWindow(at('2027-04-03T18:00:00Z'), s, nz)).toBe(false)
    })
  })
})

describe('nextSleepBoundary', () => {
  const s = on()
  it('awake in the afternoon: tonight\'s bedtime', () => {
    expect(nextSleepBoundary(at('2026-03-10T12:00:00Z'), s, UTC)).toBe(at('2026-03-10T21:00:00Z'))
  })
  it('asleep before midnight: the wake time the next morning', () => {
    expect(nextSleepBoundary(at('2026-03-10T22:00:00Z'), s, UTC)).toBe(at('2026-03-11T06:00:00Z'))
  })
  it('asleep after midnight: the wake time the same morning', () => {
    expect(nextSleepBoundary(at('2026-03-11T02:00:00Z'), s, UTC)).toBe(at('2026-03-11T06:00:00Z'))
  })
  it('exactly at a boundary the next one is the other edge', () => {
    expect(nextSleepBoundary(at('2026-03-10T21:00:00Z'), s, UTC)).toBe(at('2026-03-11T06:00:00Z'))
    expect(nextSleepBoundary(at('2026-03-11T06:00:00Z'), s, UTC)).toBe(at('2026-03-11T21:00:00Z'))
  })
  it('is null when disabled', () => {
    expect(nextSleepBoundary(at('2026-03-10T12:00:00Z'), on({ enabled: false }), UTC)).toBeNull()
  })
  it('skips days that are not selected (Monday only, asked on Tuesday: next Monday)', () => {
    expect(nextSleepBoundary(at('2026-03-10T12:00:00Z'), on({ days: [1] }), UTC)).toBe(at('2026-03-16T21:00:00Z'))
  })
  it('a single day six days ahead is still found', () => {
    // Asked on Monday 2026-03-09 at 12:00 with only Sunday selected: Sunday the 15th.
    expect(nextSleepBoundary(at('2026-03-09T12:00:00Z'), on({ days: [0] }), UTC)).toBe(at('2026-03-15T21:00:00Z'))
  })
  it('crosses the spring-forward day in real time', () => {
    const denver = 'America/Denver'
    // Asked Saturday 12:00 MST (19:00Z): bedtime 21:00 MST = 04:00Z Sunday; then wake 06:00 MDT = 12:00Z.
    expect(nextSleepBoundary(at('2026-03-07T19:00:00Z'), s, denver)).toBe(at('2026-03-08T04:00:00Z'))
    expect(nextSleepBoundary(at('2026-03-08T04:00:00Z'), s, denver)).toBe(at('2026-03-08T12:00:00Z'))
  })
  it('is always the instant isInSleepWindow flips (scan a week across both DST changes)', () => {
    for (const [tz, from] of [
      ['America/Denver', '2026-03-05T00:00:00Z'],
      ['America/Denver', '2026-10-29T00:00:00Z'],
      ['Pacific/Auckland', '2026-09-24T00:00:00Z'],
      ['Pacific/Auckland', '2027-04-01T00:00:00Z'],
    ] as const) {
      let t = at(from)
      for (let i = 0; i < 12; i++) {
        const b = nextSleepBoundary(t, s, tz)!
        expect(b).toBeGreaterThan(t)
        expect(isInSleepWindow(b - 1, s, tz)).not.toBe(isInSleepWindow(b, s, tz))
        t = b
      }
    }
  })
})
