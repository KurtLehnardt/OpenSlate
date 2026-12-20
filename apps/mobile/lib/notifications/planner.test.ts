import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PLANNER_PREFS,
  tasksDueOn,
  MAX_NOTIFICATIONS,
  afterQuietHours,
  parseTimeOfDay,
  planNotifications,
  resolveQuietWindow,
  type PlannerEvent,
  type PlannerPrefs,
  type PlannerTask,
} from './planner'

const NY = 'America/New_York'
const LA = 'America/Los_Angeles'
// 10:00 in New York (EST).
const NOW = new Date('2026-01-15T15:00:00Z')

const prefs = (over: Partial<PlannerPrefs> = {}): PlannerPrefs => ({
  ...DEFAULT_PLANNER_PREFS,
  task_digest: false,
  ...over,
})
const ev = (id: string, start_time: string, over: Partial<PlannerEvent> = {}): PlannerEvent => ({
  id,
  title: `Event ${id}`,
  start_time,
  all_day: false,
  reminder_minutes: 15,
  ...over,
})
const tasks: PlannerTask[] = [
  { id: 't1', title: 'Dishes' },
  { id: 't2', title: 'Trash' },
]
const iso = (n: { fireAt: Date }) => n.fireAt.toISOString()

describe('limits and ordering', () => {
  it('caps at 60 and keeps the earliest first', () => {
    // Event i starts i+3 hours from now, written as New York wall-clock (EST = UTC-5).
    const ny = Array.from({ length: 100 }, (_, i) => {
      const t = new Date(NOW.getTime() + (i + 3) * 3_600_000 - 5 * 3_600_000)
      return ev(`e${i}`, t.toISOString().slice(0, 19))
    })
    const plan = planNotifications({ events: ny.reverse(), tasks: [], prefs: prefs(), now: NOW, tz: NY })
    expect(plan).toHaveLength(MAX_NOTIFICATIONS)
    expect(MAX_NOTIFICATIONS).toBe(60)
    const times = plan.map((n) => n.fireAt.getTime())
    expect(times).toEqual([...times].sort((a, b) => a - b))
    // First: event 0 starts 13:00Z, reminder 15 min earlier.
    expect(iso(plan[0])).toBe('2026-01-15T17:45:00.000Z')
    expect(plan[0].id).toBe('event:e0:2026-01-15T13:00:00')
  })

  it('never exceeds 60 even when asked for more', () => {
    const events = Array.from({ length: 80 }, (_, i) => ev(`e${i}`, `2026-01-16T${String(i % 24).padStart(2, '0')}:30:00`))
    const plan = planNotifications({ events, tasks: [], prefs: prefs(), now: NOW, tz: NY, limit: 500 })
    expect(plan.length).toBeLessThanOrEqual(60)
  })

  it('digests and events interleave by time', () => {
    const plan = planNotifications({
      events: [ev('a', '2026-01-16T07:30:00')],
      tasks,
      prefs: prefs({ task_digest: true }),
      now: NOW,
      tz: NY,
    })
    expect(plan.slice(0, 3).map((n) => n.data.kind)).toEqual(['event', 'digest', 'digest'])
  })
})

describe('past times and window', () => {
  it('skips reminders whose fire time has passed, keeps later ones', () => {
    const plan = planNotifications({
      events: [
        ev('past', '2026-01-15T09:00:00'),
        ev('started-soon', '2026-01-15T10:10:00'), // reminder 09:55 is past
        ev('ok', '2026-01-15T10:20:00'), // reminder 10:05 NY
      ],
      tasks: [],
      prefs: prefs(),
      now: NOW,
      tz: NY,
    })
    expect(plan.map((n) => n.data.eventId)).toEqual(['ok'])
  })

  it('skips events beyond the 7-day window', () => {
    const plan = planNotifications({
      events: [ev('near', '2026-01-21T09:00:00'), ev('far', '2026-01-23T09:00:00')],
      tasks: [],
      prefs: prefs(),
      now: NOW,
      tz: NY,
    })
    expect(plan.map((n) => n.data.eventId)).toEqual(['near'])
  })

  it('drops a malformed event without losing the others', () => {
    const plan = planNotifications({
      events: [ev('bad', '2026-01-16 09:00'), ev('good', '2026-01-16T09:00:00')],
      tasks: [],
      prefs: prefs(),
      now: NOW,
      tz: NY,
    })
    expect(plan.map((n) => n.data.eventId)).toEqual(['good'])
  })
})

