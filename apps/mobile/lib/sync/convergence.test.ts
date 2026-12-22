/**
 * The convergence test (docs/specs/household-sync.md 16.3).
 *
 * Three devices (the owner's iPad, a participant's iPhone with another Apple
 * ID, and a second device on the owner's Apple ID) run a few hundred random
 * operations: create, edit and delete across tables (recipes, redemptions and
 * the household itself included), natural-key collisions (the same dinner, the
 * same pantry item, the same member on an event, the same chore done or
 * skipped on two devices), natural keys that move (a dinner moved to another
 * day, a pantry item renamed, a member taken off an event and put back), member
 * removals and cascades. Syncs interleave at random, and failures are injected:
 * failed batches and fetches, rate limits, crashes before the acknowledgement,
 * expired change tokens (reconcile), saves of records deleted meanwhile
 * (unknownItem), records CloudKit refuses for good (parents and children, saves
 * and deletions), and sync turned off mid-run (often while rows are held back)
 * and the household joined again. One device has a stricter validator, on
 * list names and on rows of the natural-key tables, that is later updated.
 *
 * When every device then syncs until quiet:
 *   - the three databases export (exportBackup, device-only kv left out) to the
 *     same data, every quarantine is empty and every reference holds;
 *   - the cloud holds exactly the household, record by record and content by
 *     content;
 *   - nothing was lost: every row ever created is still there, unless a person
 *     deleted it (or a parent it cascades from), a join replaced it before it
 *     ever reached iCloud, or it lost a natural-key collision or fold to a row
 *     that is itself still there or accounted for the same way. Two rows that
 *     each lost to the other (both deleted) fail this.
 *
 * A fixed set of seeds runs in CI; a failure names its seed. More seeds:
 * SYNC_FUZZ_SEEDS=1-200 SYNC_FUZZ_OPS=600 pnpm vitest run lib/sync/convergence.test.ts
 */
import { describe, expect, it, vi } from 'vitest'
import { pantryNameKey } from '../pantry-key'
import type { Fold } from './apply'
import { SYNC_TABLES } from './codec'
import { turnOffSync } from './state'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, ownerZone, seedHousehold, setupHousehold, syncUntilQuiet, type SimDevice } from './testing/device'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
const { exportBackup } = await import('../db/backup')

/** mulberry32: a small seeded PRNG. */
function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  }
}

type Rng = ReturnType<typeof rng>

const DATES = ['2026-12-01', '2026-12-02', '2026-12-03']
/** A value whose row is over the record size limit (MAX_ROW_DATA_BYTES). */
const HUGE = 'x'.repeat(1_050_000)
/** The columns the test makes too large, edited back by the person before the end. */
const HUGE_COLUMNS = [
  ['list_items', 'text'],
  ['meals', 'title'],
  ['recipes', 'description'],
] as const
const PANTRY = ['Rice', 'rice', 'Milk', 'Eggs', 'eggs ', 'Oat milk']
const LIST_NAMES = ['Groceries', 'Hardware', 'Party X', 'Camping', 'Gifts X']
// Every completion in the test is at 15:00Z on 1 December, the same household day in each of these.
const TIMEZONES = ['America/New_York', 'Europe/London', 'America/Los_Angeles']

