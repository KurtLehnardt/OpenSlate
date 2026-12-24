/**
 * D1, emit completeness: every repository write announces on the change bus every table whose rows it changed,
 * rows changed by a foreign key (ON DELETE CASCADE, SET NULL) included, and no other table. What changed is read from SQLite itself
 * (harness/sql-recorder.ts), what was announced from the bus. The calls are in writes.ts.
 */
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Driver } from '../../lib/db/driver'
import { KV_KEYS, kvRemove, kvSet } from '../../lib/db/kv'
import { createRepos } from '../../lib/db/repos'
import type { Repos } from '../../lib/db/repos/types'
import { openNodeDriver } from '../../lib/db/testing/node-driver'
import { recordWrites, userTables, type Write } from '../harness/sql-recorder'
import { seedDatabase } from '../harness/seed'
import { announcedUnchanged, changedTables, recordBus, unannounced } from './contract'
import { seedEverything } from './fixture'
import { READS, WRITE_CALLS, WRITES, type WriteCall } from './writes'

interface Outcome {
  writes: Write[]
  changed: string[]
  emitted: string[]
}

let dir: string
let runs = 0

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'openslate-d1-'))
  await seedDatabase(join(dir, 'seed.db'), seedEverything)
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Open a copy of the seeded database. */
function open(): Driver & { close(): void } {
  const path = join(dir, `run-${++runs}.db`)
  copyFileSync(join(dir, 'seed.db'), path)
  return openNodeDriver(path)
}

async function observe(run: (r: Repos, d: Driver) => Promise<unknown>, prepare?: (r: Repos, d: Driver) => Promise<unknown>): Promise<Outcome> {
  const d = open()
  const bus = recordBus()
  try {
    const repos = createRepos(d)
    await prepare?.(repos, d)
    const recorder = await recordWrites(d)
    await bus.take()
    await run(repos, d)
    const writes = await recorder.take()
    return { writes, changed: changedTables(writes), emitted: await bus.take() }
  } finally {
    bus.stop()
    d.close()
  }
}

/** Each call is observed once, whichever tests read it. */
const observed = new Map<WriteCall, Promise<Outcome>>()
function outcome(call: WriteCall): Promise<Outcome> {
  if (!observed.has(call)) observed.set(call, observe(call.run, call.prepare))
  return observed.get(call)!
}

describe('D1: a write announces every table it changed', () => {
  it('the seeded database has a row in every table a screen reads', async () => {
    const d = open()
    const empty: string[] = []
    for (const t of await userTables(d)) if (!(await d.get(`SELECT 1 AS x FROM "${t}"`))) empty.push(t)
    d.close()
    expect(empty).toEqual(['sync_files', 'sync_quarantine', 'sync_records'])
  })

  it('every method of every repository is in the call table', async () => {
    const d = open()
    const repos = createRepos(d) as unknown as Record<string, Record<string, unknown>>
    const methods = Object.keys(repos)
      .filter((k) => k !== 'tx')
      .flatMap((k) => Object.keys(repos[k]).map((m) => `${k}.${m}`))
    d.close()
    expect([...Object.keys(WRITES), ...Object.keys(READS)].sort()).toEqual(methods.sort())
  })

  it.each(WRITE_CALLS)('$name', async ({ call }) => {
    const { changed, emitted } = await outcome(call)
    expect(changed, 'the tables this call changes (writes.ts)').toEqual([...call.changes].sort())
    expect(unannounced(changed, emitted), `changed but not announced; announced: ${emitted.join(', ')}`).toEqual([])
    expect(announcedUnchanged(changed, emitted), 'announced but not changed (alsoAnnounces in writes.ts)').toEqual(Object.keys(call.alsoAnnounces ?? {}).sort())
  })

  it.each(Object.entries(READS))('%s changes and announces nothing', async (_name, read) => {
    const { writes, emitted } = await observe(read)
    expect({ writes, emitted }).toEqual({ writes: [], emitted: [] })
  })

  it('a device setting (kv): a new value and a removal are announced, the same value again is not', async () => {
    const set = (value: string) => (_r: Repos, d: Driver) => kvSet(d, KV_KEYS.currentMemberId, value)
    expect(await observe(set('bo'))).toMatchObject({ changed: ['kv'], emitted: ['kv'] })
    expect(await observe(set('bo'), set('bo'))).toMatchObject({ changed: [], emitted: [] })
    expect(await observe((_r, d) => kvRemove(d, KV_KEYS.currentMemberId))).toMatchObject({ changed: ['kv'], emitted: ['kv'] })
  })

  it('every foreign key that changes another table when a row is deleted is exercised by a call', async () => {
    const d = open()
    const edges = new Set<string>()
    for (const child of await userTables(d)) {
      for (const fk of await d.all<{ table: string }>('SELECT "table" FROM pragma_foreign_key_list(?)', [child])) {
        // Deleting the household announces every table at once (households.remove).
        if (fk.table !== 'households' && fk.table !== child) edges.add(`${fk.table} > ${child}`)
      }
    }
    d.close()
    // What the calls did, not what they list: one call deleted a row of the parent and changed the child.
    // households.remove deletes everything, so it would stand for every edge.
    const exercised = new Set<string>()
    for (const { method, call } of WRITE_CALLS) {
      if (method === 'households.remove') continue
      const { writes, changed } = await outcome(call)
      for (const parent of new Set(writes.filter((w) => w.op === 'D').map((w) => w.table))) for (const child of changed) exercised.add(`${parent} > ${child}`)
    }
    expect(edges.size).toBeGreaterThan(10)
    expect([...edges].filter((e) => !exercised.has(e))).toEqual([])
  })
})
