/**
 * D3, sync apply: when a change made on one device is applied on another, the engine announces there every table
 * whose rows changed, the same tables the repository write announced on the device it was made on.
 *
 * Two simulated devices (lib/sync/testing) share a fake CloudKit. Each call of writes.ts runs on the phone with
 * the real repositories, the phone pushes, and the iPad pulls it through the real engine and apply.ts.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../lib/db/repos'
import { ALL_TABLES } from '../../lib/db/bus'
import { SYNC_TABLES } from '../../lib/sync/codec'
import { makeDevice, setupHousehold, syncUntilQuiet } from '../../lib/sync/testing/device'
import { FakeCloudKit } from '../../lib/sync/testing/fake-cloudkit'
import { recordWrites } from '../harness/sql-recorder'
import { changedTables, recordBus, unannounced } from './contract'
import { seedEverything } from './fixture'
import { WRITE_CALLS, type WriteCall } from './writes'

const SYNCED: ReadonlySet<string> = new Set(SYNC_TABLES)

/** Edits no repository method makes, but a pulled record can hold: they complete insert, update and delete for every table. */
const RAW_CALLS = ['event_members', 'task_members'].map((table) => ({
  name: `an update of ${table}`,
  raw: true,
  call: { run: (_r, d) => d.run(`UPDATE ${table} SET created_at = '2026-11-01T00:00:00.000Z'`), changes: [table] } satisfies WriteCall as WriteCall,
}))

const now = () => new Date().toISOString()

/** The iPad (household owner) and the phone, both holding fixture.ts's household and in sync. Each device's announcements go to `emits`. */
async function pair() {
  const emits = { ipad: new Set<string>(), phone: new Set<string>() }
  const engine = (to: Set<string>) => ({ emit: (t: string) => void to.add(t), emitAll: () => void to.add(ALL_TABLES) })
  const ck = new FakeCloudKit()
  // The devices' clocks start at the real time: the repositories' rows are stamped by SQLite's own clock.
  const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private', start: now(), engine: engine(emits.ipad) })
  const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared', start: now(), engine: engine(emits.phone) })
  await seedEverything({ repos: createRepos(ipad.db), driver: ipad.db })
  await setupHousehold(ck, ipad, [phone])
  await syncUntilQuiet([ipad, phone])
  return { ipad, phone, emits }
}

interface Carried {
  /** Synced tables changed on the phone, and what its repositories announced. */
  local: string[]
  localEmitted: string[]
  /** Tables changed on the iPad, and what its engine announced. */
  applied: string[]
  appliedEmitted: string[]
  /** "<table> <I|U|D>" of every row changed on the iPad. */
  ops: string[]
}

/** Run `call` on the phone, sync it to the iPad, and record both sides. */
async function carry(call: WriteCall): Promise<Carried> {
  const { ipad, phone, emits } = await pair()
  const bus = recordBus()
  try {
    const repos = createRepos(phone.db)
    await call.prepare?.(repos, phone.db)
    await syncUntilQuiet([phone, ipad])
    const onPhone = await recordWrites(phone.db)
    await bus.take()
    await call.run(repos, phone.db)
    const local = changedTables(await onPhone.take()).filter((t) => SYNCED.has(t))
    const localEmitted = await bus.take()

    const onIpad = await recordWrites(ipad.db)
    emits.ipad.clear()
    phone.tick()
    ipad.tick()
    expect(await phone.sync()).toMatchObject({ kind: 'ok' })
    expect(await ipad.sync()).toMatchObject({ kind: 'ok' })
    const writes = await onIpad.take()
    return { local, localEmitted, applied: changedTables(writes), appliedEmitted: [...emits.ipad].sort(), ops: writes.map((w) => `${w.table} ${w.op}`) }
  } finally {
    bus.stop()
    ipad.db.close()
    phone.db.close()
  }
}

/** Each call is carried once, whichever tests read it. */
const carried = new Map<string, Promise<Carried>>()
function result(name: string, call: WriteCall): Promise<Carried> {
  if (!carried.has(name)) carried.set(name, carry(call))
  return carried.get(name)!
}

/** Creating or erasing the household itself is never applied from another device: a device joins (below), or erases. */
const NEVER_APPLIED: ReadonlySet<string> = new Set(['households.create', 'households.remove'])
const CALLS = [
  ...WRITE_CALLS.filter(({ method, call }) => !NEVER_APPLIED.has(method) && call.changes.some((t) => SYNCED.has(t))).map((c) => ({ ...c, raw: false })),
  ...RAW_CALLS,
]

describe('D3: applying a synced change announces the tables the local write did', () => {
  it.each(CALLS)('$name', async ({ name, call, raw }) => {
    const r = await result(name, call)
    expect(r.applied.filter((t) => SYNCED.has(t)), 'the iPad changes the tables the phone changed').toEqual(r.local)
    expect(unannounced(r.applied, r.appliedEmitted), `applied but not announced; announced: ${r.appliedEmitted.join(', ')}`).toEqual([])
    if (!raw) expect(r.appliedEmitted.filter((t) => !r.localEmitted.includes(t)), 'announced by the apply but not by the local write').toEqual([])
  })

  it('covers an insert, an update and a delete in every synced table', { timeout: 120_000 }, async () => {
    const seen = new Set<string>()
    for (const { name, call } of CALLS) for (const op of (await result(name, call)).ops) seen.add(op)
    const wanted = SYNC_TABLES.flatMap((t) => (t === 'households' ? [`${t} U`] : [`${t} I`, `${t} U`, `${t} D`]))
    expect(wanted.filter((w) => !seen.has(w))).toEqual([])
  })

  it('a device that joins a household announces every table', async () => {
    const { ipad, phone, emits } = await pair()
    ipad.db.close()
    phone.db.close()
    expect([...emits.phone]).toContain(ALL_TABLES)
  })
})
