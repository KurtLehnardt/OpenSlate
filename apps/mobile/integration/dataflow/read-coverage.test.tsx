/**
 * D2, read coverage: every table a query reads refreshes that query when it changes (LOCAL_TABLE_QUERY_KEYS in
 * hooks/useLocalInvalidation.ts). A query that starts to join another table fails here until the map says so.
 *
 * Nothing is listed by hand. The app runs on the fixture's household and visits its screens; each query in its
 * cache is read again on its own while the database connection records the SQL, and SQLite says which tables that
 * SQL opens (harness/sql-recorder.ts). The queries that must have run come from the source (query-keys.ts).
 */
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { act } from 'react'
import { beforeAll, describe, expect, it } from 'vitest'
import { matchQuery, type Query } from '@tanstack/react-query'
import { HOUSEHOLD_CONTEXT_TABLES, invalidationFilter, planInvalidation } from '../../hooks/useLocalInvalidation'
import { renderApp, type App } from '../harness/app'
import { readTables, type Statement } from '../harness/sql-recorder'
import { DEVICE_REF, ICS_EVENT_KEY, ID, seedEverything, withDeviceCalendar } from './fixture'
import { matches, scanApp, type KeyPattern } from './query-keys'

/** Keys the source scan cannot read, by where they are written. */
const COMPUTED_KEYS: Readonly<Record<string, KeyPattern[]>> = {
  // One query per external calendar provider and range (providerEventsKey).
  'lib/external-calendar/providers.ts: providerEventsKey(range, provider.kind)': [
    ['external-events', null, null, 'device'],
    ['external-events', null, null, 'ics'],
    ['external-events', null, null, 'meal_series'],
  ],
  // The sheet that adds a recipe's or a week's missing ingredients to a list.
  'components/lists/AddToListSheet.tsx: [...queryKey, household?.id, listId]': [
    ['recipe-groceries', null, null, null],
    ['week-groceries', null, null, null, null, null],
  ],
}

/** Definitions that are never read: the disabled stand-in for "no range". */
const NEVER_READ = ["lib/external-calendar/providers.ts: ['external-events', 'none', provider.kind]"]

/** Queries that ask the device, not the database. */
const NO_SQL: KeyPattern[] = [
  ['device-calendars', 'access'],
  ['device-calendars', 'list', null],
]

/** Reads the map leaves out on purpose. Each must still be read: an entry that no longer applies fails. */
const NOT_REFRESHED: { key: KeyPattern; tables: string[]; why: string }[] = [
  {
    key: ['external-events', null, null, 'ics'],
    tables: ['households'],
    why: 'Only the time zone matters, and the range in the key moves with it. Another household setting must not expand every subscribed calendar again (PR #332).',
  },
  {
    key: ['external-events', 'selection'],
    tables: ['households'],
    why: 'Only the id of the household, to find its subscriptions, and that does not change.',
  },
  {
    key: ['event', DEVICE_REF],
    tables: ['kv'],
    why: 'Which members a device calendar is for. Only this device writes it, on a settings screen that never opens over the event, and the event is read again each time it opens. Any other setting would read EventKit again.',
  },
  {
    key: ['recipe-groceries', null, null, null],
    tables: ['households', 'list_items', 'lists', 'pantry_items', 'recipes'],
    why: 'A preview the person is ticking, read when the sheet opens and dropped when it closes. Adding it checks every row again (addWeekToList).',
  },
  {
    key: ['week-groceries', null, null, null, null, null],
    tables: ['households', 'list_items', 'lists', 'meal_series', 'meals', 'pantry_items', 'recipes'],
    why: 'As above.',
  },
]

interface Read {
  key: readonly unknown[]
  query: Query
  tables: string[]
}

const reads = new Map<string, Read>()
let contextTables: string[] = []

/** The tables these statements read. Transaction control reads none. */
function tablesOf(db: DatabaseSync, statements: readonly Statement[]): string[] {
  const out = new Set<string>()
  for (const { sql } of statements) if (!/^\s*(BEGIN|COMMIT|SAVEPOINT|RELEASE)\b/i.test(sql)) for (const t of readTables(db, sql)) out.add(t)
  return [...out].sort()
}

/** The tap on the app's own connection. */
const sqlOf = (app: App) => {
  if (!app.natives.sql) throw new Error('the app has not opened its database')
  return app.natives.sql
}

/** Read every enabled query of the screens visited so far once more, alone, and note its tables. */
async function readQueries(app: App, db: DatabaseSync): Promise<void> {
  for (const query of app.natives.queryClients[0].getQueryCache().getAll()) {
    if (reads.has(query.queryHash) || query.isDisabled()) continue
    sqlOf(app).start()
    await act(async () => void (await query.fetch()))
    reads.set(query.queryHash, { key: query.queryKey, query, tables: tablesOf(db, sqlOf(app).stop()) })
    await app.waitForIdle()
  }
}

