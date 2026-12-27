import { describe, expect, it } from 'vitest'
import {
  MAX_TIMER_MS,
  MAX_WAKE_MS,
  decideSleep,
  isWoken,
  keepAwakeDecision,
  renewWakeIfBusy,
  sleepClockMotion,
  sleepLabel,
  timerDelay,
  wakeAfterTouch,
  wakeFromTap,
  wakeMsFor,
} from './sleep-state'
import { SLEEP_DEFAULTS, type SleepSettings } from './sleep-window'

const settings: SleepSettings = { ...SLEEP_DEFAULTS, days: [...SLEEP_DEFAULTS.days], enabled: true }
/** The screensaver's idle time, here 5 minutes: how long a wake lasts after the last touch. */
const WAKE = 5 * 60_000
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
    const until = wakeFromTap(night, WAKE)
    expect(until).toBe(night + WAKE)
    const d = decide(night + 1000, until)
    expect(d).toMatchObject({ inWindow: true, woken: true, asleep: false, nextCheckAt: until })
  })
  it('sleeps again when the wake runs out', () => {
    const until = wakeFromTap(night, WAKE)
    expect(decide(until - 1, until).asleep).toBe(false)
    expect(decide(until, until).asleep).toBe(true)
  })
  it('a wake near the wake time ends at the wake time, not after it', () => {
    const now = at('2026-03-11T05:59:30Z')
    const d = decide(now, wakeFromTap(now, WAKE))
    expect(d.nextCheckAt).toBe(at('2026-03-11T06:00:00Z'))
    expect(decide(at('2026-03-11T06:00:00Z'), wakeFromTap(now, WAKE)).asleep).toBe(false)
  })
  it('a stale wake never carries into the next night', () => {
    const until = wakeFromTap(night, WAKE)
    expect(decide(at('2026-03-11T23:00:00Z'), until).asleep).toBe(true)
  })
  it('a wake further away than the longest idle time (clock set back) counts as over', () => {
    expect(isWoken(night + MAX_WAKE_MS + 1, night)).toBe(false)
    expect(decide(night, night + MAX_WAKE_MS + 1).asleep).toBe(true)
  })
  it('a wake outside the window is ignored', () => {
    expect(decide(day, day + 1000)).toMatchObject({ woken: false, asleep: false, nextCheckAt: at('2026-03-10T21:00:00Z') })
  })
})

describe('temporary wake', () => {
  it('a touch extends a running wake', () => {
    const until = wakeFromTap(night, WAKE)
    const later = night + 40_000
    expect(wakeAfterTouch(until, later, WAKE)).toBe(later + WAKE)
  })
  it('a touch does not start a wake, nor revive an expired one', () => {
    expect(wakeAfterTouch(null, night, WAKE)).toBeNull()
    const until = wakeFromTap(night, WAKE)
    expect(wakeAfterTouch(until, until + 5, WAKE)).toBe(until)
  })
})

describe('wake length', () => {
  it('is the screensaver idle time, between one minute and the longest option', () => {
    expect(wakeMsFor(5)).toBe(5 * 60_000)
    expect(wakeMsFor(30)).toBe(MAX_WAKE_MS)
    expect(wakeMsFor(1)).toBe(60_000)
    expect(wakeMsFor(0)).toBe(60_000)
    expect(wakeMsFor(999)).toBe(MAX_WAKE_MS)
  })
  it('a tap keeps the screen awake for the whole idle time, not one minute', () => {
    const until = wakeFromTap(night, WAKE)
    expect(decide(night + 4 * 60_000, until).asleep).toBe(false)
    expect(decide(night + WAKE - 1, until).asleep).toBe(false)
    expect(decide(night + WAKE, until).asleep).toBe(true)
  })
  it('a touch near the end starts a fresh idle period', () => {
    const until = wakeFromTap(night, WAKE)
    const touch = night + WAKE - 1000
    const extended = wakeAfterTouch(until, touch, WAKE)!
    expect(decide(night + WAKE + 60_000, extended).asleep).toBe(false)
    expect(decide(touch + WAKE, extended).asleep).toBe(true)
  })
})

describe('renewWakeIfBusy', () => {
  const until = night + WAKE
  it('starts a fresh idle period when the wake runs out while the keyboard is up', () => {
    expect(renewWakeIfBusy(until, until, WAKE, true)).toBe(until + WAKE)
  })
  it('lets it end when nothing is busy', () => {
    expect(renewWakeIfBusy(until, until, WAKE, false)).toBe(until)
  })
  it('never revives a wake that ended long ago, or makes one up', () => {
    expect(renewWakeIfBusy(until, until + 3 * WAKE, WAKE, true)).toBe(until)
    expect(renewWakeIfBusy(null, until, WAKE, true)).toBeNull()
  })
  it('leaves a wake that is still running alone', () => {
    expect(renewWakeIfBusy(until, until - 1000, WAKE, true)).toBe(until)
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
  const decide1 = (o: Partial<Parameters<typeof keepAwakeDecision>[0]>) =>
    keepAwakeDecision({ idleKeepAwake: false, keepScreenOn: false, inBackground: false, asleep: false, ...o })

  it('releases the screen while the sleep overlay is up', () => {
    expect(decide1({ idleKeepAwake: true, asleep: true })).toBe(false)
  })
  it('holds it as before otherwise (awake, or woken)', () => {
    expect(decide1({ idleKeepAwake: true })).toBe(true)
  })
  it('never turns it on by itself (screensaver off, app in the background or something presented)', () => {
    expect(decide1({})).toBe(false)
    expect(decide1({ asleep: true })).toBe(false)
  })
  it('"Keep the screen on" (#180) holds it with no help from the screensaver, while the app is in front', () => {
    expect(decide1({ keepScreenOn: true })).toBe(true)
  })
  it('"Keep the screen on" lets go in the background and during sleep mode', () => {
    expect(decide1({ keepScreenOn: true, inBackground: true })).toBe(false)
    expect(decide1({ keepScreenOn: true, asleep: true })).toBe(false)
  })
  it('for every input: asleep releases; otherwise the screensaver\'s answer, or the switch with the app in front', () => {
    for (const idleKeepAwake of [false, true])
      for (const keepScreenOn of [false, true])
        for (const inBackground of [false, true])
          for (const asleep of [false, true])
            expect(
              keepAwakeDecision({ idleKeepAwake, keepScreenOn, inBackground, asleep }),
              JSON.stringify({ idleKeepAwake, keepScreenOn, inBackground, asleep })
            ).toBe(!asleep && (idleKeepAwake || (keepScreenOn && !inBackground)))
  })
  it('follows a full night: awake, asleep, woken, asleep, morning', () => {
    const steps: Array<[number, number | null, boolean]> = [
      [day, null, true],
      [night, null, false],
      [night + 5000, wakeFromTap(night, WAKE), true],
      [night + WAKE, wakeFromTap(night, WAKE), false],
      [at('2026-03-11T06:00:00Z'), null, true],
    ]
    for (const [now, wokenUntil, expected] of steps) {
      const d = decide(now, wokenUntil)
      expect(decide1({ idleKeepAwake: true, asleep: d.asleep })).toBe(expected)
      expect(decide1({ keepScreenOn: true, asleep: d.asleep })).toBe(expected)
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
