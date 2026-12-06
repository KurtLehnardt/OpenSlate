import { describe, expect, it, vi } from 'vitest'
import type { EventRecord, NotificationPrefsRecord } from '../db/rows'
import { createRescheduler, type RescheduleInputs } from './reschedule'
import type { PlannedNotification } from './planner'

const prefs = (over: Partial<NotificationPrefsRecord> = {}): NotificationPrefsRecord => ({
  id: 'device',
  event_reminders: true,
  event_reminder_minutes: 15,
  task_digest: true,
  task_digest_time: '08:00',
  quiet_hours_start: null,
  quiet_hours_end: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  ...over,
})
const inputs = (p: NotificationPrefsRecord): RescheduleInputs => ({
  prefs: p,
  household: { timezone: 'America/New_York', sleep_start: null, sleep_end: null },
  eventRows: [] as EventRecord[],
  tasks: [{ id: 't', title: 'Dishes', recurrence: 'daily', created_at: '2026-01-01T00:00:00.000Z', completions: [] }],
})
const NOW = new Date('2026-01-15T15:00:00Z')

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('createRescheduler', () => {
  it('plans and schedules', async () => {
    const schedulePlan = vi.fn(async (_p: readonly PlannedNotification[]) => ({ permission: 'granted' as const, scheduled: 0, failed: 0 }))
    const r = createRescheduler({ load: async () => inputs(prefs()), scheduler: { cancelAll: vi.fn(), schedulePlan } })
    const res = await r.run(NOW)
    expect(res.status).toBe('scheduled')
    expect(schedulePlan).toHaveBeenCalledTimes(1)
    expect(schedulePlan.mock.calls[0][0].length).toBeGreaterThan(0)
  })

  it('cancels everything when both categories are off', async () => {
    const cancelAll = vi.fn(async () => undefined)
    const schedulePlan = vi.fn()
    const r = createRescheduler({
      load: async () => inputs(prefs({ event_reminders: false, task_digest: false })),
      scheduler: { cancelAll, schedulePlan },
    })
    expect((await r.run(NOW)).status).toBe('cancelled')
    expect(cancelAll).toHaveBeenCalledTimes(1)
    expect(schedulePlan).not.toHaveBeenCalled()
  })

  it('cancels everything when there is no household (before onboarding, after erase-all)', async () => {
    const cancelAll = vi.fn(async () => undefined)
    const schedulePlan = vi.fn()
    const r = createRescheduler({ load: async () => null, scheduler: { cancelAll, schedulePlan } })
    expect((await r.run(NOW)).status).toBe('no-household')
    expect(cancelAll).toHaveBeenCalledTimes(1)
    expect(schedulePlan).not.toHaveBeenCalled()
  })

  it('cancelAll() cancels at once and a run already in flight cannot schedule afterwards', async () => {
    const calls: string[] = []
    const slow = deferred<RescheduleInputs>()
    const r = createRescheduler({
      load: () => slow.promise,
      scheduler: {
        cancelAll: async () => void calls.push('cancel'),
        schedulePlan: async () => (calls.push('schedule'), { permission: 'granted' as const, scheduled: 0, failed: 0 }),
      },
    })
    const inFlight = r.run(NOW) // reads started before the erase
    await r.cancelAll() // erase-all
    slow.resolve(inputs(prefs()))
    expect((await inFlight).status).toBe('stale')
    expect(calls).toEqual(['cancel'])
  })

  it('a stale run cannot re-add notifications after a newer run cancelled them', async () => {
    const calls: string[] = []
    const slow = deferred<RescheduleInputs>()
    let n = 0
    const r = createRescheduler({
      // First load (reminders still on) is slow; the second (both off) is instant.
      load: () => (++n === 1 ? slow.promise : Promise.resolve(inputs(prefs({ event_reminders: false, task_digest: false })))),
      scheduler: {
        cancelAll: async () => void calls.push('cancel'),
        schedulePlan: async () => (calls.push('schedule'), { permission: 'granted' as const, scheduled: 0, failed: 0 }),
      },
    })
    const first = r.run(NOW)
    const second = await r.run(NOW)
    expect(second.status).toBe('cancelled')
    slow.resolve(inputs(prefs())) // the old read finishes last
    expect((await first).status).toBe('stale')
    expect(calls).toEqual(['cancel'])
  })

  it('of two overlapping runs only the newest schedules', async () => {
    const a = deferred<RescheduleInputs>()
    const b = deferred<RescheduleInputs>()
    const loads = [a, b]
    const schedulePlan = vi.fn(async () => ({ permission: 'granted' as const, scheduled: 0, failed: 0 }))
    const r = createRescheduler({ load: () => loads.shift()!.promise, scheduler: { cancelAll: vi.fn(), schedulePlan } })
    const p1 = r.run(NOW)
    const p2 = r.run(NOW)
    b.resolve(inputs(prefs()))
    a.resolve(inputs(prefs()))
    expect([(await p1).status, (await p2).status]).toEqual(['stale', 'scheduled'])
    expect(schedulePlan).toHaveBeenCalledTimes(1)
  })
})
