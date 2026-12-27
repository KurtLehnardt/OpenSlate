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
 * removals and cascades, and recurring series with edited occurrences split
 * "this and following" (the overrides moved to a new master, the old master
 * deleted or ended), and meals with several dishes and members and repeating
 * meals (created, edited, skipped, split into a lineage member that names its
 * root, emptied and deleted; schema v11). Syncs interleave at random, and
 * failures are injected:
 * failed batches and fetches, rate limits, crashes before the acknowledgement,
 * expired change tokens (reconcile), saves of records deleted meanwhile
 * (unknownItem), records CloudKit refuses for good (parents and children, saves
 * and deletions, and single events records, most often a split's new master),
 * groups larger than one request (one device's), and sync turned off mid-run (often while rows are held back)
 * and the household joined again, or, on an owner device whose data drifted
 * while it was off, replaced with its data (Replace, often with saves CloudKit
 * refuses while it runs, and deletions it refuses for good, and turned off part
 * way). Overrides moved by a split are edited concurrently elsewhere, series
 * masters are made too large to send (held back) while the overrides of other
 * series are edited and split, and dinners move along chains and rotations
 * through a free day. One device has a stricter
 * validator, on list names, on rows of the natural-key tables and on half the
 * masters splits make, that is later updated.
 *
 * During the run, after every request: no split that keeps its old series has
 * that series' end in the cloud without its new series while the new series is
 * held back on the splitting device; and after every sync that ends ok, none
 * has that end put there by that sync while the new series is still pending
 * and was never sent (held back, or waiting for a new member CloudKit refuses)
 * (#317). The end alone is accepted only for the reasons 8.1 lists: the new
 * series deleted, or the end and the new series in different batches of a push.
 * A Replace is judged more strictly (#346): whether the new series is held back,
 * waits or is still to go, the end lands alone only if it takes nothing off iCloud.
 *
 * When every device then syncs until quiet:
 *   - the three databases export (exportBackup, device-only kv left out) to the
 *     same data, every quarantine is empty and every reference holds;
 *   - the cloud holds exactly the household, record by record and content by
 *     content;
 *   - every override is under the last master a person gave it (or one a
 *     concurrent move, a Replace or a join that dropped an unsent move gave it);
 *   - nothing was lost: every row ever created is still there, unless a person
 *     deleted it (or a parent it cascades from), a join replaced it before it
 *     ever reached iCloud, a Replace deleted it (it was in the zone when the
 *     Replace fetched it, and the replacing device did not have it), or it
 *     lost a natural-key collision or fold to a row
 *     that is itself still there or accounted for the same way. Two rows that
 *     each lost to the other (both deleted) fail this.
 *
 * A fixed set of seeds runs in CI; a failure names its seed. More seeds:
 * SYNC_FUZZ_SEEDS=1-200 SYNC_FUZZ_OPS=600 pnpm vitest run lib/sync/convergence.test.ts
 */
import { describe, expect, it, vi } from 'vitest'
import { stepItem, stepSection } from '../list-steps'
import { pantryNameKey } from '../pantry-key'
import type { Fold, MasterChoice } from './apply'
import { SYNC_TABLES } from './codec'
import { readUploadMarker, turnOffSync } from './state'
import { FakeCloudKit, type FakeCall } from './testing/fake-cloudkit'
import { SyncTransportError } from './types'
import { canStep, makeDevice, makePair, ownerZone, seedHousehold, setupHousehold, syncUntilQuiet, type SimDevice } from './testing/device'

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
  ['events', 'description'],
] as const
const PANTRY = ['Rice', 'rice', 'Milk', 'Eggs', 'eggs ', 'Oat milk']
const LIST_NAMES = ['Groceries', 'Hardware', 'Party X', 'Camping', 'Gifts X']
// Every completion in the test is at 15:00Z on 1 December, the same household day in each of these.
const TIMEZONES = ['America/New_York', 'Europe/London', 'America/Los_Angeles']

/** Operations of randomOp that the seeds must go through, counted (SeedStats). */
interface OpCounts {
  /** A removed member brought back (the sticky removal of 8.4 races it), and rewards added or deleted. */
  memberRestores: number
  rewardOps: number
}

/**
 * List sections (#250): now and then a list_items row is or becomes a section, or goes into one (of any list, so also
 * one that another device deletes). Chosen by the number of the operation and not drawn, so that the pinned seeds keep
 * the operations they were chosen for.
 */
function sectionColumns(n: number, sections: readonly string[]): { is_section?: number; section_id?: string | null } {
  if (n % 4 === 0) return { is_section: 1, section_id: null }
  if (n % 4 === 1) return { section_id: sections.length ? sections[n % sections.length] : null }
  return {}
}

/**
 * A step up or down (#250) of an item or a section that has a neighbour, on every fourth operation. Chosen by the number
 * and not drawn, like sectionColumns.
 */
async function listStep(d: SimDevice, n: number): Promise<void> {
  if (n % 4 !== 2) return
  const direction = n % 16 < 8 ? 'up' : 'down'
  const rows = await d.db.all<{ id: string; list_id: string; is_section: number }>(canStep(direction))
  // The sections are the first rows: one of them on every other step.
  const row = rows[n % 8 === 2 ? 0 : n % rows.length]
  if (row) await d.listChange((repos) => (row.is_section ? stepSection : stepItem)(repos, row.list_id, row.id, direction))
}

/** Run one random local operation on `d`. A local constraint failure (the app would not do it) is skipped. */
async function randomOp(d: SimDevice, r: Rng, n: number, counts: OpCounts): Promise<void> {
  const id = (p: string) => `${p}-${d.name}-${n}`
  const ids = async (table: string, where = '1') =>
    (await d.db.all<{ id: string }>(`SELECT id FROM "${table}" WHERE ${where} ORDER BY id`)).map((x) => x.id)
  const any = async (table: string, where?: string) => {
    const xs = await ids(table, where)
    return xs.length ? r.pick(xs) : null
  }
  const hh = (await d.db.get<{ id: string }>('SELECT id FROM households'))!.id
  await listStep(d, n)
  try {
    switch (r.int(34)) {
      case 0: {
        const list = await any('lists')
        if (list) await d.insert('list_items', { id: id('li'), list_id: list, text: `item ${n}`, ...sectionColumns(n, await ids('list_items', 'is_section = 1')) })
        break
      }
      case 1: {
        const item = await any('list_items')
        // Now and then too large to send (held back on every build until edited again).
        if (item) await d.update('list_items', item, r.chance(0.04) ? { text: HUGE } : r.chance(0.5) ? { text: `edit ${n}` } : { checked: r.int(2), ...sectionColumns(n, await ids('list_items', 'is_section = 1')) })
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
      case 24: {
        // A weekly series with up to four edited occurrences (overrides), now and then with a member on one. A
        // split of one with many moves can make a group larger than one request (#319).
        const s = id('s')
        await d.insert('events', { id: s, household_id: hh, title: `Series ${n}`, start_time: '2026-12-02T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        const count = 1 + r.int(4)
        for (let k = 1; k <= count; k++) {
          const at = `2026-12-${String(2 + 7 * k).padStart(2, '0')}T17:00:00`
          await d.insert('events', { id: `${s}-o${k}`, household_id: hh, title: `Override ${n}`, start_time: at, recurrence_parent_id: s, original_start: at })
          const m = await any('members')
          if (m && r.chance(0.6)) await d.insert('event_members', { id: `${s}-o${k}-m`, event_id: `${s}-o${k}`, member_id: m })
        }
        break
      }
      // Two of the operations in 34 (#350: enough splits that keep their old series for the moved-split checks).
      case 25:
      case 26: {
        // "This and following" (lib/event-series.ts). Forward: a cut after the series' start; the new
        // master starts there and takes the overrides from the cut on, and the old series ends the day
        // before (UNTIL) or is deleted. Backward: the occurrence moved before the series' start; the new
        // series starts there and takes every override, its original start shifted the same, and the
        // old series, with nothing left before the cut, is deleted.
        const master = await any('events', 'recurrence_rule IS NOT NULL')
        if (!master) break
        const start = (await d.db.get<{ start_time: string }>('SELECT start_time FROM events WHERE id = ?', [master]))!.start_time
        const split = id('sn')
        const shift = (wall: string, days: number) => new Date(Date.parse(`${wall}Z`) + days * 86_400_000).toISOString().slice(0, 19)
        // A forward cut is an occurrence of the series, as lib/event-series.ts makes it, so the new master
        // generates the moved overrides' slots (a series a backward split moved runs on another weekday).
        const cuts = [7, 14].map((days) => shift(start, days))
        if (r.chance(0.3)) {
          await d.insert('events', { id: split, household_id: hh, title: `Split ${n}`, start_time: shift(start, -2), recurrence_rule: 'FREQ=WEEKLY' })
          for (const o of await d.db.all<{ id: string; original_start: string }>('SELECT id, original_start FROM events WHERE recurrence_parent_id = ? ORDER BY id', [master])) {
            await d.update('events', o.id, { recurrence_parent_id: split, original_start: shift(o.original_start, -2) })
          }
          await d.remove('events', master)
          break
        }
        const cut = r.pick(cuts)
        // Now and then the new series goes to a new member (a parent of the new master, which may then wait, #317).
        let member: string | null = null
        if (r.chance(0.2)) {
          member = id('mb')
          await d.insert('members', { id: member, household_id: hh, name: `Member ${n}`, role: 'child', color: '#123456' })
        }
        await d.insert('events', { id: split, household_id: hh, title: `Split ${n}`, start_time: cut, recurrence_rule: 'FREQ=WEEKLY', member_id: member })
        for (const o of await d.db.all<{ id: string }>('SELECT id FROM events WHERE recurrence_parent_id = ? AND original_start >= ? ORDER BY id', [master, cut])) {
          await d.update('events', o.id, { recurrence_parent_id: split })
        }
        if (r.chance(0.4)) await d.remove('events', master)
        else await d.update('events', master, { recurrence_rule: `FREQ=WEEKLY;UNTIL=${shift(cut, -1).slice(0, 10).replace(/-/g, '')}T235959Z` })
        break
      }
      case 27: {
        // Keys move along a chain (#292): dinners each move one day later through a free day, the
        // last into the free day, and now and then the chain closes into a rotation (that dinner
        // moves on to the first day). All are updates; the push cannot tell which frees which key.
        const days = [...DATES, '2026-12-04']
        const meals = await d.db.all<{ id: string; date: string }>(`SELECT id, date FROM meals WHERE meal_type = 'dinner' ORDER BY date`)
        const free = days.filter((x) => !meals.some((m) => m.date === x))
        if (meals.length < 2 || free.length === 0) break
        const chain = meals.slice(r.int(meals.length - 1))
        await d.update('meals', chain[chain.length - 1].id, { date: r.pick(free) })
        for (let i = chain.length - 2; i >= 0; i--) await d.update('meals', chain[i].id, { date: chain[i + 1].date })
        if (r.chance(0.5)) await d.update('meals', chain[chain.length - 1].id, { date: chain[0].date })
        break
      }
      case 28: {
        // Now and then a series master too large to send (held back until shortened, or until
        // edited back), while overrides of it and of other series are edited (#288, R2-1).
        if (r.chance(0.3)) {
          const m = await any('events', 'recurrence_rule IS NOT NULL')
          if (m) await d.update('events', m, { description: r.chance(0.6) ? HUGE : `Notes ${n}` })
        }
        // An edited occurrence is edited again, most often one this device holds without its
        // master (it shows as a single event there, #289).
        const o = (r.chance(0.7) ? await any('events', 'original_start IS NOT NULL AND recurrence_parent_id IS NULL') : null) ?? (await any('events', 'original_start IS NOT NULL'))
        if (o) await d.update('events', o, r.chance(0.5) ? { title: `Override edit ${n}` } : { start_time: '2026-12-09T19:00:00' })
        break
      }
      case 29: {
        // Schema v11: a meal's dishes and members (last write wins on the row), and repeating meals.
        const dishes = async (prefix: string) => {
          const out: { id: string; title: string; recipe_id: string | null }[] = []
          for (let i = r.int(3) + 1; i > 0; i--) out.push({ id: `${prefix}-${i}`, title: `Side ${n}.${i}`, recipe_id: r.chance(0.3) ? await any('recipes') : null })
          return JSON.stringify(out)
        }
        const members = async () => JSON.stringify([...new Set([await any('members'), await any('members')].filter((x) => x !== null))])
        const how = r.int(6)
        if (how <= 1) {
          const meal = await any('meals')
          if (meal) await d.update('meals', meal, r.chance(0.5) ? { extra_dishes: await dishes(`dish-${d.name}-${n}`) } : { member_ids: await members() })
          break
        }
        const all = await d.db.all<{ id: string; start_date: string; split_from: string | null; skip_dates: string }>(
          'SELECT id, start_date, split_from, skip_dates FROM meal_series ORDER BY id'
        )
        const s = all.length && how > 2 ? r.pick(all) : null
        if (!s) {
          const start = r.pick(DATES)
          await d.insert('meal_series', {
            id: id('ms'),
            household_id: hh,
            meal_type: r.pick(['breakfast', 'dinner']),
            title: `Repeat ${n}`,
            recipe_id: r.chance(0.3) ? await any('recipes') : null,
            recurrence: seriesRule(start, r),
            start_date: start,
            extra_dishes: await dishes(`dish-${d.name}-${n}`),
            member_ids: await members(),
          })
        } else if (how === 3) {
          // Skip a day, or edit the menu.
          if (r.chance(0.5)) {
            const days = [...new Set([...(JSON.parse(s.skip_dates) as string[]), r.pick(SERIES_DAYS)])].filter((x) => x >= s.start_date).sort()
            await d.update('meal_series', s.id, { skip_dates: JSON.stringify(days) })
          } else await d.update('meal_series', s.id, { title: `Repeat edit ${n}`, extra_dishes: await dishes(`dish-${d.name}-${n}`), member_ids: await members() })
        } else if (how === 4) {
          // "This and future days": one new member of the lineage, naming its root; the old series is not written.
          // Its id derives from the root and the day, so the same split on two devices is one row (written again here).
          const root = s.split_from ?? s.id
          const later = SERIES_DAYS.filter((x) => x > s.start_date)
          if (later.length === 0) break
          const day = r.pick(later)
          const member = { meal_type: 'dinner', title: `Split repeat ${n}`, recurrence: seriesRule(day, r), start_date: day, end_date: null, split_from: root }
          const splitId = `split-${root}-${day}`
          if (await d.get('meal_series', splitId)) await d.update('meal_series', splitId, member)
          else await d.insert('meal_series', { id: splitId, household_id: hh, ...member })
        } else if (r.chance(0.5)) {
          // Stop on its first day: emptied, so it still ends the member before it.
          await d.update('meal_series', s.id, { end_date: s.start_date, skip_dates: JSON.stringify([s.start_date]) })
        } else await d.remove('meal_series', s.id)
        break
      }
      case 30: {
        // Albums (phase 5): added, renamed or put on the screensaver, deleted (their photos stay, in no album), or
        // given a cover photo (album and cover reference each other, both ON DELETE SET NULL).
        const album = await any('albums')
        const roll = r.int(4)
        if (roll === 0 || !album) await d.insert('albums', { id: id('al'), household_id: hh, title: `Album ${n}`, is_screensaver: r.int(2) })
        else if (roll === 1) await d.update('albums', album, r.chance(0.5) ? { title: `Album edit ${n}` } : { is_screensaver: r.int(2) })
        else if (roll === 2) await d.remove('albums', album)
        else await d.update('albums', album, { cover_media_id: r.chance(0.8) ? await any('media') : null })
        break
      }
      case 31:
      case 32: {
        // Photos (phase 5): added with their file (into an album or none), the caption edited or moved to another
        // album, or deleted; the file step shares and fetches the files.
        const photo = await any('media')
        const roll = r.int(3)
        if (roll === 0 || !photo) await d.addPhoto(id('ph'), { album: r.chance(0.7) ? await any('albums') : null, household: hh })
        else if (roll === 1) await d.update('media', photo, r.chance(0.5) ? { caption: `Caption ${n}` } : { album_id: await any('albums') })
        else await d.remove('media', photo)
        break
      }
      default: {
        // Case 33 (r.int(34)): every other case number has an operation of its own.
        const m = await any('members')
        if (m && r.chance(0.3)) {
          await d.update('members', m, { deleted_at: null })
          counts.memberRestores++
        } else if (r.chance(0.8)) {
          await d.insert('rewards', { id: id('rw'), household_id: hh, title: `Reward ${n}`, star_cost: r.int(9) + 1 })
          counts.rewardOps++
        } else {
          const rw = await any('rewards')
          if (rw) {
            await d.remove('rewards', rw)
            counts.rewardOps++
          }
        }
      }
    }
  } catch (err) {
    if (!(err instanceof Error) || !/constraint/i.test(err.message)) throw err
  }
}

/** Days a repeating meal can start or skip on (DATES come first). */
const SERIES_DAYS = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-08', '2026-12-15']

/** A repeat rule of the meal series subset that holds the weekday of `start` (5.3). */
function seriesRule(start: string, r: Rng): string {
  const [y, m, day] = start.split('-').map(Number)
  const weekday = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][new Date(Date.UTC(y, m - 1, day)).getUTCDay()]
  if (r.chance(0.3)) return 'RRULE:FREQ=DAILY'
  const interval = r.int(4) + 1
  const days = [...new Set([weekday, r.pick(['SU', 'WE', 'FR'])])].join(',')
  return interval === 1 ? `RRULE:FREQ=WEEKLY;BYDAY=${days}` : `RRULE:FREQ=WEEKLY;INTERVAL=${interval};BYDAY=${days};WKST=SU`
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

/** The live rows of `d` with another version in quarantine whose stamp is not greater than theirs (#410). */
async function heldBehind(d: SimDevice): Promise<number> {
  return (await d.db.get<{ n: number }>(
    `SELECT count(*) AS n FROM sync_quarantine q JOIN sync_records k ON k.table_name = q.table_name AND k.row_id = q.row_id
      WHERE k.deleted = 0 AND k.change_tag IS NOT q.change_tag AND q.stamp <= k.stamp`
  ))!.n
}

/** Every row of the synced tables on `d`, by record name, as stored. */
async function syncedRows(d: SimDevice): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>()
  for (const t of SYNC_TABLES) for (const row of await d.all(t)) out.set(`${t}:${String(row.id)}`, row)
  return out
}

/** The record names of `d`'s rows of the synced tables. */
async function syncedNames(d: SimDevice): Promise<Set<string>> {
  const rows = await d.db.all<{ n: string }>(SYNC_TABLES.map((t) => `SELECT '${t}:' || id AS n FROM "${t}"`).join(' UNION ALL '))
  return new Set(rows.map((x) => x.n))
}

/** Whether `name`'s row is deleted on `d`: gone, with a tombstone or a pending deletion. */
async function deletedOn(d: SimDevice, name: string): Promise<boolean> {
  const i = name.indexOf(':')
  const [table, id] = [name.slice(0, i), name.slice(i + 1)]
  if (await d.get(table, id)) return false
  if ((await d.db.get<{ deleted: number }>('SELECT deleted FROM sync_records WHERE table_name = ? AND row_id = ?', [table, id]))?.deleted === 1) return true
  return (await d.db.get<{ op: string }>('SELECT op FROM change_log WHERE table_name = ? AND row_id = ? ORDER BY seq DESC LIMIT 1', [table, id]))?.op === 'D'
}

/** Whether `name`'s deletion on `d` is still to be sent: the last log entry of the row is a deletion. */
async function deletionPending(d: SimDevice, name: string): Promise<boolean> {
  const i = name.indexOf(':')
  return (await d.db.get<{ op: string }>('SELECT op FROM change_log WHERE table_name = ? AND row_id = ? ORDER BY seq DESC LIMIT 1', [name.slice(0, i), name.slice(i + 1)]))?.op === 'D'
}

/** The rows `row` of `table` references through ON DELETE CASCADE, by record name. */
async function cascadeParents(d: SimDevice, table: string, row: Record<string, unknown> | null): Promise<string[]> {
  if (!row) return []
  const fks = await d.db.all<{ table: string; from: string; on_delete: string }>(`PRAGMA foreign_key_list("${table}")`)
  return fks
    .filter((fk) => fk.on_delete.toUpperCase() === 'CASCADE' && row[fk.from] !== null && row[fk.from] !== undefined)
    .map((fk) => `${fk.table}:${String(row[fk.from])}`)
}

/**
 * What the no-loss check knows: rows created (with the rows they cascade
 * from, as a person last wrote them), rows people deleted (per device, since a join can bring a deletion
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
  /**
   * Per device whose sync (or upload) is running, the rows a person created on it meanwhile (a
   * nested operation while a request is in flight): that sync's cascades account for them too (#319).
   */
  readonly createdDuringSync = new Map<SimDevice, Set<string>>()
  /** Per device whose sync (or upload) is running, the rows it had when that sync made its last request (#312, noteRequest). */
  readonly rowsAtRequest = new Map<SimDevice, Set<string>>()
  readonly created = new Map<string, string[]>()
  /** The rows the versions a Replace saved cascade from: such a version can win over a person's later move. */
  readonly replaceParents = new Map<string, Set<string>>()
  readonly deletedBy = new Map<string, Set<string>>()
  /**
   * The rows of `deletedBy` a person deleted themselves, not by deleting a row they cascade from in the same
   * operation, by device. Only these, and those that never reached iCloud, are accounted for by that person for
   * good. Another that went with its parent is accounted for as any such row (deletedWithParent, or the parent gone
   * at the end): when a Replace brings the parent back, the person's deletion of the parent no longer explains the
   * child's loss (#407).
   */
  readonly chosen = new Map<string, Set<string>>()
  /**
   * Rows whose deletion a device sent while their parent (as a person last placed
   * them, or as a version a Replace saved names it) was deleted on that device:
   * deleted with that parent, even if the parent comes back later (a join that
   * drops the parent's own unsent deletion, a Replace that brings it back, also
   * between two pulls of one sync, #312).
   */
  readonly deletedWithParent = new Set<string>()
  /**
   * Per row, the parents a person moved it away from (an override a series split
   * moves to its new master), with the devices of those persons. Deleting such a
   * parent on one of those devices never accounts for the row: that person meant
   * the row to outlive it, even when another device edited the row concurrently
   * under its old parent (#288).
   */
  readonly movedAway = new Map<string, Map<string, Set<string>>>()
  /**
   * Per override, the last master a person gave it, with those of moves made concurrently
   * (without the last version) and of versions a Replace saved (an override's master is never
   * cleared by a person in this test).
   */
  readonly masters = new Map<string, Set<string | null>>()
  readonly discarded = new Set<string>()
  /**
   * Records in the zone when a Replace fetched it whose rows the replacing device
   * did not have: the Replace deletes them. An entry goes once that Replace is
   * done if the record is still there with no deletion pending, and when a person
   * writes the row while the record is still there.
   */
  readonly replacedAway = new Set<string>()
  /** Per replacing device, the records of `replacedAway` its running Replace noted. */
  readonly replacePending = new Map<string, Set<string>>()
  /** Whether the zone has the record now. */
  inZone: (n: string) => boolean = () => false
  readonly lostTo = new Map<string, Set<string>>()
  /** Every row that lost to one, on any device. */
  private readonly took = new Map<string, Set<string>>()
  /** Pantry items: the largest amount a person gave each. */
  private readonly given = new Map<string, number>()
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
      this.created.set(name, await cascadeParents(d, name.slice(0, i), await d.get(name.slice(0, i), name.slice(i + 1))))
    }
  }

  fold(f: Fold): void {
    this.folds++
    const loser = `${f.table}:${f.loser}`
    const winner = `${f.table}:${f.winner}`
    this.took.set(winner, (this.took.get(winner) ?? new Set<string>()).add(loser))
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
      if (n.startsWith('pantry_items:') && after.get(n)?.quantity !== before.get(n)?.quantity) {
        this.given.set(n, Math.max(this.given.get(n) ?? 0, Number(after.get(n)?.quantity ?? 0)))
      }
      this.lastWriter.set(n, d.name)
      this.lastContent.set(n, a)
      // A person's write of a row a Replace noted but did not delete (it is still in the zone, and no Replace
      // that noted it is running): from now on the row is accounted like any other.
      if (this.replacedAway.has(n) && this.inZone(n) && ![...this.replacePending.values()].some((set) => set.has(n))) this.replacedAway.delete(n)
      // A row a person moves to another parent (an override a series split moves) goes with that parent from
      // now on. If the person did not have its last version, the versions it competes with keep their parents too.
      if (a !== null && this.created.has(n)) {
        const table = n.slice(0, n.indexOf(':'))
        const parents = await cascadeParents(d, table, after.get(n) ?? null)
        for (const p of await cascadeParents(d, table, before.get(n) ?? null)) {
          if (parents.includes(p)) continue
          const byParent = this.movedAway.get(n) ?? new Map<string, Set<string>>()
          byParent.set(p, (byParent.get(p) ?? new Set<string>()).add(d.name))
          this.movedAway.set(n, byParent)
        }
        this.created.set(n, this.contested.has(n) ? [...new Set([...this.created.get(n)!, ...parents])] : parents)
      }
      // A master the person gave it: at creation, or by moving it (not an edit of a row whose master the sync set).
      const row = after.get(n)
      const was = before.get(n)
      if (row && n.startsWith('events:') && row.original_start !== null && (!was || was.recurrence_parent_id !== row.recurrence_parent_id)) {
        // The last master a person gave it; a move made without the last version competes with the earlier ones.
        const given = was && this.contested.has(n) ? (this.masters.get(n) ?? new Set<string | null>()) : new Set<string | null>()
        this.masters.set(n, given.add((row.recurrence_parent_id as string | null) ?? null))
      }
    }
  }

  /** Pantry items that hold more than people gave them and the items that lost to them, each counted once (#411). */
  tooMuch(rows: ReadonlyMap<string, Record<string, unknown>>): string[] {
    const out: string[] = []
    for (const [name, row] of rows) {
      if (!name.startsWith('pantry_items:')) continue
      const from = new Set([name])
      for (const n of from) for (const loser of this.took.get(n) ?? []) from.add(loser)
      const given = [...from].reduce((sum, n) => sum + (this.given.get(n) ?? 0), 0)
      if (Number(row.quantity ?? 0) > given) out.push(`${name} has ${String(row.quantity)}, given ${given} in ${[...from].join(', ')}`)
    }
    return out
  }

  /** Run a person's operation on `d`: rows that appear were created, rows that go were deleted by that person. Returns the rows before and after. */
  async userOp(d: SimDevice, op: () => Promise<void>): Promise<{ before: Map<string, Record<string, unknown>>; after: Map<string, Record<string, unknown>> }> {
    const quarantined = (await d.quarantine()).map((q) => q.record_name)
    const rowsBefore = await syncedRows(d)
    const pendingBefore = new Set((await d.changeLog()).map((e: { table_name: string; row_id: string }) => `${e.table_name}:${e.row_id}`))
    this.writerPending = pendingBefore
    const before = new Set(rowsBefore.keys())
    await op()
    const rowsAfter = await syncedRows(d)
    const after = new Set(rowsAfter.keys())
    await this.noteCreated(d, [...after].filter((n) => !before.has(n)))
    for (const n of after) {
      if (before.has(n)) continue
      this.createdDuringSync.get(d)?.add(n)
      this.rowsAtRequest.get(d)?.add(n)
    }
    await this.noteWrites(d, rowsBefore, rowsAfter)
    for (const q of quarantined) this.contested.add(q)
    for (const n of before) {
      if (after.has(n)) continue
      const set = this.deletedBy.get(n) ?? new Set<string>()
      set.add(d.name)
      this.deletedBy.set(n, set)
      const parents = await cascadeParents(d, n.slice(0, n.indexOf(':')), rowsBefore.get(n)!)
      // It went with this parent here: that this device had moved it away from that parent before says nothing any more.
      for (const p of parents) if (before.has(p) && !after.has(p)) this.movedAway.get(n)?.get(p)?.delete(d.name)
      if (parents.some((p) => before.has(p) && !after.has(p))) continue
      this.chosen.set(n, (this.chosen.get(n) ?? new Set<string>()).add(d.name))
      // With it goes a row that lost to it here, whose deletion waits to be sent: a person's too from now on (8.5, #411).
      for (const loser of this.took.get(n) ?? []) {
        if (await deletionPending(d, loser)) this.chosen.set(loser, (this.chosen.get(loser) ?? new Set<string>()).add(d.name))
      }
    }
    return { before: rowsBefore, after: rowsAfter }
  }

  /**
   * Run a sync (or upload) of `d`. The rows it removed (a pulled deletion's cascade), those a
   * person created during it included (#319), went with their parent: looked at when it makes a
   * request (noteRequest) and right after it, even if that parent comes back later (a Replace that has it).
   */
  async duringSync<T>(d: SimDevice, run: () => Promise<T>): Promise<T> {
    const before = await syncedNames(d)
    const outer = this.createdDuringSync.get(d)
    const during = new Set<string>()
    this.createdDuringSync.set(d, during)
    this.rowsAtRequest.set(d, new Set(before))
    try {
      return await run()
    } finally {
      this.rowsAtRequest.delete(d)
      if (outer) {
        for (const n of during) outer.add(n)
        this.createdDuringSync.set(d, outer)
      } else this.createdDuringSync.delete(d)
      const after = await syncedNames(d)
      await this.noteDeletions(d, [...before, ...during].filter((n) => !after.has(n)))
    }
  }

  /**
   * The running sync of `d` is about to make a request: the rows it removed since its last one. A sync
   * can pull twice (after a conflict or an unknownItem, as in seed 130224), and between the two pulls
   * another device's Replace can bring a deleted parent back: the first pull deletes a chore with an
   * assignment made here and never sent, the second brings the chore back as the replacing device has
   * it, without that assignment (11.2). After the sync nothing shows any more why the assignment went
   * (#312). Called before anything else happens at that request: a Replace that lands there and saves
   * the row back ends this account of it again (noteReplaceSaves). Stricter than the look after the
   * sync, the parent must right now be both:
   *   - deleted on `d` itself, since a row that went while its parent was still here did not go with it;
   *   - gone from the zone, or gone with a parent of its own that is. Why a parent was once deleted stays
   *     known after a Replace or a join brings it back (deletedBy), so without this a sync that drops a
   *     living parent and fills it in again would have the rows it lost that way excused.
   */
  async noteRequest(d: SimDevice): Promise<void> {
    const last = this.rowsAtRequest.get(d)
    if (!last) return
    const now = await syncedNames(d)
    this.rowsAtRequest.set(d, now)
    await this.noteDeletions(d, [...last].filter((n) => !now.has(n)), { onDevice: true })
  }

  /**
   * `d` joins the household again: its rows that never reached iCloud are
   * replaced; its deletions that had not been pushed come back. The rows those
   * deletions cascaded to and that it did push stay deleted, accounted when the
   * push was sent (deletedWithParent); so do those it had not pushed and that
   * never reached iCloud, accounted here.
   */
  async rejoin(d: SimDevice): Promise<void> {
    await this.noteUnsent(d)
    const rowsBefore = await syncedRows(d)
    const before = new Set(rowsBefore.keys())
    const unsentNames = new Set((await d.changeLog()).map((e) => `${e.table_name}:${e.row_id}`))
    const res = await d.engine.join(ownerZone('owner'))
    if (res.kind !== 'joined') throw new Error(`rejoin ${d.name}: ${JSON.stringify(res)}`)
    const rowsAfter = await syncedRows(d)
    const after = new Set(rowsAfter.keys())
    // A move of an override this device had not sent is dropped by the join: the master the
    // household has stands.
    for (const n of unsentNames) {
      if (!this.masters.has(n)) continue
      // As joined: the row, or the version it holds in quarantine (a stricter build).
      const held = await d.db.get<{ data: string }>('SELECT data FROM sync_quarantine WHERE record_name = ?', [n])
      const row = rowsAfter.get(n) ?? (held ? (JSON.parse(held.data) as Record<string, unknown>) : undefined)
      if (row) this.masters.get(n)!.add((row.recurrence_parent_id as string | null) ?? null)
      // Moved here to a new series that never reached iCloud, so nor did the move: back under the old series, which
      // this person sees it go with if they delete that series now (#408).
      const to = rowsBefore.get(n)?.recurrence_parent_id
      if (row && typeof to === 'string' && !this.everInCloud.has(`events:${to}`)) {
        this.movedAway.get(n)?.get(`events:${String(row.recurrence_parent_id)}`)?.delete(d.name)
      }
    }
    for (const n of before) if (!after.has(n) && !this.everInCloud.has(n)) this.discarded.add(n)
    // Rows the join did not write because their parent is gone from the zone (the orphan rule, #291).
    await this.noteDeletions(d, [...before].filter((n) => !after.has(n)))
    for (const n of after) {
      if (!before.has(n)) {
        this.deletedBy.get(n)?.delete(d.name)
        this.chosen.get(n)?.delete(d.name)
      }
      // Back in the household: a later loss of it needs an account of its own.
      this.deletedWithParent.delete(n)
    }
  }

  /**
   * The deletions `d` has not sent, of rows that never reached iCloud (the join
   * brings back the others, N2): noted when sync is turned off, while its
   * tombstones still say which parents are deleted, and again at the join.
   */
  async noteUnsent(d: SimDevice): Promise<void> {
    const unsent = await d.db.all<{ table_name: string; row_id: string }>(
      `SELECT c.table_name, c.row_id FROM change_log c
         JOIN (SELECT max(seq) AS seq FROM change_log GROUP BY table_name, row_id) last ON last.seq = c.seq
        WHERE c.op = 'D'`
    )
    await this.noteDeletions(
      d,
      unsent.map((e) => `${e.table_name}:${e.row_id}`).filter((n) => !this.everInCloud.has(n))
    )
  }

  /**
   * `d` sent deletions: each of a row whose parent is deleted on `d` right then
   * went with that parent, when that parent's deletion is accounted for itself
   * (a person deleted it, it lost a fold, ...), or comes from such a deletion
   * of its own parent that it was not meant to outlive. A parent the sync
   * deleted on `d` by mistake (#288) accounts for nothing. `onDevice`: only a parent
   * deleted on `d` itself counts, and only while the zone does not have it either (noteRequest).
   * Without it, a parent the zone has counts only while `d` has yet to send its deletion (#407).
   */
  async noteDeletions(d: SimDevice, names: readonly string[], opts: { onDevice?: boolean } = {}): Promise<void> {
    for (const n of names) {
      if (this.deletedWithParent.has(n) || !this.created.has(n)) continue
      const replaced = this.replaceParents.get(n) ?? new Set<string>()
      for (const p of [...this.created.get(n)!, ...replaced, ...(this.movedAway.get(n)?.keys() ?? [])]) {
        if ((replaced.has(p) || !this.outlives(n, p)) && (await this.deletedFor(d, p, new Set(), opts.onDevice ?? false))) {
          this.deletedWithParent.add(n)
          break
        }
      }
    }
  }

  /**
   * Whether `p` is deleted on `d` (or gone from the household: a full fetch takes a parent
   * missing from the zone for deleted, 8.4) for a reason the ledger accounts for. With `onDevice` it must
   * be deleted on `d`, and a reason of its own counts only while it is gone from the zone too: one that is
   * still there may be a living parent that was deleted once. It can still go with its own parent (a meal's
   * event, whose deletion `d` has yet to send). Without `onDevice`, a parent the zone has counts while its
   * deletion on `d` is still to go (children go first), and not once `d` only remembers a deletion the zone no
   * longer has: a Replace brought the parent back while the child's deletion was in flight, so the household
   * keeps the parent and loses the child (#407).
   */
  private async deletedFor(d: SimDevice, p: string, seen: Set<string>, onDevice: boolean): Promise<boolean> {
    if (seen.has(p) || !((await deletedOn(d, p)) || (!onDevice && !this.inZone(p)))) return false
    seen.add(p)
    const reason = (this.deletedBy.get(p)?.size ?? 0) > 0 || this.lostTo.has(p) || this.replacedAway.has(p) || this.discarded.has(p) || this.deletedWithParent.has(p)
    if (reason && (!this.inZone(p) || (!onDevice && (await deletionPending(d, p))))) return true
    const replaced = this.replaceParents.get(p) ?? new Set<string>()
    for (const q of [...(this.created.get(p) ?? []), ...replaced]) {
      if ((replaced.has(q) || !this.outlives(p, q)) && (await this.deletedFor(d, q, seen, onDevice))) return true
    }
    return false
  }

  /** Whether `n` was meant to outlive `p`: every person who deleted `p` had moved `n` away from it first. */
  outlives(n: string, p: string): boolean {
    const movers = this.movedAway.get(n)?.get(p)
    const deleters = this.deletedBy.get(p)
    return !!movers && !!deleters && deleters.size > 0 && [...deleters].every((x) => movers.has(x))
  }

  /** Overrides whose master is not the last a person gave them (#289: a stale or cleared master pushed). */
  wrongMasters(rows: ReadonlyMap<string, Record<string, unknown>>): string[] {
    const out: string[] = []
    for (const [n, row] of rows) {
      const want = this.masters.get(n)
      const got = (row.recurrence_parent_id as string | null) ?? null
      if (want && !want.has(got)) out.push(`${n} has master ${got}, people gave it ${[...want].join(', ')}`)
    }
    return out.sort()
  }

  /** Created rows that are missing from `present` with no account of why. */
  unaccounted(present: ReadonlySet<string>): string[] {
    const ok = new Set<string>(present)
    for (const [n, by] of this.chosen) if (by.size > 0) ok.add(n)
    // No other device ever had it, so no Replace could bring it back with its parent.
    for (const [n, by] of this.deletedBy) if (by.size > 0 && !this.everInCloud.has(n)) ok.add(n)
    for (const n of this.discarded) ok.add(n)
    for (const n of this.replacedAway) ok.add(n)
    for (const n of this.deletedWithParent) ok.add(n)
    for (let changed = true; changed; ) {
      changed = false
      for (const [n, parents] of this.created) {
        if (ok.has(n)) continue
        // A version a Replace saved goes with its parent even when a person had moved the row away (see noteReplaceSaves).
        // A parent a person moved it away from still takes it when someone else deleted that parent
        // concurrently (delete wins, 8.4).
        const viaParent =
          [...parents, ...(this.movedAway.get(n)?.keys() ?? [])].some((p) => !present.has(p) && ok.has(p) && !this.outlives(n, p)) ||
          [...(this.replaceParents.get(n) ?? [])].some((p) => !present.has(p) && ok.has(p))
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

/**
 * Deletions a Replace left in the log for the push (11.2 step 4, #285): a 'D'
 * for a row this device does not have and has no sync_records entry for.
 */
async function deferredDeletions(d: SimDevice): Promise<number> {
  return (await d.db.get<{ n: number }>(
    `SELECT count(*) AS n FROM change_log c WHERE c.op = 'D'
       AND NOT EXISTS (SELECT 1 FROM sync_records s WHERE s.table_name = c.table_name AND s.row_id = c.row_id)`
  ))!.n
}

/** Device b's stricter rule (an older build). */
function stricter(table: string, row: Readonly<Record<string, unknown>>): string | null {
  if (table === 'lists' && String(row.name).includes('X')) return 'stricter'
  if ((table === 'meals' || table === 'events') && /[37]$/.test(String(row.title))) return 'stricter'
  // Half the masters series splits make: their moved overrides are held here without a master (#289).
  if (table === 'events' && /^Split \d*[13579]$/.test(String(row.title))) return 'stricter'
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

interface SeedStats extends OpCounts {
  seed: number
  ops: number
  /** Photos at the end (phase 5), each with its file on every device. */
  photos?: number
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
  /** Series split "this and following". */
  splits: number
  /** Replaces chosen (Replace iCloud with this device's data), and started over after a turn-off part way. */
  replaces: number
  resumedReplaces: number
  /** Those of them that went on as a merge (#432). */
  merges: number
  /** Syncs of a Replace after which rows were held back. */
  replaceHolds: number
  /** Deletions a Replace left in the log for the push (what a held-back row may still reference, #285). */
  deferredDeletions: number
  /** Replaces with a deletion CloudKit refuses for good (#290). */
  replaceRefusals: number
  /** Batches of the ordinary push with a group of key-holding saves (#292). */
  keyGroups: number
  /** Syncs after which an override was held without its master (#289). */
  detached: number
  /** Saves of an override its device holds without its master (#289: sent with that master; a few seeds in a hundred). */
  detachedSaves: number
  /** Saves of an override sent while its device held back the save of another series master in the cloud (R2-1). */
  heldMasterOverrides: number
  /** Splits that keep the old series (#317), and those whose end reached the cloud without the new series for an accepted reason. */
  keptSplits: number
  endWithoutNewAccepted: number
  /**
   * Kept splits whose new series was then moved a day earlier, or whose old series' end was moved two weeks
   * later, while the new master was not in the cloud (#342), and those moved before a plan on their device found
   * the new master held back while the old series' end waited to go (the residual of 8.1 step 3).
   */
  movedSplits: number
  movedSplitsEarly: number
  /** Such splits whose old series a sync's plan found waiting for the new master, which it then had to remember (#350). */
  checkedWaits: number
  /** Kept splits whose end a version from another device replaced before it was sent (#408). */
  replacedEnds: number
  /** Kept splits whose old series' end a Replace kept back with their new master (#346). */
  replaceWaits: number
  /** Those of them, and those whose end landed, whose old series was not in iCloud but a link of a chain of splits (#346). */
  replaceLinks: number
  /**
   * Override edits that won over a version under another master that their device could not compare with (#347):
   * the edit took that master and was held without one (`held`), took it, here, as a row held without its master
   * (`taken`), or kept its own split made there and not in the cloud yet (`kept`).
   */
  masterHeld: number
  masterTaken: number
  masterKept: number
  /** Edits of an override whose newer version, under another master, waits in quarantine on its device (#347). */
  waitingMoveEdits: number
  /** Syncs of b after which it holds a version that is not older than its row, with a stamp that says it is (#410). */
  heldBehind: number
  /** New rows in a place that a version b holds in quarantine has left (#410). */
  placesLeft: number
  /** Single events records CloudKit refuses for good (#317). */
  refusedEvents: number
  /** Calls with a group larger than one request of the fake, which it refuses as one (#319: the group is dropped). */
  oversizedGroups: number
  /** In the converged household: meals with extra dishes or members, repeating meals, and lineage members (split_from set). Schema v11. */
  mealsWithDishesOrMembers: number
  mealSeries: number
  lineageMembers: number
  cloud: FakeCloudKit['stats']
}

/** Wrong clocks (#410): each device's is off by one of these, and b is often updated part way through the run. */
const CLOCK_ERRORS = [0, -5 * 60_000, 5 * 60_000, -3 * 3_600_000, 3 * 3_600_000, -365 * 86_400_000, 365 * 86_400_000]

async function runSeed(seed: number, ops: number, wrongClocks = false): Promise<SeedStats> {
  const r = rng(seed)
  // Drawn from a generator of its own, so that a seed without wrong clocks runs as it always did.
  const clocks = rng(seed ^ 0x410)
  const updateAt = wrongClocks && clocks.chance(0.5) ? clocks.int(ops) : -1
  const ck = new FakeCloudKit()
  ck.itemLimit = 7 // small enough that pushes get halved
  // Half the seeds send each half as a call of its own, so a later half can fail as a whole after an earlier one saved (R2-3).
  ck.separateHalves = r.chance(0.5)
  const ledger = new Ledger()
  const onFold = (f: Fold) => ledger.fold(f)
  /** The #347 outcomes, counted into the stats at the end. */
  const choices = { held: 0, taken: 0, kept: 0 }
  const onMasterChoice = (c: MasterChoice) => void choices[c.outcome]++
  // maxGroup: one request of the fake (itemLimit) on b, as MAX_GROUP is one CloudKit request. On a and c it is
  // larger, as a group of large records can be for CloudKit: the fake refuses such a group as one request
  // (limitExceeded for each), and the device sends it again without the group (#319).
  const a = await makeDevice(ck, { name: 'a', user: 'owner', scope: 'private', engine: { batchSize: 12, pageSize: 9, maxGroup: 16, onFold, onMasterChoice } })
  const b = await makeDevice(ck, {
    name: 'b',
    user: 'p2',
    scope: 'shared',
    // An older, stricter build until it is updated: refuses list names with an X, and rows of the
    // natural-key tables (meals and events by title, pantry items by quantity), so keys move and
    // collide around rows it holds in quarantine.
    engine: { batchSize: 12, pageSize: 9, maxGroup: 7, onFold, onMasterChoice, extraValidate: stricter },
  })
  // c pushes two records per batch: many batch boundaries, with other devices syncing between them (#292).
  const c = await makeDevice(ck, { name: 'c', user: 'owner', scope: 'private', engine: { batchSize: 2, pageSize: 9, maxGroup: 16, onFold, onMasterChoice } })
  // Clocks that disagree: b is ten minutes behind.
  b.clock -= 10 * 60_000
  if (wrongClocks) for (const d of [a, b, c]) d.clock += clocks.pick(CLOCK_ERRORS)
  await seedHousehold(a)
  await a.insert('events', { id: 'e1', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00' })
  await a.insert('pantry_items', { id: 'p0', household_id: 'h1', name: 'Flour', name_key: 'flour' })
  await a.insert('rewards', { id: 'rw0', household_id: 'h1', title: 'Ice cream', star_cost: 3 })
  await a.insert('recipes', { id: 'rc0', household_id: 'h1', title: 'Soup' })
  const devices = [a, b, c]
  // The device whose sync (or upload) is running, so a hook knows who sent a call.
  let syncing: SimDevice | null = null
  /** Per device whose sync is running, the records its requests carried so far (#317). */
  const sentDuring = new Map<SimDevice, Set<string>>()
  /** The devices whose running sync has sent a save request: its push has planned (before that, it only pulled, #408). */
  const pushing = new Set<SimDevice>()
  /** Runs after a sync that ended ok, with what it sent (set below, once the household exists). */
  let afterOkSync: ((d: SimDevice, sent: ReadonlySet<string>) => Promise<void>) | null = null
  /** Runs after a sync that finished a Replace (set below, #346). */
  let afterReplace: ((d: SimDevice) => Promise<void>) | null = null
  /** Before a sync: what its plan must find, read from the device as the test sees it (set below, #350). */
  let beforeSync: ((d: SimDevice) => Promise<() => Promise<void>>) | null = null
  /** After every sync, whatever its result: the kept splits whose end a received version replaced (set below, #408). */
  let afterAnySync: ((d: SimDevice) => Promise<void>) | null = null
  for (const d of devices) {
    for (const method of ['sync', 'upload'] as const) {
      const run = d[method].bind(d)
      d[method] = async () => {
        const prev = syncing
        syncing = d
        const sent = new Set<string>()
        sentDuring.set(d, sent)
        pushing.delete(d)
        const afterPlan = method === 'sync' && beforeSync ? await beforeSync(d) : null
        return ledger.duringSync(d, async () => {
          try {
            const res = await run()
            if (afterAnySync) await afterAnySync(d)
            if (res.kind === 'ok' && afterPlan) await afterPlan()
            if (res.kind === 'ok' && afterOkSync) await afterOkSync(d, sent)
            if (res.kind === 'uploaded' && afterReplace) await afterReplace(d)
            return res
          } finally {
            sentDuring.delete(d)
            syncing = prev
          }
        })
      }
    }
  }
  const zone = await setupHousehold(ck, a, [b, c])
  await ledger.noteCreated(a, (await syncedRows(a)).keys())
  await ledger.noteWrites(a, new Map(), await syncedRows(a))
  for (const n of ck.rowNames(zone)) ledger.everInCloud.add(n)

  ledger.inZone = (n) => ck.record(zone, n) !== null
  const stats: SeedStats = {
    seed,
    ops,
    syncs: 0,
    turnOffs: 0,
    rejoins: 0,
    expired: 0,
    folds: 0,
    heldBackTurnOffs: 0,
    tooLarge: 0,
    deletionPauses: 0,
    splits: 0,
    replaces: 0,
    resumedReplaces: 0,
    merges: 0,
    replaceHolds: 0,
    deferredDeletions: 0,
    replaceRefusals: 0,
    keyGroups: 0,
    detached: 0,
    detachedSaves: 0,
    heldMasterOverrides: 0,
    keptSplits: 0,
    endWithoutNewAccepted: 0,
    movedSplits: 0,
    movedSplitsEarly: 0,
    checkedWaits: 0,
    replacedEnds: 0,
    replaceWaits: 0,
    replaceLinks: 0,
    masterHeld: 0,
    masterTaken: 0,
    masterKept: 0,
    memberRestores: 0,
    rewardOps: 0,
    waitingMoveEdits: 0,
    heldBehind: 0,
    placesLeft: 0,
    refusedEvents: 0,
    oversizedGroups: 0,
    mealsWithDishesOrMembers: 0,
    mealSeries: 0,
    lineageMembers: 0,
    cloud: ck.stats,
  }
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
    await ledger.noteUnsent(d)
    await turnOffSync(d.db)
    // Turned off, the device forgets its sync state, the waits it remembered among it.
    for (const sp of keptSplits) if (sp.d === d) sp.planSawHeld = false
    off.add(d)
    stats.turnOffs++
  }
  const splitCount = async (d: SimDevice) => (await d.db.get<{ n: number }>(`SELECT count(*) AS n FROM events WHERE id LIKE 'sn-%'`))!.n
  const uploadMode = async (d: SimDevice) => (JSON.parse((await d.kv('sync.upload')) ?? 'null') as { mode: string } | null)?.mode ?? null
  /**
   * Splits that keep the old series (#317): in one operation on `d`, the old master S got an end
   * (UNTIL) and a new series N was created. After every request, S's end as `d` wrote it is in the
   * cloud only with N there (checkKeptSplits), unless for an accepted reason (acceptedEndWithoutNew).
   */
  interface KeptSplit {
    d: SimDevice
    s: string
    end: string
    n: string
    settled: boolean
    /** What the sync of `d` that put the end in the cloud has sent so far (that sync's set). */
    landedIn?: ReadonlySet<string>
    /**
     * S's stamp in the cloud when `d` gave it this end: an earlier split on `d` may have put the same end there
     * already (with its own new series), and that version is not this end landing.
     */
    endStamp: unknown
    /** The new series or the old series' end was moved after the split (moveKeptSplit, #342). */
    moved?: boolean
    /**
     * A sync of `d` that ended ok had a plan that found N held back or waiting and not in the cloud, while S's end,
     * before N's start, waited to go (planFindsHeld, when the sync started or once it held N back): `d` remembers
     * that wait until it turns sync off (#350). Decided from what the test sees on `d`, not from the waits the
     * engine writes (sync.seriesWaits).
     */
    planSawHeld?: boolean
    /** A sync's plan found S waiting for N and the test checked that `d` remembered it (counted once per split). */
    checked?: boolean
    /** Moved before a plan on `d` found N held back while S's end waited (no planSawHeld): the residual of 8.1 step 3. */
    early?: boolean
    /** S's rule and start in the cloud after the last request, null when it was not there: what a Replace's save of S changes (#346). */
    inCloud: { rule: unknown; start: unknown } | null
    /**
     * The sync of `d` (its set in sentDuring) during whose pull a person moved N or S's end: no plan of its push
     * compared the two as they were when it started (#408).
     */
    movedInPull?: ReadonlySet<string>
    /** Whether N was in the zone when `d` last fetched it: `d` then plans with N in the cloud, though another device deletes it meanwhile (#408). */
    fetchedNew?: boolean
    /** Made before the Replace that runs on `d` started, so that Replace sends S with this end, or keeps it back. */
    replacing?: boolean
  }
  const keptSplits: KeptSplit[] = []
  /** How often CloudKit refuses a kept split's new master for good: often enough that the CI seeds move well over ten such splits after their wait was found (#350). */
  const NEW_MASTER_REFUSED = 0.5
  const endWithoutNew: string[] = []
  /** The rule and start of a series as the cloud has it now, null when it is not there. */
  const cloudSeries = (name: string): KeptSplit['inCloud'] => {
    const data = ck.record(zone, name)?.fields.data
    if (typeof data !== 'string') return null
    const row = JSON.parse(data) as Record<string, unknown>
    return { rule: row.recurrence_rule, start: row.start_time }
  }
  /** Whether S in the cloud, before its end lands, has no occurrence after that end already (its rules here end by UNTIL only, #346). */
  const endedInCloud = (sp: KeptSplit): boolean => {
    if (sp.inCloud === null) return false
    const until = (rule: unknown) => /UNTIL=(\d{8}T\d{6}Z)/.exec(String(rule))?.[1] ?? null
    const there = until(sp.inCloud.rule)
    return sp.inCloud.rule === null || (there !== null && there <= until(sp.end)!)
  }
  /**
   * Whether S, not in the cloud, is a link of a chain of splits on its device: the new series of an earlier kept split
   * whose own old series is in the cloud without the end that split gave it, or is such a link itself, that end still
   * before S starts. Its Replace then keeps the whole chain back (#346); any other S that is not in the cloud goes, as
   * no device has it.
   */
  const chainLink = async (sp: KeptSplit): Promise<boolean> => {
    const start = String((await sp.d.get('events', sp.s.slice('events:'.length)))?.start_time)
    for (const q of keptSplits) {
      if (q.d !== sp.d || q.n !== sp.s || q.settled || endedInCloud(q)) continue
      const until = /UNTIL=(\d{4})(\d{2})(\d{2})T235959Z/.exec(q.end)
      if (!until || !(`${until[1]}-${until[2]}-${until[3]}T23:59:59` < start)) continue
      const old = await q.d.get('events', q.s.slice('events:'.length))
      if (old?.recurrence_rule === q.end && (q.inCloud !== null || (await chainLink(q)))) return true
    }
    return false
  }
  const noteKeptSplits = async (d: SimDevice, before: Map<string, Record<string, unknown>>, after: Map<string, Record<string, unknown>>) => {
    for (const [s, row] of after) {
      const was = before.get(s)
      const rule = row.recurrence_rule
      if (!s.startsWith('events:') || !was || typeof rule !== 'string' || rule === was.recurrence_rule || !rule.includes('UNTIL=')) continue
      for (const [n, x] of after) {
        if (!n.startsWith('events:') || before.has(n) || x.recurrence_rule === null) continue
        keptSplits.push({ d, s, end: rule, n, settled: false, endStamp: ck.record(zone, s)?.fields.stamp ?? null, inCloud: cloudSeries(s) })
        stats.keptSplits++
        // Now and then CloudKit refuses the new master for good while the rest of the split is accepted, or the
        // new member the new master names, which the new master then waits for.
        if (r.chance(NEW_MASTER_REFUSED)) {
          ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: n, op: 'save', user: d.user, times: 1_000_000 })
          stats.refusedEvents++
        } else if (typeof x.member_id === 'string' && !before.has(`members:${x.member_id}`) && r.chance(0.5)) {
          ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: `members:${x.member_id}`, op: 'save', user: d.user, times: 1_000_000 })
          stats.refusedEvents++
        }
      }
    }
  }
  /**
   * Why S's end may be in the cloud without N (a reason), or null when it may not:
   *   - N is gone: a person deleted it, a join dropped it before it was sent, a Replace deleted it;
   *   - `d`'s own Replace sent the end, and it took nothing off iCloud: S ended there no later already, or S was not
   *     there, unless it is a link of a chain of splits (chainLink) that no edit moved after the split (compared as it
   *     is then, the residual of 8.1 step 6). N held back, waiting or still to go is no reason there, nor is a move
   *     while S is in the zone (#346);
   *   - N was still to go when the end landed: the end and N went in different batches (a split
   *     that moves no override in the cloud is not sent as one group, and a group too large for one
   *     request goes one by one, 8.1 step 2), and another device pulls in between or a failure
   *     stops the push between them.
   * N held back (refused for good, or too large) is not a reason (#317): the end waits with it.
   */
  const acceptedEndWithoutNew = async (sp: KeptSplit): Promise<string | null> => {
    const nId = sp.n.slice('events:'.length)
    if (!(await sp.d.get('events', nId)) || (ledger.deletedBy.get(sp.n)?.size ?? 0) > 0 || ledger.discarded.has(sp.n) || ledger.replacedAway.has(sp.n)) return 'new master gone'
    if ((await uploadMode(sp.d)) !== null) {
      if (endedInCloud(sp)) return 'its old series ended in iCloud already'
      if (sp.inCloud !== null) return null
      if (!(await chainLink(sp))) return 'its old series is not in iCloud'
      stats.replaceLinks++
      return sp.moved ? 'moved, its old series not in iCloud' : null
    }
    // Moved before a plan on `d` found N held back or waiting while S's end waited (no planSawHeld, #350): compared as
    // it is then, the end goes (#342), the residual of 8.1 step 3.
    if (sp.early) return 'moved before its wait was remembered'
    if (!Object.keys(JSON.parse((await sp.d.kv('sync.heldBack')) ?? '{}') as Record<string, unknown>).includes(sp.n)) return 'new master still to go'
    return null
  }
  /** After every request: no split that keeps its old series has S's end in the cloud without N (#317, F5). */
  const checkKeptSplits = async () => {
    for (const sp of keptSplits) {
      if (sp.settled) continue
      const s = ck.record(zone, sp.s)?.fields
      const landed = s && typeof s.data === 'string' && String(s.stamp).endsWith(`|${sp.d.deviceId}`) && cloudSeries(sp.s)!.rule === sp.end && s.stamp !== sp.endStamp
      if (!landed) {
        sp.inCloud = cloudSeries(sp.s)
        continue
      }
      sp.settled = true
      if (ck.record(zone, sp.n)) continue
      sp.landedIn = sentDuring.get(sp.d)
      if (await acceptedEndWithoutNew(sp)) stats.endWithoutNewAccepted++
      else endWithoutNew.push(`${sp.s} ended (split on ${sp.d.name}) without its new series ${sp.n}, not in the cloud`)
    }
  }
  /**
   * After a sync of `d` that ended ok: a split whose end that sync put in the cloud without N, while N is still
   * here and pending and that sync never sent it, kept N back (held back or waiting) and let the end go. N sent
   * and refused after the end landed is the residual of 8.1 step 2, and a failure between them ends the sync
   * with an error. (A Replace never ends 'ok': checkKeptSplits judges its saves as they land.)
   */
  afterOkSync = async (d, sent) => {
    for (const sp of keptSplits) {
      if (sp.d !== d || sp.landedIn !== sent || sp.early || ck.record(zone, sp.n) || sent.has(sp.n)) continue
      const nId = sp.n.slice('events:'.length)
      if (!(await d.get('events', nId)) || !(await d.changeLog()).some((e) => e.table_name === 'events' && e.row_id === nId)) continue
      const message = `${sp.s} ended (split on ${d.name}) while its new series ${sp.n} was kept back there`
      if (!endWithoutNew.some((x) => x.startsWith(`${sp.s} ended (split on ${d.name})`))) endWithoutNew.push(message)
    }
  }
  /**
   * The end that a kept split on `d` gave S is not to land any more: `d` has no pending save of S, and its row is
   * gone, has another end, or is the version of another device (another person's split at the same day). So a version
   * of S that came from elsewhere (a Replace that brought S back as it was, a join) replaced that end before it was
   * sent, and an end `d` puts in the cloud later is another edit's, with its own new series if it is a split's (#408).
   * An end the engine dropped from its log, or sent without N, is neither: the row here still has it, saved by `d`.
   */
  const dropReplacedEnds = async (d: SimDevice) => {
    if (off.has(d) || (await uploadMode(d)) !== null) return
    for (const sp of keptSplits) {
      if (sp.d !== d || sp.settled || (await logSeq(d, sp.s, 'max')) !== null) continue
      const id = sp.s.slice('events:'.length)
      const row = await d.get('events', id)
      const known = await d.db.get<{ stamp: string }>(`SELECT stamp FROM sync_records WHERE table_name = 'events' AND row_id = ? AND deleted = 0`, [id])
      if (row && row.recurrence_rule === sp.end && !(known && !known.stamp.endsWith(`|${d.deviceId}`))) continue
      sp.settled = true
      stats.replacedEnds++
    }
  }
  afterAnySync = dropReplacedEnds
  /** Kept splits whose old series a plan found waiting for the new master, and which the device did not remember so (#350). */
  const missedWaits: string[] = []
  /** The smallest or largest seq of a row's log entries on `d`, null when it has none. */
  const logSeq = async (d: SimDevice, name: string, which: 'min' | 'max') => {
    const i = name.indexOf(':')
    return (await d.db.get<{ s: number | null }>(`SELECT ${which}(seq) AS s FROM change_log WHERE table_name = ? AND row_id = ?`, [name.slice(0, i), name.slice(i + 1)]))?.s ?? null
  }
  /**
   * Whether the plan of a push on `d` now finds N held back or waiting, as the test sees it: N is not in the cloud
   * and is held back under this build (its sync.heldBack entry is not older than its last log entry), or waits for
   * the new member it names, held back so and not in the cloud; S, with a pending save, still has the split's end,
   * before N's start (#350). `anyTimes`: a Replace of a series in the zone, which keeps S's end back wherever edits
   * moved the two since, while N starts after S does (#346).
   */
  const planFindsHeld = async (d: SimDevice, sp: KeptSplit, anyTimes = false): Promise<boolean> => {
    if (sp.d !== d || sp.settled || (sp.moved && !anyTimes) || ck.record(zone, sp.n)) return false
    const hb = JSON.parse((await d.kv('sync.heldBack')) ?? '{}') as Record<string, { seq: number; build: string }>
    const current = async (name: string) => {
      const h = hb[name]
      const last = await logSeq(d, name, 'max')
      return !!h && h.build === d.build && last !== null && h.seq >= last
    }
    const sRow = await d.get('events', sp.s.slice('events:'.length))
    const nRow = await d.get('events', sp.n.slice('events:'.length))
    if (!sRow || !nRow || sRow.recurrence_rule !== sp.end || nRow.recurrence_rule === null || (await logSeq(d, sp.s, 'max')) === null) return false
    const until = /UNTIL=(\d{4})(\d{2})(\d{2})T235959Z/.exec(sp.end)
    if (!until || !(String(nRow.start_time) > (anyTimes ? String(sRow.start_time) : `${until[1]}-${until[2]}-${until[3]}T23:59:59`))) return false
    if (await current(sp.n)) return true
    const member = typeof nRow.member_id === 'string' ? `members:${nRow.member_id}` : null
    return !!member && !ck.record(zone, member) && (await logSeq(d, sp.n, 'max')) !== null && (await current(member))
  }
  /**
   * Around each sync of `d` (not an upload): the kept splits whose old series a plan of that sync must find waiting
   * for the new master (#350). Those whose plan finds N held back or waiting when the sync starts, and those whose
   * N this sync held back (CloudKit refused it, or its new member, and the push planned again), while S's pending
   * save was there all along. After a sync that ends ok, `d` remembers that S waits for N (sync.seriesWaits), unless
   * N went meanwhile (in the cloud, or no longer a pending save of a series on `d`), S went (gone, or the pending
   * save the plan saw is not there any more), or sync was turned off. Nor does a plan find the wait when a person moved
   * either series while that sync still pulled (the residual of 8.1 step 3), or when N was in the zone as `d` fetched
   * it and another device deleted it after that: the next pull brings that deletion (#408). Which splits those are is read from what the
   * test sees on `d`, never from the waits the engine writes: a wait it failed to remember would otherwise pass for
   * the residual (moved early, below).
   */
  beforeSync = async (d) => {
    if ((await d.kv('sync.upload')) !== null || (await d.kv('sync.enabled')) !== '1') return async () => {}
    const atStart = new Set<KeptSplit>()
    for (const sp of keptSplits) if (await planFindsHeld(d, sp)) atStart.add(sp)
    const high = (await d.db.get<{ s: number | null }>('SELECT max(seq) AS s FROM change_log'))?.s ?? 0
    return async () => {
      if (off.has(d) || (await d.kv('sync.enabled')) !== '1') return
      const waits = JSON.parse((await d.kv('sync.seriesWaits')) ?? '{}') as Record<string, string[]>
      for (const sp of keptSplits) {
        if (sp.d !== d || !(atStart.has(sp) || (await planFindsHeld(d, sp)))) continue
        if (sp.fetchedNew || (sp.movedInPull !== undefined && sp.movedInPull === sentDuring.get(d))) continue
        // S's pending save that the plan saw: an entry that was there when the sync started.
        const sFirst = await logSeq(d, sp.s, 'min')
        if (sFirst === null || sFirst > high) continue
        sp.planSawHeld = true
        const nRow = await d.get('events', sp.n.slice('events:'.length))
        if (ck.record(zone, sp.n) || !nRow || nRow.recurrence_rule === null || (await logSeq(d, sp.n, 'max')) === null) continue
        if (!(await d.get('events', sp.s.slice('events:'.length)))) continue
        if (!sp.checked) stats.checkedWaits++
        sp.checked = true
        if (!(waits[sp.s] ?? []).includes(sp.n)) missedWaits.push(`${sp.s} (split on ${d.name}) not remembered as waiting for its new series ${sp.n}, held back or waiting there`)
      }
    }
  }
  /**
   * After a Replace of `d` is done: a split made before it started whose N is held back, or waits, kept S's end back
   * (had it landed, checkKeptSplits settled it), unless S took nothing off the zone (acceptedEndWithoutNew), and `d` remembers that S waits
   * for N from then on, whatever edits come before the first push (#346).
   */
  afterReplace = async (d) => {
    const waits = JSON.parse((await d.kv('sync.seriesWaits')) ?? '{}') as Record<string, string[]>
    for (const sp of keptSplits) {
      if (sp.d !== d || !sp.replacing) continue
      sp.replacing = false
      if (off.has(d) || endedInCloud(sp) || !(await planFindsHeld(d, sp, sp.inCloud !== null))) continue
      if (sp.inCloud === null) {
        // Not in the zone: kept back as a link of a chain, or waiting for another reason, which the first push compares.
        if (!(await chainLink(sp))) continue
        stats.replaceLinks++
      }
      // Remembered from now on, so an edit made before is no residual any more.
      sp.planSawHeld = true
      sp.early = false
      stats.replaceWaits++
      if (!(waits[sp.s] ?? []).includes(sp.n)) missedWaits.push(`${sp.s} (split on ${d.name}) not remembered by its Replace as waiting for its new series ${sp.n}, held back or waiting there`)
    }
  }
  /** A wall-clock time `days` later (earlier when negative). */
  const shiftWall = (wall: string, days: number) => new Date(Date.parse(`${wall}Z`) + days * 86_400_000).toISOString().slice(0, 19)
  /**
   * Now and then, after a split that keeps its old series S, while its new master N is not in the cloud: the
   * whole new series moved a day earlier (an edit of all of it: its start and its overrides' slots), so that it
   * starts before S's UNTIL, or S's end moved two weeks later, after N's start (#342). S's end must still land
   * only with N, unless the move came before a plan on `d` found N held back while S's end waited (planSawHeld,
   * #350): the residual of 8.1 step 3.
   */
  const moveKeptSplit = async (d: SimDevice) => {
    const open: { sp: KeptSplit; nRow: Record<string, unknown> }[] = []
    for (const sp of keptSplits) {
      if (sp.d !== d || sp.settled || sp.moved || ck.record(zone, sp.n)) continue
      const sRow = await d.get('events', sp.s.slice('events:'.length))
      const nRow = await d.get('events', sp.n.slice('events:'.length))
      if (!sRow || !nRow || sRow.recurrence_rule !== sp.end || nRow.recurrence_rule === null || !/UNTIL=\d{8}T235959Z/.test(sp.end)) continue
      open.push({ sp, nRow })
    }
    if (open.length === 0) return
    // Most often once a plan on `d` found N held back or waiting while S's end waited (the wait is remembered then,
    // #350), else while N is held back before such a plan, and now and then before N is held back at all.
    const held = new Set(Object.keys(JSON.parse((await d.kv('sync.heldBack')) ?? '{}') as Record<string, unknown>))
    const seen = open.filter((o) => o.sp.planSawHeld)
    const whileHeld = open.filter((o) => held.has(o.sp.n) && !o.sp.planSawHeld)
    const chosen =
      seen.length > 0 && r.chance(0.9) ? r.pick(seen) : whileHeld.length > 0 && r.chance(0.15) ? r.pick(whileHeld) : r.chance(0.1) ? r.pick(open) : null
    if (!chosen) return
    const { sp, nRow } = chosen
    sp.moved = true
    sp.early = !sp.planSawHeld
    if (syncing === d && !pushing.has(d)) sp.movedInPull = sentDuring.get(d)
    const nId = sp.n.slice('events:'.length)
    const later = r.chance(0.5)
    await ledger.userOp(d, async () => {
      if (later) {
        const end = sp.end.replace(/UNTIL=(\d{4})(\d{2})(\d{2})T235959Z/, (_, y: string, m: string, day: string) =>
          `UNTIL=${new Date(Date.UTC(Number(y), Number(m) - 1, Number(day) + 14)).toISOString().slice(0, 10).replace(/-/g, '')}T235959Z`
        )
        await d.update('events', sp.s.slice('events:'.length), { recurrence_rule: end })
        sp.end = end
        sp.endStamp = ck.record(zone, sp.s)?.fields.stamp ?? null
        return
      }
      await d.update('events', nId, {
        start_time: shiftWall(String(nRow.start_time), -1),
        ...(typeof nRow.end_time === 'string' ? { end_time: shiftWall(nRow.end_time, -1) } : {}),
      })
      for (const o of await d.db.all<{ id: string; original_start: string }>('SELECT id, original_start FROM events WHERE recurrence_parent_id = ? AND original_start IS NOT NULL ORDER BY id', [nId])) {
        await d.update('events', o.id, { original_start: shiftWall(o.original_start, -1) })
      }
    })
    stats.movedSplits++
    if (sp.early) stats.movedSplitsEarly++
  }
  /**
   * The edits of editWaitingMove by their title, with the master the editing device had for the row (its own, or the
   * one it holds the row without, sync.detached) and the master of the moved version it held in quarantine.
   */
  const waitingEdits = new Map<string, { stale: string | null; moved: string | null }>()
  /** Such edits whose first landing in the cloud put the row under that stale master, which no person gave it (#347). */
  const staleMasterPushes: string[] = []
  /**
   * Now and then, an occurrence whose newer version, under another master (a split elsewhere), waits in quarantine on
   * `d` (in practice b, whose stricter build holds the new master), edited by the person there; half the time on a
   * clock that is ahead of that version for the edit, so that the edit wins on stamps and its push must keep the
   * split's master (#347). Where that edit lands is checked by the test itself (checkWaitingEdits), not only through
   * what the engine reports.
   */
  const editWaitingMove = async (d: SimDevice, n: number) => {
    const waiting = await d.db.all<{ id: string; stamp: string; moved: string | null }>(
      `SELECT e.id, q.stamp, CASE WHEN json_valid(q.data) THEN json_extract(q.data, '$.recurrence_parent_id') END AS moved
         FROM events e JOIN sync_quarantine q ON q.table_name = 'events' AND q.row_id = e.id
        WHERE e.original_start IS NOT NULL
          AND (CASE WHEN json_valid(q.data) THEN json_extract(q.data, '$.recurrence_parent_id') END) IS NOT e.recurrence_parent_id
        ORDER BY e.id`
    )
    if (waiting.length === 0 || !r.chance(0.3)) return
    const w = r.pick(waiting)
    const ahead = r.chance(0.5) ? Date.parse(w.stamp.slice(0, w.stamp.indexOf('|'))) + 1000 + r.int(60_000) : NaN
    const title = `Waiting move edit ${n}`
    const local = await d.get('events', w.id)
    const detached = JSON.parse((await d.kv('sync.detached')) ?? '{}') as Record<string, string>
    waitingEdits.set(title, { stale: (local?.recurrence_parent_id as string | null) ?? detached[`events:${w.id}`] ?? null, moved: w.moved })
    await ledger.userOp(d, async () => {
      const clock = d.clock
      if (ahead > d.clock) d.clock = ahead
      await d.update('events', w.id, { title })
      d.clock = clock
    })
    stats.waitingMoveEdits++
  }
  /**
   * After every save request: the first time an edit of editWaitingMove lands in the cloud (the editing device's push),
   * it must not name the stale master that device had, over the moved version's master, unless a person gave the row
   * that master (#347: a device that cannot compare takes R's master), or a person deleted the moved version's master
   * (then it is known to be deleted, and the stale one holds: fuzz seed 470189).
   */
  const checkWaitingEdits = (call: FakeCall) => {
    if (call.method !== 'modifyAtomic' || waitingEdits.size === 0) return
    for (const name of call.saves ?? []) {
      const data = ck.record(zone, name)?.fields.data
      if (!name.startsWith('events:') || typeof data !== 'string') continue
      const row = JSON.parse(data) as Record<string, unknown>
      const edit = waitingEdits.get(String(row.title))
      if (!edit) continue
      waitingEdits.delete(String(row.title))
      const got = (row.recurrence_parent_id as string | null) ?? null
      const want = ledger.masters.get(name)
      // A person deleted the moved version's master: that version goes by the orphan rule, and this one stands.
      if ((ledger.deletedBy.get(`events:${edit.moved}`)?.size ?? 0) > 0) continue
      if (got === edit.stale && got !== edit.moved && want && !want.has(got)) staleMasterPushes.push(`${name} pushed under ${got}, people gave it ${[...want].join(', ')}`)
    }
  }
  const op = async (d: SimDevice, n: number) => {
    await dropReplacedEnds(d)
    const before = await splitCount(d)
    const rows = await ledger.userOp(d, () => randomOp(d, r, n, stats))
    if ((await splitCount(d)) > before) stats.splits++
    await noteKeptSplits(d, rows.before, rows.after)
    await moveKeptSplit(d)
    await editWaitingMove(d, n)
  }
  /**
   * An events record with a pending save on `d`: most of the time the new master of a split that
   * is not in the cloud yet, else another series master not in the cloud yet, else any.
   */
  const pendingEvent = async (d: SimDevice): Promise<string | null> => {
    const rows = await d.db.all<{ id: string; fresh: number }>(
      `SELECT e.id, (e.recurrence_rule IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM sync_records s WHERE s.table_name = 'events' AND s.row_id = e.id AND s.deleted = 0)) AS fresh
         FROM events e WHERE EXISTS (SELECT 1 FROM change_log c WHERE c.table_name = 'events' AND c.row_id = e.id) ORDER BY e.id`
    )
    const fresh = rows.filter((x) => x.fresh === 1)
    const splits = fresh.filter((x) => x.id.startsWith('sn-'))
    const pool = splits.length > 0 && r.chance(0.9) ? splits : fresh.length > 0 && r.chance(0.8) ? fresh : rows
    return pool.length > 0 ? `events:${r.pick(pool).id}` : null
  }

  /** An owner device that is off chooses Replace iCloud with this device's data (11.2); the scheduler runs the upload. */
  const replace = async (d: SimDevice) => {
    try {
      const on = await d.engine.turnOn()
      if (on.kind !== 'choose') throw new Error(`turnOn ${d.name}: ${JSON.stringify(on)}`)
      const res = await d.engine.replace(zone)
      if (res.kind !== 'uploading') throw new Error(`replace ${d.name}: ${JSON.stringify(res)}`)
    } catch (err) {
      // An injected fetch failure: nothing changed, the device stays off.
      if (err instanceof SyncTransportError) return
      throw err
    }
    off.delete(d)
    stats.replaces++
    for (const sp of keptSplits) if (sp.d === d) sp.replacing = true
    // Often with saves CloudKit refuses while it runs (held back on this build), and now and then
    // a deletion it refuses for good (#290: left to the ordinary push, which pauses on it).
    if (r.chance(0.5)) ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: r.pick(REFUSED), op: 'save', user: d.user, times: 1_000_000 })
    if (r.chance(0.3)) {
      ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: r.pick(REFUSED), op: 'delete', user: d.user, times: 1_000_000 })
      stats.replaceRefusals++
    }
  }
  /** The device was turned off during its own Replace: Turn on asks, and the person merges or replaces again (7.2 step 4, #432). */
  const resume = async (d: SimDevice) => {
    let on: Awaited<ReturnType<SimDevice['engine']['turnOn']>>
    try {
      on = await d.engine.turnOn()
      if (on.kind !== 'stalled' || !on.mine) throw new Error(`turnOn ${d.name}: ${JSON.stringify(on)}`)
      const merge = r.chance(0.5)
      on = await d.engine.replace(zone, { merge })
      if (merge && on.kind === 'uploading') stats.merges++
    } catch (err) {
      if (err instanceof SyncTransportError) return
      throw err
    }
    if (on.kind !== 'uploading') throw new Error(`resume ${d.name}: ${JSON.stringify(on)}`)
    off.delete(d)
    stats.resumedReplaces++
    for (const sp of keptSplits) if (sp.d === d) sp.replacing = true
  }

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
  /** The change tags in iCloud, before a call, of the records it saves. */
  const tagsBefore = new WeakMap<FakeCall, Map<string, string | undefined>>()
  /** What each device's running sync sends (checkKeptSplits, afterOkSync). */
  const noteSends = (call: FakeCall) => {
    if (call.method !== 'modifyAtomic' || !syncing) return
    tagsBefore.set(call, new Map((call.saves ?? []).map((n) => [n, ck.record(zone, n)?.changeTag])))
    pushing.add(syncing)
    const sent = sentDuring.get(syncing)
    for (const n of call.names ?? []) sent?.add(n)
  }
  ck.onBefore(async (call) => {
    if (syncing) await ledger.noteRequest(syncing)
    noteSends(call)
    if (call.method === 'modifyAtomic' && (call.largestGroup ?? 0) > ck.itemLimit) stats.oversizedGroups++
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

  /**
   * A page of a Replace's fetch of the whole zone (a device whose marker is in
   * replace mode fetches nothing else): the records in the zone whose rows the
   * replacing device does not have are deleted by it. Every page counts, since
   * other devices push between pages and the later pages carry their records.
   */
  const noteReplaceFetch = async (call: FakeCall, d: SimDevice | null) => {
    if (call.method !== 'fetchChanges' || !d || (await uploadMode(d)) !== 'replace') return
    const local = await syncedRows(d)
    const pendingHere = ledger.replacePending.get(d.name) ?? new Set<string>()
    ledger.replacePending.set(d.name, pendingHere)
    // A merge deletes only what a person deleted on the device (#432), so nothing in the zone goes because of it.
    const merges = (await readUploadMarker(d.db))?.how === 'merge'
    for (const n of merges ? [] : ck.rowNames(zone)) {
      if (local.has(n) || !(SYNC_TABLES as readonly string[]).includes(n.slice(0, n.indexOf(':')))) continue
      ledger.replacedAway.add(n)
      pendingHere.add(n)
    }
    // The Replace writes every row this device has, now or later (a row held back or waiting goes with the push):
    // one that is not as a person last wrote it (reverted, or deleted elsewhere and brought back) is the sync's write.
    const inZone = new Set(ck.rowNames(zone))
    for (const [n, row] of local) {
      ledger.syncWrote.add(n)
      // The master it writes, now or later (a held-back override goes with the push).
      if (n.startsWith('events:') && row.original_start !== null && ledger.masters.has(n)) ledger.masters.get(n)!.add((row.recurrence_parent_id as string | null) ?? null)
      const back = !inZone.has(n) && ledger.everInCloud.has(n)
      if (back || (ledger.lastContent.has(n) && ledger.lastContent.get(n) !== JSON.stringify(row))) ledger.contested.add(n)
    }
  }

  /**
   * A Replace saved rows. Each save is the sync's own write, even when the row
   * is as a person last wrote it: its stamp outranks the version in the zone, so
   * it wins over an edit another device made without having pulled it, and a row
   * it saves under a parent a person deleted elsewhere goes with that parent
   * (the orphan rule), even if that person had moved it meanwhile.
   */
  const noteReplaceSaves = async (call: FakeCall, d: SimDevice | null) => {
    if (call.method !== 'modifyAtomic' || !d || (await uploadMode(d)) !== 'replace') return
    for (const n of call.saves ?? []) {
      ledger.syncWrote.add(n)
      const data = ck.record(zone, n)?.fields.data
      if (typeof data !== 'string') continue
      // Saved again by a Replace: back in the household (N2, #287 round 2).
      ledger.deletedWithParent.delete(n)
      // The same for one that lost a key before: only a later loss accounts for it (#411). Not when CloudKit refused
      // the save, which leaves the version that was there.
      const now = ck.record(zone, n)
      if (now?.changeTag !== tagsBefore.get(call)?.get(n) && String(now?.fields.stamp).endsWith(`|${d.deviceId}`)) ledger.lostTo.delete(n)
      const saved = JSON.parse(data) as Record<string, unknown>
      if (n.startsWith('events:') && saved.original_start !== null && ledger.masters.has(n)) ledger.masters.get(n)!.add((saved.recurrence_parent_id as string | null) ?? null)
      const set = ledger.replaceParents.get(n) ?? new Set<string>()
      for (const parent of await cascadeParents(d, n.slice(0, n.indexOf(':')), JSON.parse(data) as Record<string, unknown>)) set.add(parent)
      ledger.replaceParents.set(n, set)
    }
  }

  /** What a call did, for the ledger: a Replace's fetch and saves, and the deletions a device sent. */
  const noteSent = async (call: FakeCall) => {
    // The ordinary push groups a table's key-holding saves ('keys:<table>'; a Replace's mover groups name a record).
    if (call.method === 'modifyAtomic' && call.groups?.some((g) => /^keys:[a-z_]+$/.test(g))) stats.keyGroups++
    if (call.method === 'modifyAtomic' && syncing) {
      const held = JSON.parse((await syncing.kv('sync.detached')) ?? '{}') as Record<string, string>
      stats.detachedSaves += (call.saves ?? []).filter((n) => held[n]).length
      const heldMasters = new Set<string>()
      // The ordinary push only (a first upload or a Replace sends every row it can).
      const pushing = (await uploadMode(syncing)) === null
      for (const n of pushing ? Object.keys(JSON.parse((await syncing.kv('sync.heldBack')) ?? '{}') as Record<string, unknown>) : []) {
        const id = n.startsWith('events:') ? n.slice('events:'.length) : null
        const inCloud = id && (await syncing.db.get(`SELECT 1 AS x FROM sync_records WHERE table_name = 'events' AND row_id = ? AND deleted = 0`, [id]))
        if (inCloud && (await syncing.db.get('SELECT 1 AS x FROM events WHERE id = ? AND recurrence_rule IS NOT NULL', [id]))) heldMasters.add(id)
      }
      for (const n of heldMasters.size > 0 ? (call.saves ?? []) : []) {
        if (!n.startsWith('events:')) continue
        const row = await syncing.db.get<{ recurrence_parent_id: string | null }>('SELECT recurrence_parent_id FROM events WHERE id = ?', [n.slice('events:'.length)])
        if (row?.recurrence_parent_id && !heldMasters.has(row.recurrence_parent_id)) stats.heldMasterOverrides++
      }
    }
    if (call.method === 'fetchChanges') for (const sp of keptSplits) if (sp.d === syncing) sp.fetchedNew = ck.record(zone, sp.n) !== null
    await noteReplaceFetch(call, syncing)
    await noteReplaceSaves(call, syncing)
    if (call.method === 'modifyAtomic' && syncing) {
      const saves = new Set(call.saves ?? [])
      await ledger.noteDeletions(syncing, (call.names ?? []).filter((n) => !saves.has(n) && !ck.record(zone, n)))
    }
  }
  /**
   * A Replace that is done: what it noted and did not delete (still in the zone,
   * no deletion of it pending on the replacing device, which a deferred one is) is
   * accounted no more. A record whose deletion is still pending stays noted.
   */
  const settleReplaces = async () => {
    for (const d of devices) {
      const pending = ledger.replacePending.get(d.name)
      if (!pending || (await uploadMode(d)) !== null) continue
      for (const n of [...pending]) {
        const i = n.indexOf(':')
        const last = await d.db.get<{ op: string }>('SELECT op FROM change_log WHERE table_name = ? AND row_id = ? ORDER BY seq DESC LIMIT 1', [n.slice(0, i), n.slice(i + 1)])
        if (last?.op === 'D' && ck.record(zone, n)) continue
        pending.delete(n)
        // Another Replace that noted it may still delete it.
        if (ck.record(zone, n) && ![...ledger.replacePending.values()].some((set) => set.has(n))) ledger.replacedAway.delete(n)
      }
      if (pending.size === 0) ledger.replacePending.delete(d.name)
    }
  }

  let crashArmed: string | null = null
  ck.onAfter(async (call) => {
    if (call.method === 'modifyAtomic') {
      for (const n of ck.rowNames(zone)) ledger.everInCloud.add(n)
      ledger.noteSaved((call.saves ?? []).map((n) => ({ name: n, data: ck.record(zone, n)?.fields.data })))
    }
    await noteSent(call)
    if (call.method === 'modifyAtomic') await checkKeptSplits()
    checkWaitingEdits(call)
    if (crashArmed && call.method === 'modifyAtomic' && call.user === crashArmed) {
      crashArmed = null
      throw new Error('simulated crash before the acknowledgement')
    }
  })

  /** Rows deleted for a place that the held version of one of them had left (#410). */
  const placeTaken: string[] = []
  /**
   * b holds a version in quarantine: a list's new name, or a dinner or pantry item that left its place. The device that
   * wrote it turns sync off, another deletes the row, and the first replaces iCloud with its data before b syncs again
   * (#410). Then a new row takes the place that was left. Random operations hardly ever come to this order.
   */
  const replaceHeld = async (n: number) => {
    const [x, y] = clocks.chance(0.5) ? [a, c] : [c, a]
    const kind = clocks.pick(['lists', 'meals', 'pantry_items'] as const)
    if (off.size > 0 || ck.meta(zone)?.ready !== 1) return
    const id = kind === 'lists' ? (await x.all('lists'))[0]?.id : `held-${n}`
    if (typeof id !== 'string') return
    const household = (await y.db.get<{ id: string }>('SELECT id FROM households'))!.id
    const day = (i: number) => new Date(Date.UTC(2027, 0, 1 + 2 * n + i)).toISOString().slice(0, 10)
    /** A row in the place that is left: the one that leaves it, then the new one. */
    const add = (rowId: string) =>
      ledger.userOp(y, () =>
        kind === 'meals'
          ? y.insert('meals', { id: rowId, household_id: household, date: day(0), meal_type: 'dinner', title: 'Here' })
          : y.insert('pantry_items', { id: rowId, household_id: household, name: `Here ${n}`, name_key: `here ${n}`, quantity: '1' })
      )
    if (kind !== 'lists') {
      await add(id)
      for (const d of [y, x, b]) await d.sync()
      if (!(await x.get(kind, id))) return
    }
    const held = { lists: { name: `X held ${n}` }, meals: { date: day(1), title: 'Held 3' }, pantry_items: { name: `Held ${n}`, name_key: `held ${n}`, quantity: '2' } }
    await ledger.userOp(x, () => x.update(kind, id, held[kind]))
    for (const d of [x, y, b]) await d.sync()
    if (!(await y.get(kind, id))) return
    await turnOff(x)
    await ledger.userOp(y, () => y.remove(kind, id))
    await y.sync()
    await replace(x)
    if (!off.has(x)) await x.upload()
    await settleReplaces()
    await b.sync()
    stats.heldBehind += await heldBehind(b)
    const name = `${kind}:${id}`
    if (kind === 'lists' || !(await b.quarantine()).some((q) => q.record_name === name)) return
    // A deletion CloudKit refused until now is still a person's: it goes, and takes the row that came back.
    if ((await y.changeLog()).some((e) => `${e.table_name}:${e.row_id}` === name)) return
    await add(`${id}-new`)
    for (const d of [y, b]) await d.sync()
    stats.placesLeft++
    for (const row of [name, `${name}-new`]) if (await deletedOn(b, row)) placeTaken.push(row)
  }

  for (let n = 0; n < ops; n++) {
    const d = r.pick(devices)
    const roll = r.next()
    if (wrongClocks && clocks.chance(0.02)) await replaceHeld(n)
    if (n === updateAt) b.remake({ build: '1.5', extraValidate: undefined })
    if (roll < 0.62) await op(d, n)
    else if (off.has(d)) {
      const meta = ck.meta(zone)
      if (!meta || !r.chance(0.4)) {
        // stays off for now
      } else if (meta.ready !== 1) {
        // A Replace is running or stopped: only its own device goes on (Turn on starts it over).
        if (meta.uploader === d.deviceId) await resume(d)
      }
      // More often with a split that keeps its old series still to go: the Replace sends it, or keeps it back (#346).
      else if (d.scope === 'private' && r.chance(keptSplits.some((sp) => sp.d === d && !sp.settled && !ck.record(zone, sp.n)) ? 0.8 : 0.3)) await replace(d)
      else {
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
      // A single events record CloudKit refuses for good until the app update, most often a split's
      // new master, while the rest of its split is accepted (#317).
      else if (failure < 0.26) {
        const one = await pendingEvent(d)
        if (one) {
          ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: one, op: 'save', user: d.user, times: 1_000_000 })
          stats.refusedEvents++
        }
      }
      else if (failure < 0.3) ck.inject({ method: 'fetchChanges', code: 'networkUnavailable', user: d.user })
      else if (failure < 0.35) crashArmed = d.user
      if (r.chance(0.03)) {
        ck.expireTokens(zone)
        stats.expired++
      }
      const replacing = (await uploadMode(d)) === 'replace'
      try {
        current = d
        stats.syncs++
        const res = await d.sync()
        if (res.kind === 'paused' && res.reason === 'deletion_refused') stats.deletionPauses++
        // A record CloudKit refuses for good never stops a Replace (#290): it is held back, or left to the push.
        if (replacing && res.kind === 'error' && res.code === 'invalidArguments') throw new Error(`seed ${seed}: the Replace on ${d.name} stopped on a refused record`)
      } catch (err) {
        if (!(err instanceof Error) || !err.message.startsWith('simulated crash')) throw err
      }
      crashArmed = null
      current = null
      if (replacing) {
        if (Object.keys(JSON.parse((await d.kv('sync.heldBack')) ?? '{}')).length > 0) stats.replaceHolds++
        if ((await uploadMode(d)) === null) stats.deferredDeletions += await deferredDeletions(d)
      }
      await settleReplaces()
      if (await d.kv('sync.detached')) stats.detached++
      if (d === b) stats.heldBehind += await heldBehind(b)
      // A person may edit a split's new or old series right after a sync that found the new master held back (#350).
      if (!off.has(d)) await moveKeptSplit(d)
      // Sync turned off while rows are held back: the join discards them and the rows waiting for them.
      const heldNow = JSON.parse((await d.kv('sync.heldBack')) ?? '{}') as Record<string, { code: string }>
      const held = Object.values(heldNow)
      if (held.some((h) => h.code === 'tooLarge')) stats.tooLarge++
      // More often on an owner device that holds back a kept split's new master: a Replace may follow (#346).
      const splitHeld = d.scope === 'private' && keptSplits.some((sp) => sp.d === d && !sp.settled && heldNow[sp.n])
      if (!off.has(d) && held.length > 0 && r.chance(splitHeld ? 0.6 : 0.3)) {
        stats.heldBackTurnOffs++
        await turnOff(d)
      }
    }
    d.tick(r.int(4000))
  }

  ck.clearInjections()
  ck.onAfter(async (call) => {
    if (call.method === 'modifyAtomic') {
      for (const n of ck.rowNames(zone)) ledger.everInCloud.add(n)
      ledger.noteSaved((call.saves ?? []).map((n) => ({ name: n, data: ck.record(zone, n)?.fields.data })))
    }
    await noteSent(call)
    if (call.method === 'modifyAtomic') await checkKeptSplits()
    checkWaitingEdits(call)
  })
  ck.onBefore(async (call) => {
    if (syncing) await ledger.noteRequest(syncing)
    noteSends(call)
  })
  // A Replace still running, or stopped by a turn-off: its device finishes it before the others join.
  const meta = ck.meta(zone)
  if (meta && meta.ready !== 1) {
    const u = devices.find((x) => x.deviceId === meta.uploader)!
    if (off.has(u)) await resume(u)
    const res = await u.upload()
    if (res.kind !== 'uploaded') throw new Error(`seed ${seed}: the Replace on ${u.name} did not finish: ${JSON.stringify(res)}`)
  }
  for (const d of [...off]) await ledger.rejoin(d)
  // The person shortens what was too large to send.
  for (const d of devices) {
    for (const [table, column] of HUGE_COLUMNS) {
      for (const { id } of await d.db.all<{ id: string }>(`SELECT id FROM "${table}" WHERE length("${column}") > 100000 ORDER BY id`)) {
        await ledger.userOp(d, () => d.update(table, id, { [column]: `shortened ${id}` }))
      }
    }
  }
  // Often once more, so that the update decides what b shows.
  if (wrongClocks && clocks.chance(0.7)) {
    off.clear()
    await replaceHeld(ops)
    ck.clearInjections() // those of the Replace
  }
  // Every device is updated: b's stricter rule goes, held-back records are tried again (8.1 step 3).
  b.remake({ build: '2', extraValidate: undefined })
  a.remake({ build: '2' })
  c.remake({ build: '2' })
  await syncUntilQuiet(devices, 30)
  await settleReplaces()

  expect(endWithoutNew, `seed ${seed}: an old series ended in the cloud without its new series (#317)`).toEqual([])
  expect(missedWaits, `seed ${seed}: an old series not remembered as waiting for its new series (#342, #350)`).toEqual([])
  expect(staleMasterPushes, `seed ${seed}: an edit pushed its stale master over a move it held in quarantine (#347)`).toEqual([])
  expect(placeTaken, `seed ${seed}: a row was deleted for a place that its held version, or the other row's, had left (#410)`).toEqual([])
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
  expect(ledger.tooMuch(local), `seed ${seed}: pantry amounts counted twice`).toEqual([])
  // Nothing was lost.
  expect(ledger.unaccounted(new Set(local.keys())), `seed ${seed}: rows lost (${ledger.oneDevice.join('; ')})`).toEqual([])
  // Phase 5: the files follow their rows. A cycle moves at most a few files each way, so the devices keep syncing
  // until every photo's file is on every device, and the cloud holds exactly the File records of those photos.
  const photos = ((ea.media ?? []) as Record<string, unknown>[]).map((m) => String(m.file_name))
  for (let round = 0; round < 20 && !devices.every((d) => photos.every((f) => d.hasFile('photo', f))); round++) {
    for (const d of devices) await d.sync()
  }
  for (const d of devices) {
    expect(photos.filter((f) => !d.hasFile('photo', f)), `seed ${seed}: ${d.name} lacks photo files`).toEqual([])
  }
  expect(ck.fileNames(zone), `seed ${seed}: File records`).toEqual(photos.map((f) => `file:photo:${f}`).sort())
  stats.photos = photos.length
  expect(ledger.wrongMasters(local), `seed ${seed}: overrides not under the last master a person gave them`).toEqual([])
  stats.folds = ledger.folds
  stats.masterHeld = choices.held
  stats.masterTaken = choices.taken
  stats.masterKept = choices.kept
  const meals = (ea.meals ?? []) as Record<string, unknown>[]
  const series = (ea.meal_series ?? []) as Record<string, unknown>[]
  stats.mealsWithDishesOrMembers = meals.filter((m) => m.extra_dishes !== '[]' || m.member_ids !== '[]').length
  stats.mealSeries = series.length
  stats.lineageMembers = series.filter((x) => x.split_from !== null).length
  for (const d of devices) d.db.close()
  return stats
}