beforeAll(async () => {
  const app = await renderApp({
    seed: seedEverything,
    natives: (w) => {
      withDeviceCalendar(w)
      // The subscription's settings screen checks the feed again: it has not changed.
      w.fetchRoutes.push(({ url }) => (url === 'https://example.test/school.ics' ? new Response(null, { status: 304 }) : undefined))
    },
  })
  const db = new DatabaseSync(app.natives.dbPath)
  const visit = async (path: string, ...presses: (string | RegExp)[]) => {
    await app.navigate(path)
    for (const label of presses) await app.press(label)
    await readQueries(app, db)
  }
  try {
    await visit('/calendar')
    await visit('/tasks')
    await visit(`/task/${ID.task}`)
    await visit('/lists')
    await visit('/meals', 'Add to list')
    await app.press('Cancel')
    await visit('/meals', /^Dinner, Wednesday 2 December/)
    await app.press('Done')
    // The meal history is read while Plan my week is open.
    await visit('/meals', 'Plan week')
    await app.press('Cancel')
    await visit('/meals', /^Breakfast, Wednesday 2 December/)
    await visit('/rewards')
    await visit('/pantry')
    await visit('/photos')
    await visit(`/photos/${ID.album}`)
    await visit(`/event/${ID.event}`)
    // The same query reads one of the device's own events another way (EventKit and its settings).
    await visit(`/event/${encodeURIComponent(DEVICE_REF)}`)
    await visit(`/event/external?key=${encodeURIComponent(ICS_EVENT_KEY)}`)
    await visit('/event/import')
    await visit(`/recipe/new?edit=${ID.recipe}`)
    await visit(`/recipe/${ID.recipe}`, 'Add missing to list')
    await visit('/settings/calendars')
    await visit('/settings/appearance')
    await visit('/settings/recipe-ideas')
    await visit('/settings/siri')
    await visit('/settings/today')
    await app.press('Show Today')
    await visit('/today')

    // What HouseholdContext's refresh() reads.
    const { loadHouseholdSnapshot } = await import('../../lib/household/current-member')
    const { getDb } = await import('../../lib/db/client')
    const [repos, driver] = [await app.repos(), await getDb()]
    sqlOf(app).start()
    await loadHouseholdSnapshot(repos, driver)
    contextTables = tablesOf(db, sqlOf(app).stop())
  } finally {
    db.close()
    await app.unmount()
  }
}, 120_000)

/** Whether a change of `table`, as the bus announces it, refreshes the query. A subscribed calendar's saved copy is announced as its subscription. */
function refreshes(table: string, query: Query): boolean {
  const announced = table === 'ics_feed_cache' ? 'ics_subscriptions' : table
  return planInvalidation([announced]).keys.some((key) => matchQuery(invalidationFilter(key), query))
}

const literals = (p: KeyPattern) => p.filter((x) => x !== null).length

describe('D2: a query is refreshed by every table it reads', () => {
  it('every query the app defines was read', () => {
    const scan = scanApp(resolve(import.meta.dirname, '../..'))
    expect(scan.unreadable, 'calls whose query the scan cannot find: write its queryKey in the call, or in a function it calls').toEqual([])
    const defined = scan.definitions.filter((d) => !NEVER_READ.includes(d.where))
    expect(defined.length).toBeGreaterThan(30)
    expect(defined.filter((d) => !d.pattern && !COMPUTED_KEYS[d.where]).map((d) => d.where), 'keys to add to COMPUTED_KEYS').toEqual([])
    const patterns = defined.flatMap((d) => (d.pattern ? [d.pattern] : COMPUTED_KEYS[d.where]).map((pattern) => ({ where: d.where, pattern })))
    // A key can fit several patterns (['meals', *, *, *] and ['meals', *, 'lineages', *]): it counts for the closest one.
    const read = new Set<string>()
    for (const { key } of reads.values()) {
      const fits = patterns.filter((p) => matches(p.pattern, key))
      const closest = Math.max(...fits.map((p) => literals(p.pattern)))
      for (const p of fits) if (literals(p.pattern) === closest) read.add(JSON.stringify(p.pattern))
    }
    expect(patterns.filter((p) => !read.has(JSON.stringify(p.pattern))).map((p) => `${p.where} ${JSON.stringify(p.pattern)}`), 'queries no visited screen reads').toEqual([])
  })

  it('every query reads the database, except those that ask the device', () => {
    const none = [...reads.values()].filter((r) => r.tables.length === 0).map((r) => r.key)
    expect(none.filter((key) => !NO_SQL.some((p) => matches(p, key)))).toEqual([])
  })

  it('LOCAL_TABLE_QUERY_KEYS refreshes every query for every table it reads', () => {
    const stale = [...reads.values()].flatMap(({ key, query, tables }) => {
      const allowed = NOT_REFRESHED.find((n) => matches(n.key, key))?.tables ?? []
      return tables.filter((t) => !refreshes(t, query) && !allowed.includes(t)).map((t) => `${JSON.stringify(key)} reads ${t}, and a change of ${t} does not refresh it`)
    })
    expect(stale).toEqual([])
  })

  it('every exception is still one', () => {
    const missed = (n: (typeof NOT_REFRESHED)[number]) =>
      new Set([...reads.values()].filter((r) => matches(n.key, r.key)).flatMap((r) => r.tables.filter((t) => !refreshes(t, r.query))))
    expect(NOT_REFRESHED.flatMap((n) => n.tables.filter((t) => !missed(n).has(t)).map((t) => `${JSON.stringify(n.key)} ${t}`))).toEqual([])
  })

  it('an event of the device was read, not only one of OpenSlate', () => {
    // Both have the key ['event', id]: neither visit stands for the other.
    expect([...reads.values()].filter((r) => r.key[0] === 'event').map((r) => r.key[1])).toEqual([ID.event, DEVICE_REF])
  })

  it('HouseholdContext reloads for every table it reads', () => {
    expect(contextTables).not.toEqual([])
    expect(contextTables.filter((t) => !HOUSEHOLD_CONTEXT_TABLES.includes(t))).toEqual([])
  })
})