/** Run one random local operation on `d`. A local constraint failure (the app would not do it) is skipped. */
async function randomOp(d: SimDevice, r: Rng, n: number): Promise<void> {
  const id = (p: string) => `${p}-${d.name}-${n}`
  const ids = async (table: string, where = '1') =>
    (await d.db.all<{ id: string }>(`SELECT id FROM "${table}" WHERE ${where} ORDER BY id`)).map((x) => x.id)
  const any = async (table: string, where?: string) => {
    const xs = await ids(table, where)
    return xs.length ? r.pick(xs) : null
  }
  const hh = (await d.db.get<{ id: string }>('SELECT id FROM households'))!.id
  try {
    switch (r.int(25)) {
      case 0: {
        const list = await any('lists')
        if (list) await d.insert('list_items', { id: id('li'), list_id: list, text: `item ${n}` })
        break
      }
      case 1: {
        const item = await any('list_items')
        // Now and then too large to send (held back on every build until edited again).
        if (item) await d.update('list_items', item, r.chance(0.04) ? { text: HUGE } : r.chance(0.5) ? { text: `edit ${n}` } : { checked: r.int(2) })
        break
      }
      case 2: {
        const item = await any('list_items')
        if (item) await d.remove('list_items', item)
        break
      }
      case 3: {
        if (r.chance(0.5)) await d.insert('lists', { id: id('l'), household_id: hh, name: r.pick(LIST_NAMES) })
        else {
          const list = await any('lists')
          if (list) await d.remove('lists', list)
        }
        break
      }
      case 4: {
        const list = await any('lists')
        if (list) await d.update('lists', list, { name: r.pick(LIST_NAMES) })
        break
      }
      case 5: {
        const m = await any('members')
        if (m) await d.update('members', m, r.chance(0.3) ? { deleted_at: d.iso() } : { name: `Name ${n}` })
        break
      }
      case 6: {
        // A dinner for a day: the app upserts by (household, date, meal_type).
        const date = r.pick(DATES)
        const existing = await d.db.get<{ id: string }>(`SELECT id FROM meals WHERE date = ? AND meal_type = 'dinner'`, [date])
        if (existing) await d.update('meals', existing.id, { title: r.chance(0.04) ? HUGE : `Dinner ${n}` })
        else await d.insert('meals', { id: id('ml'), household_id: hh, date, meal_type: 'dinner', title: `Dinner ${n}` })
        break
      }
      case 7: {
        const meal = await any('meals')
        if (!meal) break
        if (r.chance(0.5)) await d.remove('meals', meal)
        else if (!(await d.db.get('SELECT 1 AS x FROM events WHERE meal_id = ?', [meal]))) {
          await d.insert('events', { id: id('em'), household_id: hh, title: 'Dinner', start_time: '2026-12-01T18:00:00', meal_id: meal })
        }
        break
      }
      case 8: {
        const ev = await any('events', 'recurrence_parent_id IS NULL')
        const m = await any('members')
        if (!ev || !m) break
        const has = await d.db.get<{ id: string }>('SELECT id FROM event_members WHERE event_id = ? AND member_id = ?', [ev, m])
        if (has) await d.remove('event_members', has.id)
        else await d.insert('event_members', { id: id('em'), event_id: ev, member_id: m })
        break
      }
      case 9: {
        const name = r.pick(PANTRY)
        const key = pantryNameKey(name)
        const has = await d.db.get<{ id: string }>('SELECT id FROM pantry_items WHERE name_key = ?', [key])
        if (has) {
          if (r.chance(0.4)) await d.remove('pantry_items', has.id)
          else await d.update('pantry_items', has.id, { quantity: String(r.int(5) + 1) })
        } else await d.insert('pantry_items', { id: id('p'), household_id: hh, name, name_key: key, quantity: String(r.int(3) + 1) })
        break
      }
      case 10: {
        // The same chore done or skipped for the same member on the same household day, on two devices.
        const m = await any('members', 'deleted_at IS NULL')
        const t = await any('tasks')
        if (!m || !t) break
        const has = await d.db.get('SELECT 1 AS x FROM task_completions WHERE task_id = ? AND member_id = ?', [t, m])
        if (!has) {
          const skip = r.chance(0.3)
          await d.insert('task_completions', {
            id: id('c'),
            task_id: t,
            member_id: m,
            completed_at: '2026-12-01T15:00:00.000Z',
            stars_earned: skip ? 0 : 2,
            status: skip ? 'skipped' : 'done',
          })
        }
        break
      }
      case 11: {
        if (r.chance(0.6)) await d.insert('events', { id: id('e'), household_id: hh, title: `Event ${n}`, start_time: '2026-12-02T09:00:00' })
        else {
          const ev = await any('events')
          if (ev) await d.remove('events', ev)
        }
        break
      }
      case 12: {
        const ev = await any('events')
        if (ev) await d.update('events', ev, { title: `Renamed ${n}` })
        break
      }
      case 13: {
        if (r.chance(0.5)) await d.insert('tasks', { id: id('t'), household_id: hh, title: `Chore ${n}` })
        else {
          const t = await any('tasks')
          if (t) await d.remove('tasks', t)
        }
        break
      }
      case 14: {
        const t = await any('tasks')
        const m = await any('members')
        if (!t || !m) break
        const has = await d.db.get<{ id: string }>('SELECT id FROM task_members WHERE task_id = ? AND member_id = ?', [t, m])
        if (has) await d.remove('task_members', has.id)
        else await d.insert('task_members', { id: id('tm'), task_id: t, member_id: m })
        break
      }
      case 15: {
        // A natural key moves: the dinner goes to another day (the app refuses a day that has one).
        const meal = await any('meals')
        if (meal) await d.update('meals', meal, { date: r.pick(DATES) })
        break
      }
      case 16: {
        // A natural key moves: a pantry item is renamed (to a name another item may have had a moment ago).
        const p = await any('pantry_items')
        if (p) {
          const name = r.pick(PANTRY)
          await d.update('pantry_items', p, { name, name_key: pantryNameKey(name) })
        }
        break
      }
      case 17: {
        // A key changes hands on one device: a member taken off an event or a chore and put back (a new row).
        const table = r.chance(0.5) ? 'event_members' : 'task_members'
        const row = await d.db.get<{ id: string; parent: string; member_id: string }>(
          `SELECT id, ${table === 'event_members' ? 'event_id' : 'task_id'} AS parent, member_id FROM "${table}" ORDER BY id LIMIT 1 OFFSET ?`,
          [r.int(4)]
        )
        if (!row) break
        await d.remove(table, row.id)
        await d.insert(table, { id: id('re'), [table === 'event_members' ? 'event_id' : 'task_id']: row.parent, member_id: row.member_id })
        break
      }
      case 18: {
        const recipe = await any('recipes')
        const roll = r.int(4)
        if (roll === 0 || !recipe) await d.insert('recipes', { id: id('rc'), household_id: hh, title: `Recipe ${n}` })
        else if (roll === 1) await d.update('recipes', recipe, { title: `Recipe edit ${n}`, description: r.chance(0.1) ? HUGE : null })
        else if (roll === 2) await d.remove('recipes', recipe)
        else {
          const meal = await any('meals')
          if (meal) await d.update('meals', meal, { recipe_id: recipe })
        }
        break
      }
      case 19: {
        const red = await any('reward_redemptions')
        const roll = r.int(3)
        if (roll === 0 || !red) {
          const reward = await any('rewards')
          const m = await any('members', 'deleted_at IS NULL')
          if (reward && m) await d.insert('reward_redemptions', { id: id('rd'), reward_id: reward, member_id: m, stars_spent: r.int(5) })
        } else if (roll === 1) {
          const by = await any('members')
          await d.update('reward_redemptions', red, { status: r.pick(['approved', 'rejected']), approved_by: by })
        } else await d.remove('reward_redemptions', red)
        break
      }
      case 20: {
        await d.update('households', hh, r.chance(0.5) ? { name: `Home ${n}` } : { timezone: r.pick(TIMEZONES) })
        break
      }
      case 21: {
        // Keys change hands: the dinner moves to a free day (now and then with a new recipe, too large to
        // send half the time) and a new dinner is planned in its old slot; or a dinner is deleted and
        // another planned in its slot.
        const meals = await d.db.all<{ id: string; date: string }>(`SELECT id, date FROM meals WHERE meal_type = 'dinner' ORDER BY id`)
        const free = DATES.filter((x) => !meals.some((m) => m.date === x))
        if (meals.length === 0) break
        const m = r.pick(meals)
        const how = r.int(3)
        if (how === 2) await d.remove('meals', m.id)
        else {
          if (free.length === 0) break
          let recipe: string | null = null
          if (how === 1) {
            recipe = id('rc')
            await d.insert('recipes', { id: recipe, household_id: hh, title: `Recipe ${n}`, description: r.chance(0.5) ? HUGE : null })
          }
          await d.update('meals', m.id, { date: r.pick(free), ...(recipe ? { recipe_id: recipe } : {}) })
        }
        await d.insert('meals', { id: id('ml'), household_id: hh, date: m.date, meal_type: 'dinner', title: `Dinner ${n}` })
        break
      }
      case 22: {
        // Two dinners swap days, through the free day (as the app has to).
        const meals = await d.db.all<{ id: string; date: string }>(`SELECT id, date FROM meals WHERE meal_type = 'dinner' ORDER BY id`)
        const free = DATES.find((x) => !meals.some((m) => m.date === x))
        if (meals.length < 2 || !free) break
        const [x, y] = [r.pick(meals), r.pick(meals)]
        if (x.id === y.id) break
        await d.update('meals', x.id, { date: free })
        await d.update('meals', y.id, { date: x.date })
        await d.update('meals', x.id, { date: y.date })
        break
      }
      case 23: {
        // Keys change hands: a pantry item is renamed to a free name and a new item takes its old name.
        const items = await d.db.all<{ id: string; name: string; name_key: string }>('SELECT id, name, name_key FROM pantry_items ORDER BY id')
        const free = PANTRY.filter((x) => !items.some((i) => i.name_key === pantryNameKey(x)))
        if (items.length === 0 || free.length === 0) break
        const p = r.pick(items)
        const name = r.pick(free)
        await d.update('pantry_items', p.id, { name, name_key: pantryNameKey(name) })
        await d.insert('pantry_items', { id: id('p'), household_id: hh, name: p.name, name_key: p.name_key, quantity: '1' })
        break
      }
      default: {
        const m = await any('members')
        if (m && r.chance(0.3)) await d.update('members', m, { deleted_at: null })
        else if (r.chance(0.8)) await d.insert('rewards', { id: id('rw'), household_id: hh, title: `Reward ${n}`, star_cost: r.int(9) + 1 })
        else {
          const rw = await any('rewards')
          if (rw) await d.remove('rewards', rw)
        }
      }
    }
  } catch (err) {
    if (!(err instanceof Error) || !/constraint/i.test(err.message)) throw err
  }
}

