import { describe, expect, it } from 'vitest'
import {
  addDays,
  completionNextDay,
  dayOfInstant,
  describeTaskRepeat,
  dueLabel,
  hasStreak,
  isOverdue,
  nextScheduleDay,
  repeatRule,
  scheduleKind,
  scheduleOccursOn,
  streakLabel,
  taskDay,
  taskStreak,
  type ScheduleCompletion,
  type ScheduleTask,
} from './task-schedule'
import { parseWallClock } from './wallclock'

const NY = 'America/New_York'
const LONDON = 'Europe/London'
const AUCKLAND = 'Pacific/Auckland'

/** A task created at noon UTC on 2026-12-01 with no schedule (a pre-v9 task). */
const task = (over: Partial<ScheduleTask> = {}): ScheduleTask => ({
  recurrence: null,
  created_at: '2026-12-01T12:00:00.000Z',
  time_block: null,
  due_date: null,
  due_time: null,
  end_date: null,
  repeat_mode: 'schedule',
  repeat_every_days: null,
  ...over,
})

/** An instant at a household wall-clock time. */
const at = (wall: string, tz = NY) => parseWallClock(wall, tz)
const iso = (wall: string, tz = NY) => at(wall, tz).toISOString()

const day = (t: ScheduleTask, today: string, lastDoneAt: string | null = null, tz = NY) => taskDay(t, { today, tz, lastDoneAt })

