import { describe, expect, it } from 'vitest'
import { createTodayClock } from './clock'

const MINUTE = 60_000
const NOON = Date.UTC(2027, 4, 13, 12)

/** A clock on a time that moves only when the test says so, and the timers it holds. */
function setup(start = NOON) {
  let now = start
  let nextId = 0
  const timers = new Map<number, { fn: () => void; at: number }>()
  const clock = createTodayClock({
    now: () => now,
    setTimer: (fn, ms) => {
      timers.set(++nextId, { fn, at: now + ms })
      return nextId
    },
    clearTimer: (id) => void timers.delete(id as number),
  })
  const seen = { minutes: 0, changes: 0 }
  clock.subscribeMinute(() => (seen.minutes += 1))
  clock.subscribeChanges(() => (seen.changes += 1))
  return {
    clock,
    timers,
    seen,
    /** Lets time pass, firing what is due in order. */
    pass(ms: number) {
      const end = now + ms
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = Math.max(now, due[1].at)
        due[1].fn()
      }
      now = end
    },
    set: (ms: number) => void (now = ms),
  }
}

describe('the clock of the Today screen', () => {
  it('looks again when it is told to, also while it is stopped, and starts no timer for that', () => {
    const t = setup()
    t.clock.look()
    expect(t.clock.changes()).toBe(1)
    expect(t.seen).toEqual({ minutes: 0, changes: 1 })
    expect(t.timers.size).toBe(0)
  })

  it('holds one timer and tells the minute once, on the minute', () => {
    const t = setup(NOON + 12_345)
    t.clock.setChangesAt(NOON + 60 * MINUTE)
    t.clock.setRunning(true)
    expect(t.timers.size).toBe(1)
    expect(t.clock.minute()).toBe(NOON)
    t.pass(MINUTE - 12_345 - 1)
    expect(t.seen.minutes).toBe(0)
    t.pass(1)
    expect([t.seen.minutes, t.clock.minute(), t.timers.size]).toEqual([1, NOON + MINUTE, 1])
    t.pass(10 * MINUTE)
    expect(t.seen).toEqual({ minutes: 11, changes: 0 })
  })

  it('tells the list only at its change, also between two minutes, and then waits for what it says next', () => {
    const t = setup()
    t.clock.setChangesAt(NOON + 90_500)
    t.clock.setRunning(true)
    t.pass(90_499)
    expect(t.seen).toEqual({ minutes: 1, changes: 0 })
    t.pass(1)
    expect(t.seen).toEqual({ minutes: 1, changes: 1 })
    expect(t.clock.changes()).toBe(1)
    t.pass(5 * MINUTE)
    expect(t.seen.changes).toBe(1)
    t.clock.setChangesAt(NOON + 7 * MINUTE)
    t.pass(MINUTE)
    expect(t.seen.changes).toBe(2)
  })

  it('stopped it holds no timer; started again it reads the time at once, and says nothing when nothing changed', () => {
    const t = setup()
    t.clock.setChangesAt(NOON + 30 * MINUTE)
    t.clock.setRunning(true)
    t.clock.setRunning(false)
    expect(t.timers.size).toBe(0)
    t.pass(10 * MINUTE)
    expect(t.seen).toEqual({ minutes: 0, changes: 0 })
    t.clock.setRunning(true)
    expect(t.seen).toEqual({ minutes: 1, changes: 0 })
    t.clock.setRunning(false)
    t.clock.setRunning(true)
    expect(t.seen).toEqual({ minutes: 1, changes: 0 })
    t.clock.setRunning(false)
    t.pass(60 * MINUTE)
    t.clock.setRunning(true)
    expect(t.seen).toEqual({ minutes: 2, changes: 1 })
    expect(t.timers.size).toBe(1)
  })

  it('stays stopped when the list says when it changes next', () => {
    const t = setup()
    t.clock.setChangesAt(NOON + MINUTE)
    expect(t.timers.size).toBe(0)
  })

  it('a timer that fires a moment early does not tell the same minute twice', () => {
    const t = setup()
    t.clock.setRunning(true)
    const [[id, timer]] = [...t.timers]
    t.timers.delete(id)
    t.set(NOON + MINUTE - 2)
    timer.fn()
    expect(t.seen.minutes).toBe(0)
    t.pass(2)
    expect(t.seen.minutes).toBe(1)
  })

  it('the device clock is set back: the list is put together again', () => {
    const t = setup()
    t.clock.setChangesAt(NOON + 30 * MINUTE)
    t.clock.setRunning(true)
    t.set(NOON - 120 * MINUTE)
    t.clock.setRunning(true)
    expect(t.seen).toEqual({ minutes: 1, changes: 1 })
  })

  it('a listener that left hears nothing', () => {
    const t = setup()
    let heard = 0
    t.clock.subscribeMinute(() => (heard += 1))()
    t.clock.setRunning(true)
    t.pass(2 * MINUTE)
    expect(heard).toBe(0)
  })
})