describe('event reminders', () => {
  it('fires each event at its own reminder_minutes (10 and 60), ignoring the prefs default', () => {
    const plan = planNotifications({
      events: [
        ev('ten', '2026-01-16T10:00:00', { reminder_minutes: 10 }),
        ev('sixty', '2026-01-16T12:00:00', { reminder_minutes: 60 }),
      ],
      tasks: [],
      prefs: prefs({ event_reminder_minutes: 30 }),
      now: NOW,
      tz: NY,
    })
    expect(plan.map((n) => [n.data.eventId, iso(n)])).toEqual([
      ['ten', '2026-01-16T14:50:00.000Z'], // 09:50 EST
      ['sixty', '2026-01-16T16:00:00.000Z'], // 11:00 EST
    ])
  })

  it('reminder_minutes null means no reminder for a timed event', () => {
    const plan = planNotifications({
      events: [ev('none', '2026-01-16T10:00:00', { reminder_minutes: null })],
      tasks: [],
      prefs: prefs({ event_reminder_minutes: 15 }),
      now: NOW,
      tz: NY,
    })
    expect(plan).toEqual([])
  })

  it('reminder_minutes null means no reminder for an all-day event', () => {
    const plan = planNotifications({
      events: [ev('none', '2026-01-16T00:00:00', { all_day: true, reminder_minutes: null })],
      tasks: [],
      prefs: prefs(),
      now: NOW,
      tz: NY,
    })
    expect(plan).toEqual([])
  })

  it('reminder_minutes 0 fires at the start', () => {
    const [n] = planNotifications({
      events: [ev('now', '2026-01-16T10:00:00', { reminder_minutes: 0 })],
      tasks: [],
      prefs: prefs(),
      now: NOW,
      tz: NY,
    })
    expect(iso(n)).toBe('2026-01-16T15:00:00.000Z')
    expect(n.body).toContain('Starting now')
  })

  it('an all-day event counts as starting at 09:00 household time', () => {
    const plan = planNotifications({
      events: [
        ev('ad0', '2026-01-16T00:00:00', { all_day: true, reminder_minutes: 0 }),
        ev('ad60', '2026-01-17T00:00:00', { all_day: true, reminder_minutes: 60 }),
      ],
      tasks: [],
      prefs: prefs(),
      now: NOW,
      tz: NY,
    })
    expect(plan.map((n) => [n.data.eventId, iso(n)])).toEqual([
      ['ad0', '2026-01-16T14:00:00.000Z'], // 09:00 EST
      ['ad60', '2026-01-17T13:00:00.000Z'], // 08:00 EST
    ])
    expect(plan[0].body).toBe('All day today')
  })

  it('taps open the event or the tasks tab', () => {
    const plan = planNotifications({
      events: [ev('abc~20260116T090000', '2026-01-16T09:00:00')],
      tasks,
      prefs: prefs({ task_digest: true }),
      now: NOW,
      tz: NY,
    })
    const event = plan.find((n) => n.data.kind === 'event')!
    const digest = plan.find((n) => n.data.kind === 'digest')!
    expect(event.data.url).toBe('/event/abc~20260116T090000')
    expect(digest.data.url).toBe('/(tabs)/tasks?segment=tasks')
  })

  it('is empty when reminders are off', () => {
    const plan = planNotifications({
      events: [ev('a', '2026-01-16T10:00:00')],
      tasks: [],
      prefs: prefs({ event_reminders: false }),
      now: NOW,
      tz: NY,
    })
    expect(plan).toEqual([])
  })

  it('each occurrence of an expanded series gets its own reminder', () => {
    const plan = planNotifications({
      events: [ev('series', '2026-01-16T09:00:00'), ev('series', '2026-01-23T09:00:00'), ev('series', '2026-01-20T09:00:00')],
      tasks: [],
      prefs: prefs(),
      now: NOW,
      tz: NY,
    })
    // 01-23 is beyond the window; the other two keep distinct ids.
    expect(plan.map((n) => n.id)).toEqual(['event:series:2026-01-16T09:00:00', 'event:series:2026-01-20T09:00:00'])
  })
})

