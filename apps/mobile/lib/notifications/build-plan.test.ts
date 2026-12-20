import { describe, expect, it } from 'vitest'
import type { EventRecord, NotificationPrefsRecord } from '../db/rows'
import { buildNotificationPlan, eventWindow } from './build-plan'

const NY = 'America/New_York'
const household = { timezone: NY }
const prefs: NotificationPrefsRecord = {
  id: 'device',
  event_reminders: true,
  event_reminder_minutes: 15,
  task_digest: false,
  task_digest_time: '08:00',
  quiet_hours_start: null,
  quiet_hours_end: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
}
const row = (over: Partial<EventRecord>): EventRecord =>
  ({
    id: 'e',
    household_id: 'h',
    member_id: null,
    title: 'Standup',
    description: null,
    start_time: '2026-03-02T09:00:00',
    end_time: null,
    all_day: false,
    location: null,
    color_override: null,
    reminder_minutes: 15,
    recurrence_rule: null,
    recurrence_parent_id: null,
    exdates: [],
    original_start: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...over,
  }) as EventRecord
const iso = (d: Date) => d.toISOString()

// Sat 2026-03-07 10:00 EST.
const NOW = new Date('2026-03-07T15:00:00Z')

describe('eventWindow', () => {
  it('is wall-clock in the household zone, 9 days long', () => {
    expect(eventWindow(NOW, NY)).toEqual({ start: '2026-03-07T10:00:00', end: '2026-03-16T11:00:00' }) // DST began 03-08
    expect(eventWindow(NOW, 'Pacific/Auckland').start).toBe('2026-03-08T04:00:00')
  })
})