/** The household as exportBackup sees it, rows sorted by id, without kv (device state). */
async function exported(d: SimDevice) {
  const { backup } = await exportBackup(d.db)
  const tables: Record<string, unknown[]> = {}
  for (const [t, rows] of Object.entries(backup.tables)) {
    if (t === 'kv') continue
    tables[t] = [...(rows ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id)))
  }
  return tables
}

/** Every row of the synced tables on `d`, by record name, as stored. */
async function syncedRows(d: SimDevice): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>()
  for (const t of SYNC_TABLES) for (const row of await d.all(t)) out.set(`${t}:${String(row.id)}`, row)
  return out
}

/**
 * What the no-loss check knows: rows created (with the rows they cascade
 * from), rows people deleted (per device, since a join can bring a deletion
 * back), rows a join replaced before they reached iCloud, and the rows each
 * natural-key collision or fold deleted, with the row it lost to.
 *
 * A deletion a join brought back may already have reached iCloud for the
 * rows it cascades to (children's deletions are pushed first, including a
 * child that arrived after the person deleted its parent, 8.4): those
 * children count as deleted by that person.
 *
 * A collision excuses a loss only when it can happen: two devices each put a
 * row on the key. When both rows were last written on one device (a change or
 * a deletion), and no other device changed either without having seen that
 * write, that device never had them on one key: the sync lost the row. The
 * sync's own writes count as changes by another device: a fold's survivor,
 * and any version a device saves that is not the last one a person wrote
 * (a merge, the orphan rule, or a stale edit that wins on its stamp). So does
 * a row the writing device holds in quarantine: its person cannot see it. A
 * person's write of a converged row (the same in the cloud and on every device
 * that is on, nothing pending for it) starts it afresh.
 */