describe('daily digest', () => {
  it('fires at the digest time in the household zone, one per day', () => {
    const plan = planNotifications({ events: [], tasks, prefs: prefs({ task_digest: true }), now: NOW, tz: NY })
    // 08:00 NY has passed today; Jan 16..22 -> only those <= now+7d (Jan 22 15:00Z) count: 16..22 = 7 days.
    expect(plan).toHaveLength(7)
    expect(iso(plan[0])).toBe('2026-01-16T13:00:00.000Z')
    expect(plan[0].data).toEqual({ kind: 'digest', day: '2026-01-16', url: '/(tabs)/tasks?segment=tasks' })
    expect(plan[0].body).toBe('2 tasks: Dishes, Trash')
  })

  it('same prefs, other zone, other instant', () => {
    const [n] = planNotifications({ events: [], tasks, prefs: prefs({ task_digest: true }), now: NOW, tz: LA })
    // Now is 07:00 in LA, so today's 08:00 digest is still ahead: 16:00Z.
    expect(iso(n)).toBe('2026-01-15T16:00:00.000Z')
  })

  it('keeps 08:00 local across the spring DST change', () => {
    const plan = planNotifications({
      events: [],
      tasks,
      prefs: prefs({ task_digest: true }),
      now: new Date('2026-03-07T10:00:00Z'),
      tz: NY,
    })
    const byDay = Object.fromEntries(plan.map((n) => [n.data.day, iso(n)]))
    expect(byDay['2026-03-07']).toBe('2026-03-07T13:00:00.000Z') // EST
    expect(byDay['2026-03-08']).toBe('2026-03-08T12:00:00.000Z') // EDT
    expect(byDay['2026-03-09']).toBe('2026-03-09T12:00:00.000Z')
  })

  it('keeps 08:00 local across the fall DST change', () => {
    const plan = planNotifications({
      events: [],
      tasks,
      prefs: prefs({ task_digest: true }),
      now: new Date('2026-10-31T10:00:00Z'),
      tz: NY,
    })
    const byDay = Object.fromEntries(plan.map((n) => [n.data.day, iso(n)]))
    expect(byDay['2026-10-31']).toBe('2026-10-31T12:00:00.000Z') // EDT
    expect(byDay['2026-11-01']).toBe('2026-11-01T13:00:00.000Z') // EST
  })

  it('skips the digest when there are no tasks or it is off', () => {
    expect(planNotifications({ events: [], tasks: [], prefs: prefs({ task_digest: true }), now: NOW, tz: NY })).toEqual([])
    expect(planNotifications({ events: [], tasks, prefs: prefs({ task_digest: false }), now: NOW, tz: NY })).toEqual([])
  })

  it('summarises many tasks', () => {
    const many = ['A', 'B', 'C', 'D', 'E'].map((title, i) => ({ id: `t${i}`, title }))
    const [n] = planNotifications({ events: [], tasks: many, prefs: prefs({ task_digest: true }), now: NOW, tz: NY })
    expect(n.body).toBe('5 tasks: A, B, C and 2 more')
  })

  it('falls back to 08:00 on a malformed digest time', () => {
    const [n] = planNotifications({
      events: [],
      tasks,
      prefs: prefs({ task_digest: true, task_digest_time: 'soon' }),
      now: NOW,
      tz: NY,
    })
    expect(iso(n)).toBe('2026-01-16T13:00:00.000Z')
  })
})