describe('the no-loss check itself', () => {
  /** A ledger that knows the seed household, as runSeed starts one. */
  async function ledgerFor(ck: FakeCloudKit, d: SimDevice): Promise<Ledger> {
    const ledger = new Ledger()
    await ledger.noteCreated(d, (await syncedRows(d)).keys())
    await ledger.noteWrites(d, new Map(), await syncedRows(d))
    for (const n of ck.rowNames(ownerZone('owner'))) ledger.everInCloud.add(n)
    return ledger
  }

  it('a list deleted on a device that turns sync off before pushing comes back with the join: a later loss of its item is not excused (N2)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    const ledger = await ledgerFor(ck, ipad)
    await ledger.userOp(phone, () => phone.remove('lists', 'l1'))
    await ledger.noteUnsent(phone)
    await turnOffSync(phone.db)
    await ledger.rejoin(phone)
    await syncUntilQuiet([ipad, phone])
    const present = new Set((await syncedRows(phone)).keys())
    expect(present.has('lists:l1') && present.has('list_items:li1')).toBe(true)
    present.delete('list_items:li1')
    expect(ledger.unaccounted(present)).toEqual(['list_items:li1'])
  })

  it('an override a person moved off a master they then deleted: its loss is not excused by that master, even when another device edited it concurrently under the old one (#288)', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await d.insert('events', { id: 'O', household_id: 'h1', title: 'Far field', start_time: '2026-12-09T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-09T17:00:00' })
      },
    })
    const ledger = await ledgerFor(ck, ipad)
    await ledger.userOp(phone, async () => {
      await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      await phone.update('events', 'O', { recurrence_parent_id: 'N' })
      await phone.remove('events', 'S')
    })
    await ledger.userOp(ipad, () => ipad.update('events', 'O', { title: 'Far field (iPad)' }))
    const present = new Set((await syncedRows(phone)).keys())
    present.delete('events:O')
    expect(ledger.unaccounted(present)).toEqual(['events:O'])
  })

  // Fuzz seed 2080273 (#408).
  for (const sent of [false, true]) {
    it(`an override moved by a split ${sent ? 'that reached iCloud' : 'whose new series was held back, the move dropped by a join'}, then the old series deleted by the same person: its loss is ${sent ? 'reported' : 'accounted for'}`, async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone, zone } = await makePair(ck, {
        seed: async (d) => {
          await d.insert('events', { id: 'S', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
          await d.insert('events', { id: 'O', household_id: 'h1', title: 'Far field', start_time: '2026-12-09T18:00:00', recurrence_parent_id: 'S', original_start: '2026-12-09T17:00:00' })
        },
      })
      const ledger = await ledgerFor(ck, ipad)
      if (!sent) ck.inject({ method: 'modifyAtomic', code: 'invalidArguments', record: 'events:N', op: 'save', user: 'parent2', times: 1_000_000 })
      await ledger.userOp(phone, async () => {
        await phone.insert('events', { id: 'N', household_id: 'h1', title: 'Soccer', start_time: '2026-12-09T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
        await phone.update('events', 'O', { recurrence_parent_id: 'N' })
        await phone.update('events', 'S', { recurrence_rule: 'FREQ=WEEKLY;UNTIL=20261208T235959Z' })
      })
      expect((await phone.sync()).kind).toBe('ok')
      for (const n of ck.rowNames(zone)) ledger.everInCloud.add(n)
      await turnOffSync(phone.db)
      await ledger.rejoin(phone)
      expect((await phone.get('events', 'O'))?.recurrence_parent_id).toBe(sent ? 'N' : 'S')
      await ledger.userOp(phone, () => phone.remove('events', 'S'))
      const present = new Set((await syncedRows(phone)).keys())
      expect(present.has('events:O')).toBe(sent)
      present.delete('events:O')
      expect(ledger.unaccounted(present)).toEqual(sent ? ['events:O'] : [])
    })
  }

  // Seed 130224 (#312), for both link tables: a chore (an event) and the row that gives it to a member.
  describe.each([
    { parent: 'tasks', id: 't1', link: 'task_members', key: 'task_id' },
    { parent: 'events', id: 'e1', link: 'event_members', key: 'event_id' },
  ])('$link: the row goes with its deleted parent, which a Replace brings back within the same sync (#312)', ({ parent, id, link, key }) => {
    /** The iPad turns sync off, and the phone deletes the parent. The tablet has not heard of that. */
    async function household() {
      const ck = new FakeCloudKit()
      const zone = ownerZone('owner')
      const { ipad, phone } = await makePair(ck, {
        seed: async (d) => {
          await d.insert('events', { id: 'e1', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00' })
          await d.insert('tasks', { id: 't2', household_id: 'h1', title: 'Laundry' })
          await d.insert('task_members', { id: 'tm-kept', task_id: 't2', member_id: 'm2' })
        },
      })
      const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
      expect((await tablet.engine.join(zone)).kind).toBe('joined')
      const ledger = await ledgerFor(ck, ipad)
      ledger.inZone = (n) => ck.record(zone, n) !== null
      await turnOffSync(ipad.db)
      await ledger.userOp(phone, () => phone.remove(parent, id))
      expect((await ledger.duringSync(phone, () => phone.sync())).kind).toBe('ok')
      const replace = async () => {
        expect((await ipad.engine.replace(zone)).kind).toBe('uploading')
        expect((await ipad.upload()).kind).toBe('uploaded')
      }
      return { ck, ipad, phone, tablet, ledger, replace }
    }

    /**
     * The tablet adds a member to the parent. Its sync pulls the deletion; while its push is in flight the
     * iPad's Replace brings the parent back, and the push's conflict (on the renamed list) makes the same
     * sync pull again. `atRequest` runs before each request of the tablet's sync, as a sync that loses a row
     * by mistake would.
     */
    async function run(atRequest: (tablet: SimDevice, method: FakeCall['method']) => Promise<void> = async () => {}) {
      const { ck, ipad, phone, tablet, ledger, replace } = await household()
      await ledger.userOp(tablet, async () => {
        await tablet.insert(link, { id: 'late', [key]: id, member_id: 'm2' })
        await tablet.update('lists', 'l1', { name: 'Shops' })
      })
      let replacing = false
      let replaced = false
      ck.onBefore(async (call) => {
        if (replacing) return // the iPad's own requests
        if (!replaced) await atRequest(tablet, call.method)
        await ledger.noteRequest(tablet)
        if (replaced || call.method !== 'modifyAtomic') return
        // The deletion is pulled: the parent is gone here, and the member row with it, before it was ever sent.
        expect(await tablet.get(parent, id)).toBeNull()
        expect(await tablet.get(link, 'late')).toBeNull()
        replacing = true
        await replace()
        replacing = false
        replaced = true
      })
      expect((await ledger.duringSync(tablet, () => tablet.sync())).kind).toBe('ok')
      expect(replaced).toBe(true)
      ck.onBefore(null)
      // The same sync brought the parent back: afterwards nothing on the tablet says it was ever deleted.
      expect(await tablet.get(parent, id)).not.toBeNull()
      await syncUntilQuiet([ipad, phone, tablet])
      const present = new Set((await syncedRows(tablet)).keys())
      expect(present.has(`${parent}:${id}`)).toBe(true)
      expect(present.has(`${link}:late`)).toBe(false)
      return { ledger, present }
    }

    it('the check accounts for the row', async () => {
      const { ledger, present } = await run()
      expect(ledger.unaccounted(present)).toEqual([])
    })

    it('the check still reports the row when the sync dropped it while its parent was still on the device', async () => {
      const { ledger, present } = await run(async (tablet, method) => {
        // Before anything is pulled. The parent is gone from the zone already, but not deleted here.
        if (method === 'fetchDatabaseChanges') await tablet.db.run(`DELETE FROM ${link} WHERE id = 'late'`)
      })
      expect(ledger.unaccounted(present)).toEqual([`${link}:late`])
    })

    it('the check still reports another row that sync dropped, whose parent nobody deleted', async () => {
      const { ledger, present } = await run(async (tablet, method) => {
        if (method === 'modifyAtomic') await tablet.db.run(`DELETE FROM task_members WHERE id = 'tm-kept'`)
      })
      expect(ledger.unaccounted(present)).toEqual(['task_members:tm-kept'])
    })

    it('the check still reports the row when the sync dropped its parent for a moment, and that parent, deleted once, is back in the household', async () => {
      const { ck, ipad, phone, tablet, ledger, replace } = await household()
      // The Replace brings the parent back before the tablet adds the member: nobody deletes it again.
      await replace()
      await syncUntilQuiet([ipad, phone, tablet])
      await ledger.userOp(tablet, () => tablet.insert(link, { id: 'late', [key]: id, member_id: 'm2' }))
      const row = (await tablet.get(parent, id))!
      let step = 0
      ck.onBefore(async () => {
        step++
        if (step === 1) await tablet.db.run(`DELETE FROM ${parent} WHERE id = ?`, [id])
        await ledger.noteRequest(tablet)
        if (step !== 2) return
        // Filled in again before the next request, as it was, with nothing to send for it.
        await tablet.insert(parent, row)
        await tablet.db.run('DELETE FROM change_log WHERE table_name = ? AND row_id = ?', [parent, id])
      })
      expect((await ledger.duringSync(tablet, () => tablet.sync())).kind).toBe('ok')
      ck.onBefore(null)
      expect(step).toBeGreaterThan(2)
      await syncUntilQuiet([ipad, phone, tablet])
      const present = new Set((await syncedRows(tablet)).keys())
      expect(present.has(`${parent}:${id}`)).toBe(true)
      expect(ledger.unaccounted(present)).toEqual([`${link}:late`])
    })
  })

  // #407: the loss the check used to excuse, for each table whose rows go with a parent and may be deleted by a
  // device that did not add them. The engine does not let it happen where it can see the Replace coming
  // (followed-deletions.test.ts); what is left is a whole Replace while one request is in flight.
  describe.each([
    { parent: 'tasks', row: { id: 'P', household_id: 'h1', title: 'Laundry' }, link: 'task_members', child: { id: 'x', task_id: 'P', member_id: 'm2' } },
    { parent: 'events', row: { id: 'P', household_id: 'h1', title: 'Soccer', start_time: '2026-12-02T17:00:00' }, link: 'event_members', child: { id: 'x', event_id: 'P', member_id: 'm2' } },
    { parent: 'lists', row: { id: 'P', household_id: 'h1', name: 'Hardware' }, link: 'list_items', child: { id: 'x', list_id: 'P', text: 'Nails' } },
  ])('$link: a row in iCloud goes with its deleted parent, its deletion in flight (#407)', ({ parent, row, link, child }) => {
    /**
     * The phone deletes the parent while the tablet and the iPad still have it and the row, which the phone has
     * not heard of; the iPad turns sync off. The tablet then syncs, noted as the fuzz notes a sync: it pulls the
     * parent's deletion and sends the row's, and `inFlight` runs before that request lands.
     */
    async function run(inFlight: (h: { replace: () => Promise<void> }) => Promise<void>) {
      const ck = new FakeCloudKit()
      const zone = ownerZone('owner')
      const { ipad, phone } = await makePair(ck, { seed: (d) => d.insert(parent, row) })
      const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
      expect((await tablet.engine.join(zone)).kind).toBe('joined')
      const ledger = await ledgerFor(ck, ipad)
      const x = `${link}:x`
      ledger.inZone = (n) => ck.record(zone, n) !== null
      await ledger.userOp(phone, () => phone.remove(parent, 'P'))
      let added = false
      ck.onBefore(async (call) => {
        if (added || call.method !== 'modifyAtomic') return
        added = true
        await ledger.userOp(tablet, () => tablet.insert(link, child))
        expect((await tablet.sync()).kind).toBe('ok')
        ledger.everInCloud.add(x)
        expect((await ipad.sync()).kind).toBe('ok')
        await turnOffSync(ipad.db)
      })
      expect((await ledger.duringSync(phone, () => phone.sync())).kind).toBe('ok')
      expect(ledger.inZone(x) && !ledger.inZone(`${parent}:P`)).toBe(true)

      const replace = async () => {
        expect((await ipad.engine.replace(zone)).kind).toBe('uploading')
        expect((await ipad.upload()).kind).toBe('uploaded')
        // Saved again by a Replace: back in the household, as the fuzz notes it.
        ledger.deletedWithParent.delete(x)
      }
      let nested = false
      let sent = 0
      ck.onBefore(async (call) => {
        if (nested) return
        await ledger.noteRequest(tablet)
        if (call.method !== 'modifyAtomic') return
        expect(call.names).toEqual([x])
        sent++
        nested = true
        await inFlight({ replace })
        nested = false
      })
      ck.onAfter(async (call) => {
        if (!nested && call.method === 'modifyAtomic') await ledger.noteDeletions(tablet, (call.names ?? []).filter((n) => !ledger.inZone(n)))
      })
      expect((await ledger.duringSync(tablet, () => tablet.sync())).kind).toBe('ok')
      ck.onBefore(null)
      ck.onAfter(null)
      expect(sent).toBe(1)
      return { ck, ipad, phone, tablet, ledger, replace, x }
    }

    it('the check accounts for the row while its parent stays deleted', async () => {
      const { phone, tablet, ledger, x } = await run(async () => undefined)
      await syncUntilQuiet([phone, tablet])
      const present = new Set((await syncedRows(tablet)).keys())
      expect(present.has(x) || present.has(`${parent}:P`)).toBe(false)
      expect(ledger.unaccounted(present)).toEqual([])
    })

    it('the check reports the row when a whole Replace, which brought both back, landed while the request was in flight', async () => {
      const { ipad, phone, tablet, ledger, x } = await run(({ replace }) => replace())
      await syncUntilQuiet([ipad, phone, tablet])
      const present = new Set((await syncedRows(tablet)).keys())
      // The residual of 8.4: CloudKit deletes whatever version it has. The check must not excuse it.
      expect(present.has(`${parent}:P`)).toBe(true)
      expect(present.has(x)).toBe(false)
      expect(ledger.unaccounted(present)).toEqual([x])
    })

    it('a Replace after the request brings the row back: nothing is lost', async () => {
      const { ipad, phone, tablet, ledger, replace, x } = await run(async () => undefined)
      await replace()
      await syncUntilQuiet([ipad, phone, tablet])
      const present = new Set((await syncedRows(tablet)).keys())
      expect(present.has(x) && present.has(`${parent}:P`)).toBe(true)
      expect(ledger.unaccounted(present)).toEqual([])
    })
  })

  // #407: a person who deletes a dinner chose that, not the loss of its event's member once a Replace has brought the
  // dinner back. The check used to accept that member as deleted by them for good.
  describe('a person deletes a dinner whose event has a member, and another device deletes the dinner too (#407)', () => {
    const M = 'meals:M'
    const E = 'events:E'
    const X = 'event_members:x'
    /** The tablet's person does each of `ops`; the other device's deletion of the dinner arrives while the tablet's push fails, and with `replace` the iPad then replaces the household. */
    async function run(ops: ((tablet: SimDevice) => Promise<void>)[], opts: { replace: boolean }) {
      const ck = new FakeCloudKit()
      const zone = ownerZone('owner')
      const { ipad, phone } = await makePair(ck, {
        seed: async (d) => {
          await d.insert('meals', { id: 'M', household_id: 'h1', date: '2026-12-02', meal_type: 'dinner', title: 'Soup' })
          await d.insert('events', { id: 'E', household_id: 'h1', title: 'Soup', start_time: '2026-12-02T17:00:00', meal_id: 'M' })
          await d.insert('event_members', { id: 'x', event_id: 'E', member_id: 'm2' })
        },
      })
      const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
      expect((await tablet.engine.join(zone)).kind).toBe('joined')
      const ledger = await ledgerFor(ck, ipad)
      ledger.inZone = (n) => ck.record(zone, n) !== null
      await turnOffSync(ipad.db)
      for (const op of ops) await ledger.userOp(tablet, () => op(tablet))
      for (const n of [E, M]) ck.remove(zone, n)
      ck.inject({ method: 'modifyAtomic', code: 'networkUnavailable', user: 'owner' })
      expect((await ledger.duringSync(tablet, () => tablet.sync())).kind).toBe('error')
      if (opts.replace) {
        expect((await ipad.engine.replace(zone)).kind).toBe('uploading')
        expect((await ipad.upload()).kind).toBe('uploaded')
      }
      ck.onBefore(async () => ledger.noteRequest(tablet))
      ck.onAfter(async (call) => {
        if (call.method === 'modifyAtomic') await ledger.noteDeletions(tablet, (call.names ?? []).filter((n) => !ledger.inZone(n)))
      })
      expect((await ledger.duringSync(tablet, () => tablet.sync())).kind).toBe('ok')
      ck.onBefore(null)
      ck.onAfter(null)
      await syncUntilQuiet(opts.replace ? [ipad, phone, tablet] : [phone, tablet])
      return { ledger, present: new Set((await syncedRows(tablet)).keys()) }
    }

    it('the check accounts for all of it while the dinner stays deleted', async () => {
      const { ledger, present } = await run([(d) => d.remove('meals', 'M')], { replace: false })
      expect([M, E, X].filter((n) => present.has(n))).toEqual([])
      expect(ledger.unaccounted(present)).toEqual([])
    })

    it('the check reports whatever is missing once a Replace has brought the dinner back', async () => {
      const { ledger, present } = await run([(d) => d.remove('meals', 'M')], { replace: true })
      expect(ledger.unaccounted(present)).toEqual([])
      expect([M, E, X].filter((n) => present.has(n))).toEqual([M, E, X])
      present.delete(X)
      expect(ledger.unaccounted(present)).toEqual([X])
      present.delete(E)
      expect(ledger.unaccounted(present)).toEqual([X, E].sort())
    })

    it('the check accepts, after a Replace too, a member the person had removed themselves', async () => {
      const { ledger, present } = await run([(d) => d.remove('event_members', 'x')], { replace: true })
      expect(present.has(M) && present.has(E)).toBe(true)
      expect(present.has(X)).toBe(false)
      expect(ledger.unaccounted(present)).toEqual([])
    })

    it('the check accepts, after a Replace too, a member that never reached iCloud and went with the dinner', async () => {
      const { ledger, present } = await run(
        [(d) => d.insert('event_members', { id: 'late', event_id: 'E', member_id: 'm1' }), (d) => d.remove('meals', 'M')],
        { replace: true }
      )
      expect([M, E, X, 'event_members:late'].filter((n) => present.has(n))).toEqual([M, E, X])
      expect(ledger.unaccounted(present)).toEqual([])
    })

    it('the check reports a member the person had removed, once a join has brought it back before that was sent', async () => {
      const ck = new FakeCloudKit()
      const { ipad, phone } = await makePair(ck, {
        seed: async (d) => {
          await d.insert('events', { id: 'E', household_id: 'h1', title: 'Soup', start_time: '2026-12-02T17:00:00' })
          await d.insert('event_members', { id: 'x', event_id: 'E', member_id: 'm2' })
        },
      })
      const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
      expect((await tablet.engine.join(ownerZone('owner'))).kind).toBe('joined')
      const ledger = await ledgerFor(ck, ipad)
      await ledger.userOp(tablet, () => tablet.remove('event_members', 'x'))
      const without = new Set((await syncedRows(tablet)).keys())
      expect(without.has(X)).toBe(false)
      expect(ledger.unaccounted(without)).toEqual([])
      await turnOffSync(tablet.db)
      await ledger.rejoin(tablet)
      await syncUntilQuiet([ipad, phone, tablet])
      const present = new Set((await syncedRows(tablet)).keys())
      expect(present.has(X)).toBe(true)
      expect(ledger.unaccounted(present)).toEqual([])
      present.delete(X)
      expect(ledger.unaccounted(present)).toEqual([X])
    })
  })
})

/** "1-20,40" to [1, ..., 20, 40]. */
function parseSeeds(spec: string): number[] {
  return spec.split(',').flatMap((part) => {
    const [from, to] = part.split('-').map(Number)
    return to === undefined ? [from] : Array.from({ length: to - from + 1 }, (_, i) => from + i)
  })
}

// Seeds 30, 46 and 56 choose between two masters that both hold (#408), which 1 to 20 do twice only. Seed 31 counts
// the amount of a merged pantry item twice when its save goes ahead of the other item's deletion (#411, #413).
// 432271 joins while a dinner moves (#425).
const SEEDS = parseSeeds(process.env.SYNC_FUZZ_SEEDS || '1-20,30,31,46,56,432271')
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
    expect(total((s) => s.splits)).toBeGreaterThan(0)
    // Phase 5: the file checks are live only if photos were made (an addPhoto failing inside randomOp would hide them).
    expect(total((s) => s.photos ?? 0)).toBeGreaterThan(0)
    expect(total((s) => s.replaces)).toBeGreaterThan(0)
    expect(total((s) => s.replaceHolds)).toBeGreaterThan(0)
    expect(total((s) => s.replaceRefusals)).toBeGreaterThan(0)
    expect(total((s) => s.keyGroups)).toBeGreaterThan(0)
    expect(total((s) => s.detached)).toBeGreaterThan(0)
    expect(total((s) => s.heldMasterOverrides)).toBeGreaterThan(0)
    expect(total((s) => s.keptSplits)).toBeGreaterThan(0)
    // The moved splits are judged by what the test saw (planSawHeld, #350): the CI seeds give at least ten of each.
    const atLeast = SEEDS.length >= 20 ? 10 : 1
    expect(total((s) => s.movedSplits - s.movedSplitsEarly)).toBeGreaterThanOrEqual(atLeast)
    expect(total((s) => s.movedSplitsEarly)).toBeGreaterThanOrEqual(atLeast)
    expect(total((s) => s.checkedWaits)).toBeGreaterThanOrEqual(atLeast)
    // Replaces that kept a split's end back with its new master (#346).
    expect(total((s) => s.replaceWaits)).toBeGreaterThan(0)
    // A stricter build's edit of an override whose moved version waits there in quarantine, winning on stamps (#347).
    expect(total((s) => s.waitingMoveEdits)).toBeGreaterThan(0)
    expect(total((s) => s.masterHeld + s.masterTaken + s.masterKept)).toBeGreaterThan(0)
    // The default operation (r.int(34) reaches it): a removed member brought back, rewards added or deleted.
    expect(total((s) => s.memberRestores)).toBeGreaterThan(0)
    expect(total((s) => s.rewardOps)).toBeGreaterThan(0)
    expect(total((s) => s.refusedEvents)).toBeGreaterThan(0)
    expect(total((s) => s.oversizedGroups)).toBeGreaterThan(0)
    expect(total((s) => s.mealsWithDishesOrMembers)).toBeGreaterThan(0)
    expect(total((s) => s.mealSeries)).toBeGreaterThan(0)
    expect(total((s) => s.lineageMembers)).toBeGreaterThan(0)
  })
})