class Ledger {
  readonly created = new Map<string, string[]>()
  readonly deletedBy = new Map<string, Set<string>>()
  /** Rows whose deletion on some device a join brought back. */
  readonly undone = new Set<string>()
  readonly discarded = new Set<string>()
  readonly lostTo = new Map<string, Set<string>>()
  readonly everInCloud = new Set<string>()
  /** The device whose person last changed or deleted each row, and what the row then was (null: deleted). */
  readonly lastWriter = new Map<string, string>()
  readonly lastContent = new Map<string, string | null>()
  /** Rows a device changed without having the last version another wrote, or that the sync wrote. */
  readonly contested = new Set<string>()
  /** Collisions between rows both last written on one device: not an excuse for a loss. */
  readonly oneDevice: string[] = []
  /** Rows with a pending log entry on the device of the person write being noted. */
  writerPending = new Set<string>()
  /** Rows the sync wrote since the last person write. */
  readonly syncWrote = new Set<string>()
  /** Whether a record is the same on the cloud and every device that is on, nothing pending for it (the writer's copy given). */
  converged: ((n: string, writerBefore: string | null, writer: SimDevice) => Promise<boolean>) | null = null
  folds = 0

  async noteCreated(d: SimDevice, names: Iterable<string>): Promise<void> {
    for (const name of names) {
      if (this.created.has(name)) continue
      const i = name.indexOf(':')
      const [table, id] = [name.slice(0, i), name.slice(i + 1)]
      const row = await d.get(table, id)
      const fks = await d.db.all<{ table: string; from: string; on_delete: string }>(`PRAGMA foreign_key_list("${table}")`)
      const parents = fks
        .filter((fk) => fk.on_delete.toUpperCase() === 'CASCADE' && row && row[fk.from] !== null && row[fk.from] !== undefined)
        .map((fk) => `${fk.table}:${String(row![fk.from])}`)
      this.created.set(name, parents)
    }
  }