describe('quiet hours', () => {
  const quiet = { quiet_hours_start: '22:00', quiet_hours_end: '07:00' }

  it('parses times and resolves the window (from the prefs only)', () => {
    expect(parseTimeOfDay('07:30')).toBe(450)
    expect(parseTimeOfDay('07:30:00')).toBe(450)
    expect(parseTimeOfDay('24:00')).toBeNull()
    expect(parseTimeOfDay(null)).toBeNull()
    expect(resolveQuietWindow(prefs())).toBeNull()
    expect(resolveQuietWindow(prefs(quiet))).toEqual({ start: 1320, end: 420 })
    expect(resolveQuietWindow(prefs({ quiet_hours_start: '22:00' }))).toBeNull()
    expect(resolveQuietWindow(prefs({ quiet_hours_start: '08:00', quiet_hours_end: '08:00' }))).toBeNull()
  })

  it('pushes a reminder inside the window to its end, when the event is still ahead', () => {
    const [n] = planNotifications({
      // fire 06:55 -> pushed to 07:00, event at 07:10 is still ahead
      events: [ev('a', '2026-01-16T07:10:00')],
      tasks: [],
      prefs: prefs(quiet),
      now: NOW,
      tz: NY,
    })
    expect(iso(n)).toBe('2026-01-16T12:00:00.000Z')
  })

  it('drops a reminder that would only fire after the event began', () => {
    const plan = planNotifications({
      events: [ev('early', '2026-01-16T06:30:00'), ev('late', '2026-01-15T23:00:00')],
      tasks: [],
      prefs: prefs(quiet),
      now: NOW,
      tz: NY,
    })
    expect(plan).toEqual([])
  })

  it('a reminder just outside the window is untouched (end exclusive, start inclusive)', () => {
    const plan = planNotifications({
      events: [ev('a', '2026-01-16T07:15:00'), ev('b', '2026-01-15T22:15:00')],
      tasks: [],
      prefs: prefs(quiet),
      now: NOW,
      tz: NY,
    })
    // a: fire 07:00 exactly -> allowed. b: fire 22:00 exactly -> inside, pushed past event -> dropped.
    expect(plan.map((n) => [n.data.eventId, iso(n)])).toEqual([['a', '2026-01-16T12:00:00.000Z']])
  })

  it('pushes the digest to the window end, crossing midnight', () => {
    const plan = planNotifications({
      events: [],
      tasks,
      prefs: prefs({ task_digest: true, task_digest_time: '23:30', ...quiet }),
      now: NOW,
      tz: NY,
    })
    // 23:30 Jan 15 -> Jan 16 07:00 EST; 23:30 Jan 16 -> Jan 17 07:00.
    expect(iso(plan[0])).toBe('2026-01-16T12:00:00.000Z')
    expect(iso(plan[1])).toBe('2026-01-17T12:00:00.000Z')
    expect(plan.every((n) => n.data.kind === 'digest')).toBe(true)
  })

  it('handles a window inside one day', () => {
    const win = { start: 13 * 60, end: 14 * 60 }
    expect(afterQuietHours(new Date('2026-01-15T18:30:00Z'), win, NY).toISOString()).toBe('2026-01-15T19:00:00.000Z')
    expect(afterQuietHours(new Date('2026-01-15T19:00:00Z'), win, NY).toISOString()).toBe('2026-01-15T19:00:00.000Z')
    expect(afterQuietHours(new Date('2026-01-15T17:59:00Z'), win, NY).toISOString()).toBe('2026-01-15T17:59:00.000Z')
    expect(afterQuietHours(new Date('2026-01-15T18:30:00Z'), null, NY).toISOString()).toBe('2026-01-15T18:30:00.000Z')
  })

  it('with no quiet hours in the prefs a reminder fires when it is due, whatever the time of night (display sleep mode is not quiet hours)', () => {
    const [n] = planNotifications({
      events: [ev('a', '2026-01-16T07:10:00')],
      tasks: [],
      prefs: prefs(),
      now: NOW,
      tz: NY,
    })
    expect(iso(n)).toBe('2026-01-16T11:55:00.000Z')
  })

  it('spring-forward day: window end is 07:00 EDT, not EST', () => {
    const now = new Date('2026-03-07T20:00:00Z')
    const plan = planNotifications({
      events: [ev('a', '2026-03-08T07:10:00')],
      tasks,
      prefs: prefs({ task_digest: true, task_digest_time: '03:30', ...quiet }),
      now,
      tz: NY,
    })
    const digest = plan.find((n) => n.data.day === '2026-03-08')!
    // 03:30 EDT is inside 22:00-07:00 -> pushed to 07:00 EDT = 11:00Z.
    expect(iso(digest)).toBe('2026-03-08T11:00:00.000Z')
    const event = plan.find((n) => n.data.eventId === 'a')!
    expect(iso(event)).toBe('2026-03-08T11:00:00.000Z')
  })

  it('a digest time inside the skipped spring-forward hour still lands after quiet hours', () => {
    const plan = planNotifications({
      events: [],
      tasks,
      prefs: prefs({ task_digest: true, task_digest_time: '02:30', ...quiet }),
      now: new Date('2026-03-07T20:00:00Z'),
      tz: NY,
    })
    expect(iso(plan.find((n) => n.data.day === '2026-03-08')!)).toBe('2026-03-08T11:00:00.000Z')
  })

  it('fall-back day: window end is 07:00 EST (12:00Z)', () => {
    const fire = new Date('2026-11-01T08:30:00Z') // 03:30 EST, after the repeated hour
    expect(afterQuietHours(fire, { start: 1320, end: 420 }, NY).toISOString()).toBe('2026-11-01T12:00:00.000Z')
  })

  it('fall-back repeated hour: never moves a notification backwards', () => {
    const win = { start: 1320, end: 90 } // 22:00-01:30
    const first = new Date('2026-11-01T05:10:00Z') // 01:10 EDT
    const second = new Date('2026-11-01T06:10:00Z') // 01:10 EST
    expect(afterQuietHours(first, win, NY).toISOString()).toBe('2026-11-01T05:30:00.000Z')
    expect(afterQuietHours(second, win, NY).toISOString()).toBe('2026-11-01T06:30:00.000Z')
  })
})

