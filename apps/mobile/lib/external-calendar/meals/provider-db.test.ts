/**
 * The repeating meals provider (P7, issue #311) over a real migrated database: it writes nothing (no row, no
 * change_log entry, no write statement at all), and a skip, an edit or a settings change made through the
 * repositories reaches an observed calendar query at once through the local invalidation (meal_series and
 * households -> 'external-events'), without waiting for the five-minute poll.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { runMigrations } from '../../db/migrations'
import { openNodeDriver } from '../../db/testing/node-driver'
import type { Driver } from '../../db/driver'
import type { Repos } from '../../db/repos/types'
import { parseWallClock } from '../../wallclock'
import type { ExternalEvent } from '../types'

vi.mock('react-native-get-random-values', () => ({}))
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
// providers.ts pulls in the hook's React Native, context and database imports; only providerEventsQuery is used.
vi.mock('expo-calendar', () => ({}))
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock('expo-router', () => ({ useFocusEffect: () => {} }))
vi.mock('../../../contexts/HouseholdContext', () => ({ useHousehold: () => ({}) }))
vi.mock('../../db/client', () => ({ getDb: async () => ({}), getRepos: async () => ({}) }))
vi.mock('../../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))

const { createRepos } = await import('../../db/repos/index')
const { subscribe } = await import('../../db/bus')
const { planInvalidation } = await import('../../../hooks/useLocalInvalidation')
const { providerEventsQuery } = await import('../providers')
const { createMealSeriesProvider } = await import('./provider')

const TZ = 'America/New_York'
const MON = '2027-01-04'
const WED = '2027-01-06'
const RANGE = { start: parseWallClock(`${MON}T00:00:00`, TZ), end: parseWallClock('2027-01-11T00:00:00', TZ) }

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

/** A driver that records every statement that could write, and passes everything through. */
function recording(d: Driver, writes: string[]): Driver {
  const wrap = (inner: Driver): Driver => ({
    run: (sql, params) => (writes.push(sql), inner.run(sql, params)),
    exec: (sql) => (writes.push(sql), inner.exec(sql)),
    batch: (sql, rows) => (writes.push(sql), inner.batch(sql, rows)),
    all: (sql, params) => inner.all(sql, params),
    get: (sql, params) => inner.get(sql, params),
    tx: (fn) => (writes.push('tx'), inner.tx((t) => fn(wrap(t)))),
  }) as Driver
  return wrap(d)
}

function providerOver(d: Driver) {
  const r = createRepos(d)
  return createMealSeriesProvider({
    getHousehold: async () => {
      const h = await r.households.get()
      return h ? { id: h.id, timezone: h.timezone, settings: h.settings } : null
    },
    listSeries: (id, from, to) => r.mealSeries.listRange(id, from, to),
  })
}

async function snapshot(): Promise<string> {
  const tables = ['households', 'meals', 'meal_series', 'events', 'event_members', 'change_log']
  const out: Record<string, unknown> = {}
  for (const t of tables) out[t] = await db.all(`SELECT * FROM ${t} ORDER BY rowid`)
  return JSON.stringify(out)
}

const days = (events: readonly ExternalEvent[]) => events.map((e) => e.eventId.slice(-10))

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name, timezone, settings) VALUES ('h1', 'Home', '${TZ}', '{}');
    INSERT INTO members (id, household_id, name, role, color, sort_order) VALUES ('ann', 'h1', 'Ann', 'admin', '#f00', 0);
  `)
  repos = createRepos(db)
})
afterEach(() => db.close())

const tacosDaily = () =>
  repos.mealSeries.create({
    household_id: 'h1',
    meal_type: 'dinner',
    dishes: [{ title: 'Tacos' }, { title: 'Rice' }],
    member_ids: ['ann'],
    recurrence: 'RRULE:FREQ=DAILY',
    start_date: MON,
  })

describe('the meal provider over a real database', () => {
  it('lists the week and writes nothing to SQLite', async () => {
    const s = await tacosDaily()
    const before = await snapshot()
    const writes: string[] = []
    const provider = providerOver(recording(db, writes))
    const events = await provider.list(RANGE)
    expect(await provider.isActive()).toBe(true)
    expect(events).toHaveLength(7)
    expect(events[0]).toMatchObject({ title: 'Tacos, Rice', memberIds: ['ann'], swatch: 'raspberry', eventId: `${s.id}:${MON}` })
    expect(writes).toEqual([])
    expect(await snapshot()).toBe(before)
  })

  it('does not list a day changed with "This day only", which has its own meals row and linked event instead', async () => {
    const s = await tacosDaily()
    await repos.mealSeries.editDay(s.id, WED, [{ title: 'Soup' }])
    const events = await providerOver(db).list(RANGE)
    expect(days(events)).not.toContain(WED)
    const [meal] = await repos.meals.listRange('h1', WED, WED)
    expect(await db.get('SELECT id FROM events WHERE meal_id = ?', [meal.id])).toBeTruthy()
  })
})

describe('freshness: a change shows on the calendar at once, without the poll', () => {
  /** An observed calendar query for the provider, and the invalidation the bus would trigger for each change. */
  async function observed() {
    const client = new QueryClient()
    const provider = providerOver(db)
    const observer = new QueryObserver(client, { ...providerEventsQuery(provider, RANGE), staleTime: Infinity })
    const results: ExternalEvent[][] = []
    const unsubscribe = observer.subscribe((r) => {
      if (r.data) results.push(r.data)
    })
    await vi.waitFor(() => expect(results.length).toBeGreaterThan(0))
    const tables = new Set<string>()
    const stop = subscribe((t) => tables.add(t))
    /** What the useLocalInvalidation hook does after a flush: invalidate each planned key. */
    const invalidate = async () => {
      await new Promise((r) => setTimeout(r, 0))
      for (const key of planInvalidation(tables).keys) await client.invalidateQueries({ queryKey: [key] })
      tables.clear()
    }
    const latest = () => results[results.length - 1]
    return { latest, invalidate, close: () => (unsubscribe(), stop(), client.clear()) }
  }

  it('a skip removes the day, an edit retitles the rest, a settings change hides them all', async () => {
    const s = await tacosDaily()
    const q = await observed()
    try {
      expect(days(q.latest())).toContain(WED)

      await repos.mealSeries.skipDay(s.id, WED)
      await q.invalidate()
      await vi.waitFor(() => expect(days(q.latest())).not.toContain(WED))

      await repos.mealSeries.update(s.id, { dishes: [{ title: 'Soup' }] })
      await q.invalidate()
      await vi.waitFor(() => expect(q.latest()[0].title).toBe('Soup'))

      await repos.households.patchSettings({ meal_plan: { add_to_calendar: false } })
      await q.invalidate()
      await vi.waitFor(() => expect(q.latest()).toEqual([]))
    } finally {
      q.close()
    }
  })
})