describe('task type and schedule kind', () => {
  it('every pre-v9 task (no date, preset or no recurrence) is legacy', () => {
    for (const recurrence of [null, '', 'none', 'daily', 'weekly', 'monthly', 'fortnightly']) {
      expect(scheduleKind(task({ recurrence })), String(recurrence)).toBe('legacy')
    }
  })

  it('a date and no repeat is a one-off; a date and a repeat is a schedule; an RRULE line is a schedule even without a date', () => {
    expect(scheduleKind(task({ due_date: '2026-12-20' }))).toBe('once')
    expect(scheduleKind(task({ due_date: '2026-12-20', recurrence: 'nonsense' }))).toBe('once')
    expect(scheduleKind(task({ due_date: '2026-12-20', recurrence: 'weekly' }))).toBe('schedule')
    expect(scheduleKind(task({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE' }))).toBe('schedule')
    expect(scheduleKind(task({ repeat_mode: 'completion', repeat_every_days: 3 }))).toBe('completion')
    // completion mode without N (refused by the schema) falls back to the schedule rules
    expect(scheduleKind(task({ repeat_mode: 'completion', repeat_every_days: null }))).toBe('legacy')
  })

  it('repeatRule maps presets, keeps valid RRULE lines and drops anything else', () => {
    expect(repeatRule('daily')).toBe('RRULE:FREQ=DAILY')
    expect(repeatRule('weekly')).toBe('RRULE:FREQ=WEEKLY')
    expect(repeatRule('monthly')).toBe('RRULE:FREQ=MONTHLY')
    expect(repeatRule('RRULE:FREQ=WEEKLY;BYDAY=MO')).toBe('RRULE:FREQ=WEEKLY;BYDAY=MO')
    expect(repeatRule('RRULE:FREQ=NOPE')).toBeNull()
    expect(repeatRule('none')).toBeNull()
    expect(repeatRule(null)).toBeNull()
  })

  it('the anchor is the due date, else the household day of created_at', () => {
    // 2026-12-01T03:00Z is still Nov 30 in New York.
    const t = task({ recurrence: 'RRULE:FREQ=DAILY', created_at: '2026-12-01T03:00:00.000Z' })
    expect(scheduleOccursOn(t, '2026-11-30', NY)).toBe(true)
    expect(scheduleOccursOn(t, '2026-11-29', NY)).toBe(false)
  })
})

describe('legacy tasks keep the pre-v9 board', () => {
  it('show every day whatever the recurrence says, and are never overdue without a time', () => {
    for (const recurrence of [null, 'weekly', 'monthly']) {
      for (const today of ['2026-12-01', '2026-12-02', '2027-03-15']) {
        const info = day(task({ recurrence }), today)
        expect(info).toMatchObject({ kind: 'legacy', dueToday: true, dueDay: today, nextDay: null, ended: false })
        expect(isOverdue(info, false, today, at(`${today}T23:59:00`))).toBe(false)
      }
    }
  })

  it('a legacy task done yesterday shows again today (done state resets each day, as before)', () => {
    expect(day(task(), '2026-12-05', iso('2026-12-04T10:00:00')).dueToday).toBe(true)
  })

  it('an end date ends even a legacy task', () => {
    const t = task({ recurrence: 'daily', end_date: '2026-12-10' })
    expect(day(t, '2026-12-10').dueToday).toBe(true)
    expect(day(t, '2026-12-11')).toMatchObject({ dueToday: false, ended: true })
  })
})

describe('one-off chores with a date', () => {
  const t = task({ due_date: '2026-12-20', due_time: '15:00' })

  it('are hidden before the due date with that date as the next day', () => {
    expect(day(t, '2026-12-19')).toMatchObject({ kind: 'once', dueToday: false, nextDay: '2026-12-20', ended: false })
  })

  it('are due on the date, overdue once the due time has passed', () => {
    const info = day(t, '2026-12-20')
    expect(info).toMatchObject({ dueToday: true, dueDay: '2026-12-20' })
    expect(info.dueAt?.toISOString()).toBe(iso('2026-12-20T15:00:00'))
    expect(isOverdue(info, false, '2026-12-20', at('2026-12-20T14:59:00'))).toBe(false)
    expect(isOverdue(info, false, '2026-12-20', at('2026-12-20T15:00:00'))).toBe(true)
    expect(isOverdue(info, true, '2026-12-20', at('2026-12-20T16:00:00'))).toBe(false)
  })

  it('carry over until done and are overdue every following day', () => {
    const info = day(t, '2026-12-23')
    expect(info).toMatchObject({ dueToday: true, dueDay: '2026-12-20' })
    expect(isOverdue(info, false, '2026-12-23', at('2026-12-23T08:00:00'))).toBe(true)
  })

  it('show as done on the day they were done and disappear the next day', () => {
    expect(day(t, '2026-12-22', iso('2026-12-22T09:00:00'))).toMatchObject({ dueToday: true, dueDay: '2026-12-22' })
    expect(day(t, '2026-12-23', iso('2026-12-22T09:00:00'))).toMatchObject({ dueToday: false, ended: true })
  })

  it('a completion late in the evening counts for its household day, not the UTC day', () => {
    // 23:30 in New York is already the next day in UTC.
    expect(day(t, '2026-12-20', iso('2026-12-20T23:30:00')).dueToday).toBe(true)
    expect(day(t, '2026-12-21', iso('2026-12-20T23:30:00')).dueToday).toBe(false)
  })
})

describe('schedule repeats', () => {
  it('weekly falls on the anchor weekday only, from the anchor on', () => {
    // 2026-12-21 is a Monday.
    const t = task({ due_date: '2026-12-21', recurrence: 'weekly' })
    expect(day(t, '2026-12-14')).toMatchObject({ dueToday: false, nextDay: '2026-12-21' })
    expect(day(t, '2026-12-21')).toMatchObject({ dueToday: true, nextDay: '2026-12-28' })
    expect(day(t, '2026-12-22')).toMatchObject({ dueToday: false, nextDay: '2026-12-28', ended: false })
    expect(day(t, '2027-01-04').dueToday).toBe(true)
  })

  it('a missed occurrence is not carried over (never overdue the next day)', () => {
    const t = task({ due_date: '2026-12-21', recurrence: 'daily', due_time: '08:00' })
    const info = day(t, '2026-12-22')
    expect(info.dueDay).toBe('2026-12-22')
    expect(isOverdue(info, false, '2026-12-22', at('2026-12-22T07:00:00'))).toBe(false)
  })

  it('chosen weekdays (a routine on school days)', () => {
    const t = task({ due_date: '2026-12-21', recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', time_block: 'morning' })
    const days = Array.from({ length: 7 }, (_, i) => addDays('2026-12-21', i)).filter((d) => day(t, d).dueToday)
    expect(days).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'])
    expect(day(t, '2026-12-26').nextDay).toBe('2026-12-28')
  })

  it('monthly on the 31st skips months without a 31st, as events do', () => {
    const t = task({ due_date: '2027-01-31', recurrence: 'monthly' })
    expect(day(t, '2027-01-31').dueToday).toBe(true)
    expect(day(t, '2027-02-28').dueToday).toBe(false)
    expect(nextScheduleDay(t, '2027-01-31', NY)).toBe('2027-03-31')
    expect(day(t, '2027-04-30').dueToday).toBe(false)
  })

  it('far from the anchor is still exact (the rule is fast-forwarded)', () => {
    const t = task({ due_date: '2020-01-06', recurrence: 'weekly' })
    expect(day(t, '2026-12-21').dueToday).toBe(true)
    expect(day(t, '2026-12-22').dueToday).toBe(false)
  })
})

describe('end date', () => {
  const t = task({ due_date: '2026-12-21', recurrence: 'weekly', end_date: '2027-01-04' })

  it('is inclusive, and nothing shows after it', () => {
    expect(day(t, '2027-01-04').dueToday).toBe(true)
    expect(day(t, '2027-01-04').nextDay).toBeNull()
    expect(day(t, '2027-01-05')).toMatchObject({ dueToday: false, ended: true, nextDay: null })
    expect(day(t, '2027-01-11')).toMatchObject({ dueToday: false, ended: true })
  })

  it('the last occurrence before it has no next day; a day between them knows there is none left', () => {
    const between = task({ due_date: '2026-12-21', recurrence: 'weekly', end_date: '2027-01-02' })
    expect(day(between, '2026-12-29')).toMatchObject({ dueToday: false, nextDay: null, ended: true })
  })

  it('applies to after-completion repeats too', () => {
    const c = task({ repeat_mode: 'completion', repeat_every_days: 3, due_date: '2026-12-01', end_date: '2026-12-10' })
    expect(day(c, '2026-12-09', iso('2026-12-06T10:00:00')).dueToday).toBe(true)
    // Done on the 9th: next would be the 12th, after the end.
    expect(day(c, '2026-12-09', iso('2026-12-09T10:00:00'))).toMatchObject({ dueToday: true, nextDay: null })
    expect(day(c, '2026-12-10', iso('2026-12-09T10:00:00'))).toMatchObject({ dueToday: false, ended: true })
  })
})

describe('repeat after completion', () => {
  const every = (n: number, over: Partial<ScheduleTask> = {}) => task({ repeat_mode: 'completion', repeat_every_days: n, ...over })

  it('is due on its anchor until first done', () => {
    expect(day(every(3, { due_date: '2026-12-10' }), '2026-12-09')).toMatchObject({ dueToday: false, nextDay: '2026-12-10' })
    expect(day(every(3, { due_date: '2026-12-10' }), '2026-12-10')).toMatchObject({ dueToday: true, dueDay: '2026-12-10' })
    // no date: from the day it was created
    expect(day(every(3), '2026-12-01').dueToday).toBe(true)
  })

  it('shows as done on the day it is done, then hides until N days later', () => {
    const t = every(3, { due_date: '2026-12-01' })
    const done = iso('2026-12-05T18:00:00')
    expect(day(t, '2026-12-05', done)).toMatchObject({ dueToday: true, nextDay: '2026-12-08' })
    expect(day(t, '2026-12-06', done)).toMatchObject({ dueToday: false, nextDay: '2026-12-08' })
    expect(day(t, '2026-12-07', done).dueToday).toBe(false)
    expect(day(t, '2026-12-08', done)).toMatchObject({ dueToday: true, dueDay: '2026-12-08' })
  })

  it('carries over and is overdue until done', () => {
    const t = every(3, { due_date: '2026-12-01' })
    const info = day(t, '2026-12-11', iso('2026-12-05T18:00:00'))
    expect(info).toMatchObject({ dueToday: true, dueDay: '2026-12-08' })
    expect(isOverdue(info, false, '2026-12-11', at('2026-12-11T00:01:00'))).toBe(true)
  })

  it('never comes before its due date (a date moved later wins)', () => {
    expect(completionNextDay(every(2, { due_date: '2026-12-20' }), iso('2026-12-01T10:00:00'), NY)).toBe('2026-12-20')
  })

  it.each([
    ['a month end', '2027-01-30T10:00:00', 3, '2027-02-02'],
    ['a 30-day month', '2027-04-29T10:00:00', 2, '2027-05-01'],
    ['a year end', '2026-12-30T10:00:00', 5, '2027-01-04'],
    ['into a leap day', '2028-02-27T10:00:00', 2, '2028-02-29'],
    ['over a leap day', '2028-02-28T10:00:00', 2, '2028-03-01'],
    ['a long interval', '2026-12-19T10:00:00', 365, '2027-12-19'],
  ])('across %s', (_label, doneWall, n, expected) => {
    expect(completionNextDay(every(n), iso(doneWall), NY)).toBe(expected)
  })

  it.each([
    // Spring forward and fall back, a completion in the last hour of the change day.
    ['New York spring forward', NY, '2026-03-08T23:30:00', '2026-03-11'],
    ['New York fall back', NY, '2026-11-01T23:30:00', '2026-11-04'],
    ['London spring forward', LONDON, '2026-03-29T23:30:00', '2026-04-01'],
    ['London fall back', LONDON, '2026-10-25T23:30:00', '2026-10-28'],
    ['Auckland spring forward', AUCKLAND, '2026-09-27T23:30:00', '2026-09-30'],
    ['Auckland fall back', AUCKLAND, '2026-04-05T23:30:00', '2026-04-08'],
    // Just after midnight on the change day stays on that day too.
    ['New York fall back, 00:30', NY, '2026-11-01T00:30:00', '2026-11-04'],
  ])('a completion late on the day of the %s stays on its day (every 3 days)', (_label, tz, wall, expected) => {
    const doneAt = iso(wall, tz)
    expect(dayOfInstant(doneAt, tz)).toBe(wall.slice(0, 10))
    expect(completionNextDay(every(3), doneAt, tz)).toBe(expected)
    expect(taskDay(every(3), { today: addDays(expected, -1), tz, lastDoneAt: doneAt }).dueToday).toBe(false)
    expect(taskDay(every(3), { today: expected, tz, lastDoneAt: doneAt }).dueToday).toBe(true)
  })

  it('a due time on a DST spring-forward day still resolves, and the chore is overdue after it', () => {
    // 02:30 does not exist in New York on 2026-03-08.
    const t = every(1, { due_date: '2026-03-08', due_time: '02:30' })
    const info = day(t, '2026-03-08')
    expect(info.dueAt).not.toBeNull()
    expect(isOverdue(info, false, '2026-03-08', at('2026-03-08T01:00:00'))).toBe(false)
    expect(isOverdue(info, false, '2026-03-08', at('2026-03-08T04:00:00'))).toBe(true)
  })
})

describe('streaks', () => {
  const daily = task({ due_date: '2026-12-01', recurrence: 'daily' })
  const done = (wall: string, member = 'm1'): ScheduleCompletion => ({ member_id: member, completed_at: iso(wall), status: 'done' })
  const skipped = (wall: string, member = 'm1'): ScheduleCompletion => ({ member_id: member, completed_at: iso(wall), status: 'skipped' })

  it('counts consecutive done days; today not yet done does not break it', () => {
    const rows = [done('2026-12-17T09:00:00'), done('2026-12-18T09:00:00'), done('2026-12-19T09:00:00')]
    expect(taskStreak(daily, rows, null, '2026-12-20', NY)).toEqual({ count: 3, capped: false })
    expect(taskStreak(daily, [...rows, done('2026-12-20T07:00:00')], null, '2026-12-20', NY)).toEqual({ count: 4, capped: false })
  })

  it('a skipped day neither adds nor breaks', () => {
    const rows = [done('2026-12-17T09:00:00'), skipped('2026-12-18T09:00:00'), done('2026-12-19T09:00:00')]
    expect(taskStreak(daily, rows, null, '2026-12-20', NY)).toEqual({ count: 2, capped: false })
    // Skipping today keeps yesterday's streak, and tomorrow's completion continues it.
    expect(taskStreak(daily, [...rows, skipped('2026-12-20T07:00:00')], null, '2026-12-20', NY)!.count).toBe(2)
    expect(taskStreak(daily, [...rows, skipped('2026-12-20T07:00:00'), done('2026-12-21T07:00:00')], null, '2026-12-21', NY)!.count).toBe(3)
  })

  it('a missing day ends it', () => {
    const rows = [done('2026-12-16T09:00:00'), done('2026-12-17T09:00:00'), done('2026-12-19T09:00:00')]
    expect(taskStreak(daily, rows, null, '2026-12-20', NY)!.count).toBe(1)
  })

  it('a done row and a skip on one day count as done', () => {
    const rows = [skipped('2026-12-19T09:00:00', 'm2'), done('2026-12-19T10:00:00')]
    expect(taskStreak(daily, rows, null, '2026-12-20', NY)!.count).toBe(1)
  })

  it('only the occurrence days of a weekly chore count', () => {
    const weekly = task({ due_date: '2026-11-30', recurrence: 'weekly' }) // Mondays
    const rows = [done('2026-12-07T09:00:00'), done('2026-12-14T09:00:00')]
    expect(taskStreak(weekly, rows, null, '2026-12-20', NY)!.count).toBe(2)
    expect(taskStreak(weekly, rows, null, '2026-12-22', NY)!.count).toBe(0) // Monday the 21st missed
  })

  it('a shared task counts the subject member only', () => {
    const rows = [done('2026-12-18T09:00:00', 'm1'), done('2026-12-19T09:00:00', 'm2')]
    expect(taskStreak(daily, rows, 'm2', '2026-12-20', NY)!.count).toBe(1)
    expect(taskStreak(daily, rows, 'm1', '2026-12-20', NY)!.count).toBe(0)
    expect(taskStreak(daily, rows, null, '2026-12-20', NY)!.count).toBe(2)
  })

  it('stops at the anchor, and is capped at the lookback', () => {
    const rows = Array.from({ length: 30 }, (_, i) => done(`${addDays('2026-12-01', i)}T09:00:00`))
    expect(taskStreak(daily, rows, null, '2026-12-31', NY)).toEqual({ count: 30, capped: false })
    const old = task({ due_date: '2026-01-01', recurrence: 'daily' })
    const many = Array.from({ length: 100 }, (_, i) => done(`${addDays('2026-09-01', i)}T09:00:00`))
    expect(taskStreak(old, many, null, '2026-12-10', NY, 60)).toEqual({ count: 60, capped: true })
  })

  it('only scheduled repeats and dateless daily tasks have streaks', () => {
    expect(hasStreak(daily)).toBe(true)
    expect(hasStreak(task({ recurrence: 'daily' }))).toBe(true)
    expect(hasStreak(task({ recurrence: 'weekly' }))).toBe(false)
    expect(hasStreak(task({ due_date: '2026-12-01' }))).toBe(false)
    expect(hasStreak(task({ repeat_mode: 'completion', repeat_every_days: 2 }))).toBe(false)
    expect(taskStreak(task({ due_date: '2026-12-01' }), [], null, '2026-12-20', NY)).toBeNull()
  })

  it('labels', () => {
    expect(streakLabel(null)).toBeNull()
    expect(streakLabel({ count: 1, capped: false })).toBeNull()
    expect(streakLabel({ count: 4, capped: false })).toBe('4 in a row')
    expect(streakLabel({ count: 61, capped: true })).toBe('61+ in a row')
  })
})

describe('due labels and repeat text', () => {
  const fmt = (hhmm: string) => `<${hhmm}>`

  it('says when a chore is due, overdue, next, done or ended', () => {
    const once = task({ due_date: '2026-12-20', due_time: '15:00' })
    expect(dueLabel(once, day(once, '2026-12-20'), '2026-12-20', fmt)).toBe('Due <15:00>')
    expect(dueLabel(once, day(once, '2026-12-20'), '2026-12-20', fmt, true)).toBe('Overdue since <15:00>')
    expect(dueLabel(once, day(once, '2026-12-22'), '2026-12-22', fmt)).toBe('Overdue since Dec 20')
    expect(dueLabel(once, day(once, '2026-12-18'), '2026-12-18', fmt)).toBe('Next: Dec 20')
    expect(dueLabel(once, day(once, '2026-12-23', iso('2026-12-22T10:00:00')), '2026-12-23', fmt)).toBe('Done')
    const noTime = task({ due_date: '2026-12-20' })
    expect(dueLabel(noTime, day(noTime, '2026-12-20'), '2026-12-20', fmt)).toBe('Due today')
    const weekly = task({ due_date: '2026-12-21', recurrence: 'weekly', end_date: '2026-12-28' })
    expect(dueLabel(weekly, day(weekly, '2026-12-21'), '2026-12-21', fmt)).toBeNull()
    expect(dueLabel(weekly, day(weekly, '2027-01-05'), '2027-01-05', fmt)).toBe('Ended')
    expect(dueLabel(task(), day(task(), '2026-12-21'), '2026-12-21', fmt)).toBeNull()
    // another year shows the year
    expect(dueLabel(once, day(once, '2026-12-18'), '2025-12-18', fmt)).toBe('Next: Dec 20, 2026')
  })

  it('describes every repeat', () => {
    expect(describeTaskRepeat(task())).toBe('Does not repeat')
    expect(describeTaskRepeat(task({ recurrence: 'weekly' }))).toBe('Weekly')
    expect(describeTaskRepeat(task({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE' }))).toBe('Every week on Mon, Wed')
    expect(describeTaskRepeat(task({ recurrence: 'RRULE:FREQ=DAILY' }))).toBe('Daily')
    expect(describeTaskRepeat(task({ repeat_mode: 'completion', repeat_every_days: 3 }))).toBe('Every 3 days after done')
    expect(describeTaskRepeat(task({ repeat_mode: 'completion', repeat_every_days: 1 }))).toBe('Every day after done')
    expect(describeTaskRepeat(task({ due_date: '2026-12-01', recurrence: 'daily', end_date: '2026-12-31' }))).toBe(
      'Daily, until Dec 31, 2026'
    )
  })
})