describe('digest content', () => {
  const create = '2026-01-07T15:00:00.000Z' // Wed Jan 7 10:00 EST; 31st-created used below
  const t = (id: string, over: Partial<PlannerTask> = {}): PlannerTask => ({
    id,
    title: id,
    recurrence: 'daily',
    created_at: create,
    ...over,
  })

  it('skips completed one-off tasks, keeps open ones and recurring ones', () => {
    const list = [
      t('open-oneoff', { recurrence: null }),
      t('done-oneoff', { recurrence: null, done_ever: true }),
      t('daily', { recurrence: 'daily', done_ever: true }),
    ]
    expect(tasksDueOn(list, '2026-01-16', false, NY).map((x) => x.id)).toEqual(['open-oneoff', 'daily'])
  })

  it('leaves out tasks done today in today\'s digest only', () => {
    const list = [t('a', { done_today: true }), t('b')]
    expect(tasksDueOn(list, '2026-01-15', true, NY).map((x) => x.id)).toEqual(['b'])
    expect(tasksDueOn(list, '2026-01-16', false, NY).map((x) => x.id)).toEqual(['a', 'b'])
  })

  it('weekly tasks come up on the created weekday in the household zone', () => {
    // Created Wed 10:00 EST; Wednesdays are Jan 14 and Jan 21.
    const w = [t('w', { recurrence: 'weekly' })]
    expect(tasksDueOn(w, '2026-01-14', false, NY)).toHaveLength(1)
    expect(tasksDueOn(w, '2026-01-15', false, NY)).toHaveLength(0)
    // Created 23:30 EST Wed = Thursday 04:30Z: still Wednesday in New York, Thursday in UTC.
    const late = [t('w', { recurrence: 'weekly', created_at: '2026-01-08T04:30:00.000Z' })]
    expect(tasksDueOn(late, '2026-01-14', false, NY)).toHaveLength(1)
  })

  it('monthly tasks use the day of the month, clamped to short months', () => {
    const m = [t('m', { recurrence: 'monthly', created_at: '2026-01-31T15:00:00.000Z' })]
    expect(tasksDueOn(m, '2026-02-28', false, NY)).toHaveLength(1)
    expect(tasksDueOn(m, '2026-02-27', false, NY)).toHaveLength(0)
    expect(tasksDueOn(m, '2026-03-31', false, NY)).toHaveLength(1)
  })

  it('plans a digest only on days with something due, with those tasks in the body', () => {
    const plan = planNotifications({
      events: [],
      // Weekly on Wednesdays: only Jan 21 falls inside Jan 15 10:00 .. Jan 22 10:00 EST (Jan 22 digest is Thu).
      tasks: [t('Water plants', { recurrence: 'weekly' })],
      prefs: prefs({ task_digest: true }),
      now: NOW,
      tz: NY,
    })
    expect(plan.map((n) => n.data.day)).toEqual(['2026-01-21'])
    expect(plan[0].body).toBe('1 task: Water plants')
  })

  it('no digest when every task is done', () => {
    const plan = planNotifications({
      events: [],
      tasks: [t('x', { recurrence: null, done_ever: true })],
      prefs: prefs({ task_digest: true }),
      now: NOW,
      tz: NY,
    })
    expect(plan).toEqual([])
  })
})

