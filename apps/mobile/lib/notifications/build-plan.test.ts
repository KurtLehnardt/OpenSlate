import { describe, expect, it } from 'vitest'
import type { EventRecord, NotificationPrefsRecord } from '../db/rows'
import { buildNotificationPlan, eventWindow } from './build-plan'

const NY = 'America/New_York'
const household = { timezone: NY, sleep_start: null, sleep_end: null }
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
    reminder_minutes: null,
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

  it('applies the household sleep window and the task digest from task rows', () => {
    const plan = buildNotificationPlan({
      eventRows: [],
      tasks: [{ id: 't', title: 'Dishes' }],
      prefs: { ...prefs, task_digest: true, task_digest_time: '06:30' },
      household: { ...household, sleep_start: '22:00', sleep_end: '07:00' },
      now: NOW,
    })
    // 06:30 is inside the sleep window: held until 07:00 local (EST on 03-08 morning is EDT after 02:00).
    expect(iso(plan[0].fireAt)).toBe('2026-03-08T11:00:00.000Z')
    expect(plan[0].body).toBe('1 task: Dishes')
  })

  it('drops event rows when reminders are off and tasks when the digest is off', () => {
    const plan = buildNotificationPlan({
      eventRows: [row({ start_time: '2026-03-08T09:00:00' })],
      tasks: [{ id: 't', title: 'x' }],
      prefs: { ...prefs, event_reminders: false, task_digest: false },
      household,
      now: NOW,
    })
    expect(plan).toEqual([])
  })
})