describe('buildNotificationPlan (same expansion as the calendar)', () => {
  it('expands a weekly series, honours exdates and overrides, keeps 09:00 across DST', () => {
    const master = row({ recurrence_rule: 'RRULE:FREQ=DAILY', exdates: ['2026-03-09T09:00:00'] })
    const override = row({
      id: 'o',
      title: 'Moved',
      start_time: '2026-03-10T11:00:00',
      recurrence_parent_id: 'e',
      original_start: '2026-03-10T09:00:00',
    })
    const plan = buildNotificationPlan({ eventRows: [master, override], tasks: [], prefs, household, now: NOW })
    expect(plan.map((n) => [n.title, iso(n.fireAt)])).toEqual([
      ['Standup', '2026-03-08T12:45:00.000Z'], // 03-08 08:45 EDT (DST began at 02:00)
      // 03-09 exdate'd; 03-10 09:00 slot replaced by the override
      ['Moved', '2026-03-10T14:45:00.000Z'], // 10:45 EDT
      ['Standup', '2026-03-11T12:45:00.000Z'],
      ['Standup', '2026-03-12T12:45:00.000Z'],
      ['Standup', '2026-03-13T12:45:00.000Z'],
      ['Standup', '2026-03-14T12:45:00.000Z'],
    ])
    // Series entries carry occurrence ids so the app can open the right one.
    expect(plan[0].data.eventId).toBe('e~20260308T090000')
    expect(plan[1].data.eventId).toBe('o')
  })

  it('uses the household zone, not the device zone', () => {
    const r = row({ start_time: '2026-03-08T09:00:00' })
    const ny = buildNotificationPlan({ eventRows: [r], tasks: [], prefs, household, now: NOW })
    const la = buildNotificationPlan({
      eventRows: [r],
      tasks: [],
      prefs,
      household: { ...household, timezone: 'America/Los_Angeles' },
      now: NOW,
    })
    expect(iso(ny[0].fireAt)).toBe('2026-03-08T12:45:00.000Z')
    expect(iso(la[0].fireAt)).toBe('2026-03-08T15:45:00.000Z')
  })

  it('plans the task digest from task rows', () => {
    const plan = buildNotificationPlan({
      eventRows: [],
      tasks: [{ id: 't', title: 'Dishes', recurrence: 'daily', created_at: '2026-01-01T00:00:00.000Z', completions: [] }],
      prefs: { ...prefs, task_digest: true, task_digest_time: '06:30' },
      household,
      now: NOW,
    })
    // 06:30 EDT on 03-08 (DST began at 02:00) is 10:30Z.
    expect(iso(plan[0].fireAt)).toBe('2026-03-08T10:30:00.000Z')
    expect(plan[0].body).toBe('1 task: Dishes')
  })

  describe('display sleep mode does not affect notifications (#174)', () => {
    // A 05:30 event on Sunday 03-08, 15 minutes ahead: due at 05:15 EDT = 09:15Z.
    const early = row({ id: 'early', title: 'Early run', start_time: '2026-03-08T05:30:00' })
    const sleeping = { ...household, sleep_start: '22:00', sleep_end: '06:00' }
    const plan = (h: object) =>
      buildNotificationPlan({
        eventRows: [early],
        tasks: [{ id: 't', title: 'Dishes', recurrence: 'daily', created_at: '2026-01-01T00:00:00.000Z', completions: [] }],
        prefs: { ...prefs, task_digest: true, task_digest_time: '03:30' },
        household: h as typeof household,
        now: NOW,
      })

    it('a 05:30 event with a 06:00 wake time keeps its reminder, at the time it is due', () => {
      const reminder = plan(sleeping).find((n) => n.data.eventId === 'early')
      expect(reminder).toBeDefined()
      expect(iso(reminder!.fireAt)).toBe('2026-03-08T09:15:00.000Z')
    })

    it('changing the sleep times does not change the planned notifications', () => {
      const baseline = plan(household)
      for (const h of [sleeping, { ...household, sleep_start: '20:00', sleep_end: '09:00' }, { ...household, sleep_start: '05:00', sleep_end: '05:45' }]) {
        expect(plan(h)).toEqual(baseline)
      }
      // The digest at 03:30 is not held until wake time either.
      expect(iso(baseline.find((n) => n.data.kind === 'digest')!.fireAt)).toBe('2026-03-08T07:30:00.000Z')
    })
  })

  it('drops event rows when reminders are off and tasks when the digest is off', () => {
    const plan = buildNotificationPlan({
      eventRows: [row({ start_time: '2026-03-08T09:00:00' })],
      tasks: [{ id: 't', title: 'x', recurrence: null, created_at: '2026-01-01T00:00:00.000Z', completions: [] }],
      prefs: { ...prefs, event_reminders: false, task_digest: false },
      household,
      now: NOW,
    })
    expect(plan).toEqual([])
  })

  it('feeds completions into the digest: done one-offs and tasks done today drop out', () => {
    const today = '2026-03-07T14:00:00.000Z' // 09:00 EST today, inside the household day
    const old = '2026-03-01T14:00:00.000Z'
    const mk = (id: string, recurrence: string | null, completions: string[]) => ({
      id,
      title: id,
      recurrence,
      created_at: '2026-01-01T00:00:00.000Z',
      completions: completions.map((completed_at) => ({ completed_at })),
    })
    const plan = buildNotificationPlan({
      eventRows: [],
      tasks: [
        mk('open', null, []),
        mk('done-oneoff', null, [old]),
        mk('daily-done-today', 'daily', [today]),
        mk('daily-done-yesterday', 'daily', [old]),
      ],
      prefs: { ...prefs, event_reminders: false, task_digest: true, task_digest_time: '20:00' },
      household,
      now: NOW,
    })
    // Today (03-07) 20:00 EST digest: only 'open' and the daily task not done today.
    expect(plan[0].data.day).toBe('2026-03-07')
    expect(plan[0].body).toBe('2 tasks: open, daily-done-yesterday')
    // Tomorrow the daily task done today is due again.
    expect(plan[1].body).toBe('3 tasks: open, daily-done-today, daily-done-yesterday')
  })

  it('a skip (schema v8) drops a task from today only: a skipped one-off comes back tomorrow', () => {
    const today = '2026-03-07T14:00:00.000Z'
    const plan = buildNotificationPlan({
      eventRows: [],
      tasks: [
        { id: 'skipped-oneoff', title: 'skipped-oneoff', recurrence: null, created_at: '2026-01-01T00:00:00.000Z', completions: [{ completed_at: today, status: 'skipped' }] },
        { id: 'open', title: 'open', recurrence: null, created_at: '2026-01-01T00:00:00.000Z', completions: [] },
      ],
      prefs: { ...prefs, event_reminders: false, task_digest: true, task_digest_time: '20:00' },
      household,
      now: NOW,
    })
    expect(plan[0].body).toBe('1 task: open')
    expect(plan[1].body).toBe('2 tasks: skipped-oneoff, open')
  })

  it('scheduled tasks are listed on their days only (schema v8)', () => {
    const base = { created_at: '2026-01-01T00:00:00.000Z', completions: [] }
    const plan = buildNotificationPlan({
      eventRows: [],
      tasks: [
        // 2026-03-09 is a Monday.
        { ...base, id: 'mondays', title: 'mondays', recurrence: 'weekly', due_date: '2026-03-09' },
        { ...base, id: 'on-the-10th', title: 'on-the-10th', recurrence: null, due_date: '2026-03-10' },
        { ...base, id: 'ended', title: 'ended', recurrence: 'daily', due_date: '2026-01-01', end_date: '2026-03-08' },
      ],
      prefs: { ...prefs, event_reminders: false, task_digest: true, task_digest_time: '20:00' },
      household,
      now: NOW,
    })
    const byDay = Object.fromEntries(plan.map((n) => [n.data.day, n.body]))
    expect(byDay['2026-03-07']).toBe('1 task: ended')
    expect(byDay['2026-03-08']).toBe('1 task: ended')
    expect(byDay['2026-03-09']).toBe('1 task: mondays')
    expect(byDay['2026-03-10']).toBe('1 task: on-the-10th')
    expect(byDay['2026-03-11']).toBe('1 task: on-the-10th') // carried over until done
  })
})