// Without the change tags of #410: with stamps in the recheck, seeds 40 and 87 end with b showing something else than
// the others; with stamps in the rule for places, seeds 1, 3, 10, 14 and 28 delete a dinner or a pantry item.
const CLOCK_SEEDS = parseSeeds(process.env.SYNC_FUZZ_CLOCK_SEEDS || '1-4,10,14,28,40,87')

describe('the same with clocks that are wrong by minutes, hours or a year, and an update part way (#410)', () => {
  const held: number[] = []
  const places: number[] = []
  for (const seed of CLOCK_SEEDS) {
    it(`seed ${seed}`, async () => {
      const stats = await runSeed(seed, OPS, true)
      held.push(stats.heldBehind)
      places.push(stats.placesLeft)
    }, 120_000)
  }

  it('the seeds held a version whose stamp says it is older than the row here, though it is not', () => {
    if (process.env.SYNC_FUZZ_CLOCK_SEEDS) console.log(`heldBehind ${JSON.stringify(held)} placesLeft ${JSON.stringify(places)}`)
    expect(held.length).toBe(CLOCK_SEEDS.length)
    expect(held.filter((n) => n > 0).length).toBeGreaterThan(0)
    expect(places.filter((n) => n > 0).length).toBeGreaterThan(0)
  })
})
