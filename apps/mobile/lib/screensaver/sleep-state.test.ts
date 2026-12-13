import { describe, expect, it } from 'vitest'
import {
  MAX_TIMER_MS,
  SLEEP_WAKE_MS,
  decideSleep,
  isWoken,
  keepAwakeDecision,
  sleepClockMotion,
  sleepLabel,
  timerDelay,
  wakeAfterTouch,
  wakeFromTap,
} from './sleep-state'
import { SLEEP_DEFAULTS, type SleepSettings } from './sleep-window'

const settings: SleepSettings = { ...SLEEP_DEFAULTS, days: [...SLEEP_DEFAULTS.days], enabled: true }
const at = (iso: string) => Date.parse(iso)
const night = at('2026-03-10T23:00:00Z')
const day = at('2026-03-10T12:00:00Z')
const decide = (now: number, wokenUntil: number | null = null, s = settings) => decideSleep({ now, settings: s, tz: 'UTC', wokenUntil })

describe('decideSleep', () => {
  it('asleep at night, and the next check is the wake time', () => {
    expect(decide(night)).toEqual({ inWindow: true, woken: false, asleep: true, nextCheckAt: at('2026-03-11T06:00:00Z') })
  })
  it('awake by day, and the next check is bedtime', () => {
    expect(decide(day)).toEqual({ inWindow: false, woken: false, asleep: false, nextCheckAt: at('2026-03-10T21:00:00Z') })
  })
  it('off: never asleep, no timer', () => {
    expect(decide(night, null, { ...settings, enabled: false })).toEqual({ inWindow: false, woken: false, asleep: false, nextCheckAt: null })
  })
  it('a tap wakes it and the next check is the end of that wake', () => {
    const until = wakeFromTap(night)
    expect(until).toBe(night + SLEEP_WAKE_MS)
    const d = decide(night + 1000, until)
    expect(d).toMatchObject({ inWindow: true, woken: true, asleep: false, nextCheckAt: until })
  })
  it('sleeps again when the wake runs out', () => {
    const until = wakeFromTap(night)
    expect(decide(until - 1, until).asleep).toBe(false)
    expect(decide(until, until).asleep).toBe(true)
  })
  it('a wake near the wake time ends at the wake time, not after it', () => {
    const now = at('2026-03-11T05:59:30Z')
    const d = decide(now, wakeFromTap(now))
    expect(d.nextCheckAt).toBe(at('2026-03-11T06:00:00Z'))
    expect(decide(at('2026-03-11T06:00:00Z'), wakeFromTap(now)).asleep).toBe(false)
  })
  it('a stale wake never carries into the next night', () => {
    const until = wakeFromTap(night)
    expect(decide(at('2026-03-11T23:00:00Z'), until).asleep).toBe(true)
  })
  it('a wake further away than one wake length (clock set back) counts as over', () => {
    expect(isWoken(night + 10 * SLEEP_WAKE_MS, night)).toBe(false)
    expect(decide(night, night + 10 * SLEEP_WAKE_MS).asleep).toBe(true)
  })
  it('a wake outside the window is ignored', () => {
    expect(decide(day, day + 1000)).toMatchObject({ woken: false, asleep: false, nextCheckAt: at('2026-03-10T21:00:00Z') })
  })
})

describe('temporary wake', () => {
  it('a touch extends a running wake', () => {
    const until = wakeFromTap(night)
    const later = night + 40_000
    expect(wakeAfterTouch(until, later)).toBe(later + SLEEP_WAKE_MS)
  })
  it('a touch does not start a wake, nor revive an expired one', () => {
    expect(wakeAfterTouch(null, night)).toBeNull()
    const until = wakeFromTap(night)
    expect(wakeAfterTouch(until, until + 5)).toBe(until)
  })
})

describe('timerDelay', () => {
  it('is the distance to the instant', () => {
    expect(timerDelay(1500, 1000)).toBe(500)
  })
  it('is zero when late and capped when very far', () => {
    expect(timerDelay(900, 1000)).toBe(0)
    expect(timerDelay(1000 + 40 * 86_400_000, 1000)).toBe(MAX_TIMER_MS)
  })
  it('needs no timer when nothing is scheduled', () => {
    expect(timerDelay(null, 1000)).toBeNull()
  })
})

describe('keepAwakeDecision', () => {
  it('releases the screen while the sleep overlay is up', () => {
    expect(keepAwakeDecision({ idleKeepAwake: true, asleep: true })).toBe(false)
  })
  it('holds it as before otherwise (awake, or woken)', () => {
    expect(keepAwakeDecision({ idleKeepAwake: true, asleep: false })).toBe(true)
  })
  it('never turns it on by itself (screensaver off, app in the background or something presented)', () => {
    expect(keepAwakeDecision({ idleKeepAwake: false, asleep: false })).toBe(false)
    expect(keepAwakeDecision({ idleKeepAwake: false, asleep: true })).toBe(false)
  })
  it('follows a full night: awake, asleep, woken, asleep, morning', () => {
    const steps: Array<[number, number | null, boolean]> = [
      [day, null, true],
      [night, null, false],
      [night + 5000, wakeFromTap(night), true],
      [night + 5000 + SLEEP_WAKE_MS, wakeFromTap(night), false],
      [at('2026-03-11T06:00:00Z'), null, true],
    ]
    for (const [now, wokenUntil, expected] of steps) {
      const d = decide(now, wokenUntil)
      expect(keepAwakeDecision({ idleKeepAwake: true, asleep: d.asleep })).toBe(expected)
    }
  })
})

describe('motion and text', () => {
  it('Reduce Motion uses opacity only', () => {
    expect(sleepClockMotion(true)).toBe('fade')
    expect(sleepClockMotion(false)).toBe('glide')
  })
  it('names the wake time for VoiceOver', () => {
    expect(sleepLabel('6:00 AM')).toBe('Sleep mode. The screen is dark until 6:00 AM.')
  })
})
