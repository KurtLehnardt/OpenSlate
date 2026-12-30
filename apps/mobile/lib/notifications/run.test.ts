/** The reminders after a command of Siri, when no screen is there: read, planned and handed over without React. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDriver, type Driver } from '../db/driver'
import { runMigrations } from '../db/migrations'
import { createRepos } from '../db/repos'
import { openNodeConnection } from '../db/testing/node-driver'

const native = vi.hoisted(() => ({ db: null as unknown, plans: [] as { title: string; fireAt?: Date }[][], cancelled: 0 }))
vi.mock('../db/client', () => ({ getDb: async () => native.db, getRepos: async () => createRepos(native.db as Driver) }))
vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('./scheduler', () => ({
  notificationScheduler: {
    schedulePlan: async (plan: { title: string }[]) => {
      native.plans.push(plan)
      return true
    },
    cancelAll: async () => void native.cancelled++,
  },
}))

const { cancelScheduledNotifications, rescheduleNotifications } = await import('./run')

/** Tuesday, 29 December 2026, 10:00 in New York. */
const NOW = new Date('2026-12-29T15:00:00Z')
let conn: ReturnType<typeof openNodeConnection>
let db: Driver
beforeEach(async () => {
  vi.stubGlobal('__DEV__', true)
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  Object.assign(native, { plans: [], cancelled: 0 })
  conn = openNodeConnection()
  db = createDriver(conn, { watchdogMs: false })
  native.db = db
  await runMigrations(db)
})
afterEach(() => {
  conn.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('an event that was added gets its reminder', async () => {
  await db.exec("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
  const repos = createRepos(db)
  await repos.notificationPrefs.update({ event_reminders: true, event_reminder_minutes: 10, task_digest: false })
  await repos.events.create({ household_id: 'h1', title: 'Dentist', start_time: '2026-12-30T15:00:00', end_time: '2026-12-30T16:00:00', memberIds: [], reminder_minutes: 10 })
  await rescheduleNotifications(NOW)
  expect(native.plans).toHaveLength(1)
  expect(JSON.stringify(native.plans[0])).toContain('Dentist')
})

it('before the setup there is nothing to remind of', async () => {
  await rescheduleNotifications(NOW)
  expect(native.plans.flat()).toEqual([])
})

it('an erase cancels them', async () => {
  await cancelScheduledNotifications()
  expect(native.cancelled).toBe(1)
})