  fold(f: Fold): void {
    this.folds++
    const loser = `${f.table}:${f.loser}`
    const winner = `${f.table}:${f.winner}`
    const by = this.lastWriter.get(loser)
    const oneDevice = by !== undefined && by === this.lastWriter.get(winner) && !this.contested.has(loser) && !this.contested.has(winner)
    // The survivor of a fold is merged (pantry) or kept by the device that folded: a write of its own.
    this.contested.add(winner)
    this.syncWrote.add(winner)
    if (oneDevice) {
      this.oneDevice.push(`${loser} lost to ${winner}, both last written on ${by}`)
      return
    }
    const set = this.lostTo.get(loser) ?? new Set<string>()
    set.add(winner)
    this.lostTo.set(loser, set)
  }

  /** Versions saved to the cloud: one that is not the last a person wrote is the sync's own write. */
  noteSaved(saved: readonly { name: string; data: unknown }[]): void {
    for (const { name, data } of saved) {
      if (typeof data === 'string' && this.lastContent.has(name) && data !== this.lastContent.get(name)) {
        this.contested.add(name)
        this.syncWrote.add(name)
      }
    }
  }

  /** What `d`'s person wrote: each row whose content changed (or went), with what it is now. */
  async noteWrites(d: SimDevice, before: Map<string, Record<string, unknown>>, after: Map<string, Record<string, unknown>>): Promise<void> {
    for (const n of new Set([...before.keys(), ...after.keys()])) {
      const b = before.has(n) ? JSON.stringify(before.get(n)) : null
      const a = after.has(n) ? JSON.stringify(after.get(n)) : null
      if (a === b) continue
      if ((this.lastContent.has(n) && this.lastContent.get(n) !== b) || this.syncWrote.has(n)) this.contested.add(n)
      else if (this.converged && (await this.converged(n, b, d))) this.contested.delete(n)
      this.syncWrote.delete(n)
      this.lastWriter.set(n, d.name)
      this.lastContent.set(n, a)
    }
  }

  /** Run a person's operation on `d`: rows that appear were created, rows that go were deleted by that person. */
  async userOp(d: SimDevice, op: () => Promise<void>): Promise<void> {
    const quarantined = (await d.quarantine()).map((q) => q.record_name)
    const rowsBefore = await syncedRows(d)
    const pendingBefore = new Set((await d.changeLog()).map((e: { table_name: string; row_id: string }) => `${e.table_name}:${e.row_id}`))
    this.writerPending = pendingBefore
    const before = new Set(rowsBefore.keys())
    await op()
    const rowsAfter = await syncedRows(d)
    const after = new Set(rowsAfter.keys())
    await this.noteCreated(d, [...after].filter((n) => !before.has(n)))
    await this.noteWrites(d, rowsBefore, rowsAfter)
    for (const q of quarantined) this.contested.add(q)
    for (const n of before) {
      if (after.has(n)) continue
      const set = this.deletedBy.get(n) ?? new Set<string>()
      set.add(d.name)
      this.deletedBy.set(n, set)
    }
  }

  /** `d` joins the household again: its rows that never reached iCloud are replaced; its deletions that had not been pushed come back. */
  async rejoin(d: SimDevice): Promise<void> {
    const before = new Set((await syncedRows(d)).keys())
    const res = await d.engine.join(ownerZone('owner'))
    if (res.kind !== 'joined') throw new Error(`rejoin ${d.name}: ${JSON.stringify(res)}`)
    const after = new Set((await syncedRows(d)).keys())
    for (const n of before) if (!after.has(n) && !this.everInCloud.has(n)) this.discarded.add(n)
    for (const n of after) {
      if (before.has(n) || !this.deletedBy.get(n)?.has(d.name)) continue
      this.deletedBy.get(n)!.delete(d.name)
      this.undone.add(n)
    }
  }

  /** Created rows that are missing from `present` with no account of why. */
  unaccounted(present: ReadonlySet<string>): string[] {
    const ok = new Set<string>(present)
    for (const [n, by] of this.deletedBy) if (by.size > 0) ok.add(n)
    for (const n of this.discarded) ok.add(n)
    for (let changed = true; changed; ) {
      changed = false
      for (const [n, parents] of this.created) {
        if (ok.has(n)) continue
        const viaParent = parents.some((p) => (!present.has(p) && ok.has(p)) || this.undone.has(p))
        const viaFold = [...(this.lostTo.get(n) ?? [])].some((w) => ok.has(w))
        if (viaParent || viaFold) {
          ok.add(n)
          changed = true
        }
      }
    }
    return [...this.created.keys()].filter((n) => !ok.has(n)).sort()
  }
}

