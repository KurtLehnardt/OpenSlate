import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../bus'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import { DEFAULT_NOTIFICATION_PREFS, createNotificationPrefsRepo } from './notification-prefs'

// The real migrations module pulls in react-native-get-random-values via the uuid helper.
vi.mock('react-native-get-random-values', () => ({}))

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

const count = async () => (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notification_prefs'))!.n

describe('notificationPrefs repo', () => {
  it('returns the defaults without writing a row', async () => {
    const repo = createNotificationPrefsRepo(db)
    const prefs = await repo.get()
    expect(prefs).toMatchObject({
      id: 'device',
      event_reminders: true,
      event_reminder_minutes: 15,
      task_digest: true,
      task_digest_time: '08:00',
      quiet_hours_start: null,
      quiet_hours_end: null,
    })
    expect(await count()).toBe(0)
  })

  it('defaults match the table defaults', async () => {
    await db.run(`INSERT INTO notification_prefs (id) VALUES ('device')`)
    const row = await createNotificationPrefsRepo(db).get()
    const { created_at, updated_at, ...rest } = row
    const { created_at: _c, updated_at: _u, ...defaults } = DEFAULT_NOTIFICATION_PREFS
    expect(created_at).toBeTruthy()
    expect(updated_at).toBeTruthy()
    expect(rest).toEqual(defaults)
  })

  it('first update inserts, later updates keep the one row and merge fields', async () => {
    const repo = createNotificationPrefsRepo(db)
    const a = await repo.update({ event_reminder_minutes: 30 })
    expect(a).toMatchObject({ id: 'device', event_reminder_minutes: 30, event_reminders: true })
    const b = await repo.update({ quiet_hours_start: '22:00', quiet_hours_end: '07:00', task_digest: false })
    expect(b).toMatchObject({
      event_reminder_minutes: 30, // kept from the first update
      quiet_hours_start: '22:00',
      quiet_hours_end: '07:00',
      task_digest: false,
    })
    expect(b.created_at).toBe(a.created_at)
    expect(await count()).toBe(1)
    expect(await repo.get()).toEqual(b)
  })

  it('clears quiet hours with null and accepts an empty patch', async () => {
    const repo = createNotificationPrefsRepo(db)
    await repo.update({ quiet_hours_start: '22:00', quiet_hours_end: '07:00' })
    const cleared = await repo.update({ quiet_hours_start: null, quiet_hours_end: null })
    expect(cleared.quiet_hours_start).toBeNull()
    const same = await repo.update({})
    expect(same).toEqual(cleared)
    expect(await count()).toBe(1)
  })

  it('ignores id and timestamps in the patch', async () => {
    const repo = createNotificationPrefsRepo(db)
    const out = await repo.update({ id: 'other', created_at: '2000-01-01T00:00:00.000Z' } as never)
    expect(out.id).toBe('device')
    expect(out.created_at).not.toBe('2000-01-01T00:00:00.000Z')
  })

  it('rejects malformed values before running SQL', async () => {
    const repo = createNotificationPrefsRepo(db)
    await expect(repo.update({ event_reminder_minutes: -1 })).rejects.toThrow(/event_reminder_minutes/)
    await expect(repo.update({ event_reminder_minutes: 1.5 })).rejects.toThrow(/event_reminder_minutes/)
    await expect(repo.update({ task_digest_time: '8am' })).rejects.toThrow(/task_digest_time/)
    await expect(repo.update({ quiet_hours_start: '25:00' })).rejects.toThrow(/quiet_hours_start/)
    await expect(repo.update({ task_digest_time: null as never })).rejects.toThrow(/task_digest_time/)
    expect(await count()).toBe(0)
  })

  it('emits notification_prefs after a write', async () => {
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    await createNotificationPrefsRepo(db).update({ task_digest: false })
    await new Promise((r) => setTimeout(r, 5))
    off()
    expect(seen).toContain('notification_prefs')
  })
})