describe('tasksDueOn with a schedule (schema v8)', () => {
  const sched = (over: Partial<NonNullable<PlannerTask['schedule']>>): PlannerTask => ({
    id: 'x',
    title: 'x',
    recurrence: over.recurrence ?? null,
    created_at: '2026-01-01T12:00:00.000Z',
    schedule: {
      recurrence: null,
      created_at: '2026-01-01T12:00:00.000Z',
      time_block: null,
      due_date: null,
      due_time: null,
      end_date: null,
      repeat_mode: 'schedule',
      repeat_every_days: null,
      lastDoneAt: null,
      ...over,
    },
  })

  it('a shared one-off chore stays in the digest until every member did it (review B2)', () => {
    const shared = (by: Record<string, string>) =>
      sched({ due_date: '2026-01-10', assigned_member_id: 'ann', memberIds: ['ann', 'bo'], lastDoneBy: by, lastDoneAt: Object.values(by)[0] ?? null })
    expect(tasksDueOn([shared({ ann: '2026-01-11T15:00:00.000Z' })], '2026-01-13', false, NY)).toHaveLength(1)
    expect(tasksDueOn([shared({ ann: '2026-01-11T15:00:00.000Z', bo: '2026-01-12T15:00:00.000Z' })], '2026-01-13', false, NY)).toEqual([])
  })

  it('repeat after completion: due from N days after the last done row, every day until done', () => {
    const t = sched({ repeat_mode: 'completion', repeat_every_days: 3, due_date: '2026-01-01', lastDoneAt: '2026-01-15T15:00:00.000Z' })
    expect(tasksDueOn([t], '2026-01-17', false, NY)).toEqual([])
    expect(tasksDueOn([t], '2026-01-18', false, NY)).toHaveLength(1)
    expect(tasksDueOn([t], '2026-01-25', false, NY)).toHaveLength(1)
  })

  it('a routine on weekdays is listed on weekdays only', () => {
    const t = sched({ recurrence: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', due_date: '2026-01-05', time_block: 'morning' })
    // 2026-01-17 is a Saturday.
    expect(tasksDueOn([t], '2026-01-16', false, NY)).toHaveLength(1)
    expect(tasksDueOn([t], '2026-01-17', false, NY)).toEqual([])
  })

  it('a legacy task keeps its old rule, but an end date ends it', () => {
    const t = { ...sched({ recurrence: 'weekly', end_date: '2026-01-20' }), recurrence: 'weekly' }
    // created on a Thursday (2026-01-01)
    expect(tasksDueOn([t], '2026-01-15', false, NY)).toHaveLength(1)
    expect(tasksDueOn([t], '2026-01-16', false, NY)).toEqual([])
    expect(tasksDueOn([t], '2026-01-22', false, NY)).toEqual([])
  })
})