/** Device b's stricter rule (an older build). */
function stricter(table: string, row: Readonly<Record<string, unknown>>): string | null {
  if (table === 'lists' && String(row.name).includes('X')) return 'stricter'
  if ((table === 'meals' || table === 'events') && /[37]$/.test(String(row.title))) return 'stricter'
  if (table === 'pantry_items' && row.quantity === '2') return 'stricter'
  return null
}

/** Record names CloudKit refuses for good in one injection: each group has parents and their children. */
const REFUSED = [
  /^(lists|list_items):/,
  /^(events|event_members|recipes):/,
  /^(meals|rewards|reward_redemptions):/,
  /^(households|members|tasks|task_members|task_completions):/,
  /^pantry_items:/,
]

interface SeedStats {
  seed: number
  ops: number
  syncs: number
  turnOffs: number
  rejoins: number
  expired: number
  folds: number
  /** Turn-offs of a device that had rows held back (their changes, and their children's, are discarded by the join). */
  heldBackTurnOffs: number
  /** Syncs after which a too-large row was held back. */
  tooLarge: number
  /** Syncs that paused on a deletion refused cycle after cycle. */
  deletionPauses: number
  cloud: FakeCloudKit['stats']
}

async function runSeed(seed: number, ops: number): Promise<SeedStats> {
  const r = rng(seed)
  const ck = new FakeCloudKit()
  ck.itemLimit = 7 // small enough that pushes get halved
  const ledger = new Ledger()
  const onFold = (f: Fold) => ledger.fold(f)
  const a = await makeDevice(ck, { name: 'a', user: 'owner', scope: 'private', engine: { batchSize: 12, pageSize: 9, onFold } })
  const b = await makeDevice(ck, {
    name: 'b',
    user: 'p2',
    scope: 'shared',
    // An older, stricter build until it is updated: refuses list names with an X, and rows of the
    // natural-key tables (meals and events by title, pantry items by quantity), so keys move and
    // collide around rows it holds in quarantine.
    engine: { batchSize: 12, pageSize: 9, onFold, extraValidate: stricter },
  })
  const c = await makeDevice(ck, { name: 'c', user: 'owner', scope: 'private', engine: { batchSize: 12, pageSize: 9, onFold } })
  // Clocks that disagree: b is ten minutes behind.
  b.clock -= 10 * 60_000
  await seedHousehold(a)
  await a.insert('events', { id: 'e1', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00' })
  await a.insert('pantry_items', { id: 'p0', household_id: 'h1', name: 'Flour', name_key: 'flour' })
  await a.insert('rewards', { id: 'rw0', household_id: 'h1', title: 'Ice cream', star_cost: 3 })
  await a.insert('recipes', { id: 'rc0', household_id: 'h1', title: 'Soup' })
  const devices = [a, b, c]
  const zone = await setupHousehold(ck, a, [b, c])
  await ledger.noteCreated(a, (await syncedRows(a)).keys())
  await ledger.noteWrites(a, new Map(), await syncedRows(a))
  for (const n of ck.rowNames(zone)) ledger.everInCloud.add(n)

  const stats: SeedStats = { seed, ops, syncs: 0, turnOffs: 0, rejoins: 0, expired: 0, folds: 0, heldBackTurnOffs: 0, tooLarge: 0, deletionPauses: 0, cloud: ck.stats }
  const off = new Set<SimDevice>()
  ledger.converged = async (n, writerBefore, writer) => {
    const c = ck.record(zone, n)?.fields.data
    if (typeof c !== 'string' || writerBefore !== c || ledger.writerPending.has(n)) return false
    const [table, rowId] = [n.slice(0, n.indexOf(':')), n.slice(n.indexOf(':') + 1)]
    for (const d of devices) {
      if (d === writer || off.has(d)) continue
      const row = await d.db.get(`SELECT * FROM "${table}" WHERE id = ?`, [rowId])
      if (!row || JSON.stringify(row) !== c) return false
      if ((await d.changeLog()).some((e: { table_name: string; row_id: string }) => e.table_name === table && e.row_id === rowId)) return false
    }
    return true
  }
  const turnOff = async (d: SimDevice) => {
    await turnOffSync(d.db)
    off.add(d)
    stats.turnOffs++
  }
  const op = (d: SimDevice, n: number) => ledger.userOp(d, () => randomOp(d, r, n))

  /** Someone edits or deletes `name` on `other` while a save of it is in flight elsewhere, and `other` syncs first. */
  const race = async (other: SimDevice, name: string) => {
    const i = name.indexOf(':')
    const [table, id] = [name.slice(0, i), name.slice(i + 1)]
    if (!(await other.get(table, id))) return
    await ledger.userOp(other, async () => {
      try {
        if (r.chance(0.5) && table !== 'households' && table !== 'members') await other.remove(table, id)
        else await other.update(table, id, {})
      } catch (err) {
        if (!(err instanceof Error) || !/constraint/i.test(err.message)) throw err
      }
    })
    current = other
    await other.sync()
  }

  // Interleavings: while a device's request is in flight, another device
  // edits or deletes a row it is sending (serverRecordChanged, unknownItem),
  // another device syncs, the person edits on the same device (8.1 step 5),
  // or sync is turned off on it.
  let current: SimDevice | null = null
  let nested = false
  ck.onBefore(async (call) => {
    if (nested || !current || (call.method !== 'modifyAtomic' && call.method !== 'fetchChanges')) return
    const self = current
    nested = true
    try {
      const others = devices.filter((x) => x !== self)
      if (call.method === 'modifyAtomic' && call.saves?.length && r.chance(0.2)) await race(r.pick(others), r.pick(call.saves))
      else if (r.chance(0.25)) {
        const other = r.pick(others)
        current = other
        await other.sync()
      } else if (r.chance(0.15)) await op(self, 10_000 + r.int(1_000_000))
      else if (r.chance(0.005) && !off.has(self)) await turnOff(self)
    } finally {
      current = self
      nested = false
    }
  })

  let crashArmed: string | null = null
  ck.onAfter((call) => {
    if (call.method === 'modifyAtomic') {
      for (const n of ck.rowNames(zone)) ledger.everInCloud.add(n)
      ledger.noteSaved((call.saves ?? []).map((n) => ({ name: n, data: ck.record(zone, n)?.fields.data })))
    }
    if (crashArmed && call.method === 'modifyAtomic' && call.user === crashArmed) {
      crashArmed = null
      throw new Error('simulated crash before the acknowledgement')
    }
  })

  for (let n = 0; n < ops; n++) {
    const d = r.pick(devices)
    const roll = r.next()
    if (roll < 0.62) await op(d, n)
    else if (off.has(d)) {
      if (r.chance(0.4)) {
        await ledger.rejoin(d)
        off.delete(d)
        stats.rejoins++
      }
    } else if (roll < 0.625) await turnOff(d)
    else {
      const failure = r.next()
      if (failure < 0.08) ck.inject({ method: 'modifyAtomic', code: 'serviceUnavailable', user: d.user, retryAfterSeconds: 3 })
      else if (failure < 0.14) ck.inject({ method: 'modifyAtomic', code: 'zoneBusy', record: /^list_items:/, user: d.user })
      // A record CloudKit refuses for good, parents included (8.1 step 3): once (saves and deletions
      // alike), every time until the app update (saves: held back on every build until then), or a
      // deletion refused cycle after cycle (the device pauses on it).
      else if (failure < 0.2) {
        const kind = r.next()
        const record = r.pick(REFUSED)
        if (kind < 0.55) ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record, user: d.user })
        else if (kind < 0.8) ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record, op: 'save', user: d.user, times: 1_000_000 })
        else ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record, op: 'delete', user: d.user, times: 2 + r.int(6) })
      }
      else if (failure < 0.24) ck.inject({ method: 'fetchChanges', code: 'networkUnavailable', user: d.user })
      else if (failure < 0.29) crashArmed = d.user
      if (r.chance(0.03)) {
        ck.expireTokens(zone)
        stats.expired++
      }
      try {
        current = d
        stats.syncs++
        const res = await d.sync()
        if (res.kind === 'paused' && res.reason === 'deletion_refused') stats.deletionPauses++
      } catch (err) {
        if (!(err instanceof Error) || !err.message.startsWith('simulated crash')) throw err
      }
      crashArmed = null
      current = null
      // Sync turned off while rows are held back: the join discards them and the rows waiting for them.
      const held = Object.values(JSON.parse((await d.kv('sync.heldBack')) ?? '{}') as Record<string, { code: string }>)
      if (held.some((h) => h.code === 'tooLarge')) stats.tooLarge++
      if (!off.has(d) && held.length > 0 && r.chance(0.3)) {
        stats.heldBackTurnOffs++
        await turnOff(d)
      }
    }
    d.tick(r.int(4000))
  }

  ck.clearInjections()
  ck.onAfter((call) => {
    if (call.method === 'modifyAtomic') {
      for (const n of ck.rowNames(zone)) ledger.everInCloud.add(n)
      ledger.noteSaved((call.saves ?? []).map((n) => ({ name: n, data: ck.record(zone, n)?.fields.data })))
    }
  })
  ck.onBefore(null)
  for (const d of [...off]) await ledger.rejoin(d)
  // The person shortens what was too large to send.
  for (const d of devices) {
    for (const [table, column] of HUGE_COLUMNS) {
      for (const { id } of await d.db.all<{ id: string }>(`SELECT id FROM "${table}" WHERE length("${column}") > 100000 ORDER BY id`)) {
        await ledger.userOp(d, () => d.update(table, id, { [column]: `shortened ${id}` }))
      }
    }
  }
  // Every device is updated: b's stricter rule goes, held-back records are tried again (8.1 step 3).
  b.remake({ build: '2', extraValidate: undefined })
  a.remake({ build: '2' })
  c.remake({ build: '2' })
  await syncUntilQuiet(devices, 30)

  const ea = await exported(a)
  expect(await exported(b), `seed ${seed}: b differs from a`).toEqual(ea)
  expect(await exported(c), `seed ${seed}: c differs from a`).toEqual(ea)
  for (const d of devices) {
    expect(await d.quarantine(), `seed ${seed}: ${d.name} quarantine`).toEqual([])
    expect(await d.db.all('PRAGMA foreign_key_check'), `seed ${seed}: ${d.name} references`).toEqual([])
  }
  // The cloud holds exactly the household, record by record.
  const local = await syncedRows(a)
  expect(ck.rows(zone), `seed ${seed}: cloud records`).toEqual(Object.fromEntries(local))
  // Nothing was lost.
  expect(ledger.unaccounted(new Set(local.keys())), `seed ${seed}: rows lost (${ledger.oneDevice.join('; ')})`).toEqual([])
  stats.folds = ledger.folds
  for (const d of devices) d.db.close()
  return stats
}

/** "1-20,40" to [1, ..., 20, 40]. */
function parseSeeds(spec: string): number[] {
  return spec.split(',').flatMap((part) => {
    const [from, to] = part.split('-').map(Number)
    return to === undefined ? [from] : Array.from({ length: to - from + 1 }, (_, i) => from + i)
  })
}

const SEEDS = process.env.SYNC_FUZZ_SEEDS ? parseSeeds(process.env.SYNC_FUZZ_SEEDS) : Array.from({ length: 20 }, (_, i) => i + 1)
const OPS = Number(process.env.SYNC_FUZZ_OPS ?? 400)
const ran: SeedStats[] = []

describe('three devices converge after random operations, failures and interleavings, and lose nothing', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}`, async () => {
      ran.push(await runSeed(seed, OPS))
    }, 120_000)
  }

  it('the seeds went through every injected path', () => {
    if (process.env.SYNC_FUZZ_SEEDS) console.log(JSON.stringify(ran))
    const total = (f: (s: SeedStats) => number) => ran.reduce((n, s) => n + f(s), 0)
    expect(ran.length).toBe(SEEDS.length)
    expect(total((s) => s.cloud.serverRecordChanged)).toBeGreaterThan(0)
    expect(total((s) => s.cloud.unknownItem)).toBeGreaterThan(0)
    expect(total((s) => s.cloud.changeTokenExpired)).toBeGreaterThan(0)
    expect(total((s) => s.cloud.recordFailures)).toBeGreaterThan(0)
    expect(total((s) => s.turnOffs)).toBeGreaterThan(0)
    expect(total((s) => s.rejoins)).toBeGreaterThan(0)
    expect(total((s) => s.heldBackTurnOffs)).toBeGreaterThan(0)
    expect(total((s) => s.tooLarge)).toBeGreaterThan(0)
    expect(total((s) => s.deletionPauses)).toBeGreaterThan(0)
    expect(total((s) => s.folds)).toBeGreaterThan(0)
  })
})
