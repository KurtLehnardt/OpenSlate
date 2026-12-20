import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { subscribe } from '../bus'
import type { Driver } from '../driver'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import { decodeAssigned, memberSetFromInput, normaliseMemberIds } from './assignees'
import { createRepos } from './index'
import type { Repos } from './types'

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'Pacific/Auckland');
    INSERT INTO members (id, household_id, name, color, sort_order) VALUES
      ('ann', 'h1', 'Ann', '#f00', 0), ('bo', 'h1', 'Bo', '#0f0', 1), ('cy', 'h1', 'Cy', '#00f', 2);
  `)
  repos = createRepos(db)
})
afterEach(() => db.close())

const joinRows = (table: 'event_members' | 'task_members') =>
  db.all<{ id: string; p: string; m: string }>(
    `SELECT id, ${table === 'event_members' ? 'event_id' : 'task_id'} AS p, member_id AS m FROM ${table} ORDER BY p, m`
  )

/** A driver that counts the statements run through it. */
function counting(d: Driver): { driver: Driver; reads: () => number } {
  let n = 0
  const wrap = (x: Driver): Driver => ({
    ...x,
    all: (sql, params) => {
      n++
      return x.all(sql, params)
    },
    get: (sql, params) => {
      n++
      return x.get(sql, params)
    },
    // Reads inside a transaction count too.
    tx: (fn) => x.tx((t) => fn(wrap(t))),
  })
  return { driver: wrap(d), reads: () => n }
}

const event = (extra: Record<string, unknown> = {}) =>
  repos.events.create({ household_id: 'h1', title: 'Soccer', start_time: '2026-12-01T17:00:00', ...extra })
const task = (extra: Record<string, unknown> = {}) => repos.tasks.create({ household_id: 'h1', title: 'Dishes', ...extra })

describe('pure helpers', () => {
  it('normaliseMemberIds keeps order, drops repeats and rejects anything else', () => {
    expect(normaliseMemberIds(['b', 'a', 'b'])).toEqual(['b', 'a'])
    expect(normaliseMemberIds([])).toEqual([])
    expect(() => normaliseMemberIds('a')).toThrow(/array/)
    expect(() => normaliseMemberIds(['a', ''])).toThrow(/member ids/)
    expect(() => normaliseMemberIds([1])).toThrow(/member ids/)
  })

  it('memberSetFromInput: memberIds wins, an unchanged legacy value keeps the set, any other replaces it', () => {
    expect(memberSetFromInput({ memberIds: ['a', 'b'] }, 'z', 'a')).toEqual(['a', 'b'])
    expect(memberSetFromInput({}, undefined, 'a')).toBeUndefined()
    expect(memberSetFromInput({}, 'a', 'a')).toBeUndefined()
    expect(memberSetFromInput({}, null, null)).toBeUndefined()
    expect(memberSetFromInput({}, 'b', 'a')).toEqual(['b'])
    expect(memberSetFromInput({}, null, 'a')).toEqual([])
    // create: no current row
    expect(memberSetFromInput({}, 'a', undefined)).toEqual(['a'])
    expect(memberSetFromInput({}, null, undefined)).toEqual([])
    expect(memberSetFromInput({ memberIds: null }, 'a', undefined)).toEqual(['a'])
  })

  it('decodeAssigned orders primary first, then sort_order, then id, and falls back to the legacy member', () => {
    const json = JSON.stringify([
      { id: 'c', name: 'C', color: '#3', sort_order: 2, primary: 0 },
      { id: 'b', name: 'B', color: '#2', sort_order: 1, primary: 1 },
      { id: 'a', name: 'A', color: '#1', sort_order: 1, primary: 0 },
    ])
    expect(decodeAssigned(json, 'b').map((m) => m.id)).toEqual(['b', 'a', 'c'])
    expect(decodeAssigned('[]', 'x', { id: 'x', name: 'X', color: '#9' })).toEqual([{ id: 'x', name: 'X', color: '#9' }])
    expect(decodeAssigned('[]', null)).toEqual([])
    expect(decodeAssigned('not json', null)).toEqual([])
  })
})

describe('events with several members', () => {
  it('create with memberIds writes the set, makes the first the primary and returns them primary first', async () => {
    const e = await event({ memberIds: ['bo', 'ann', 'bo'] })
    expect(e.member_id).toBe('bo')
    expect(e.memberIds).toEqual(['bo', 'ann'])
    expect((await joinRows('event_members')).map((r) => r.m)).toEqual(['ann', 'bo'])
    expect(await repos.events.get(e.id)).toEqual(e)
  })

  it('memberIds wins over a member_id passed alongside', async () => {
    const e = await event({ memberIds: ['cy'], member_id: 'ann' })
    expect(e).toMatchObject({ member_id: 'cy', memberIds: ['cy'] })
  })

  it('a legacy create with only member_id still gets its join row; no member means no rows', async () => {
    const e = await event({ member_id: 'ann' })
    expect(e.memberIds).toEqual(['ann'])
    const none = await event()
    expect(none).toMatchObject({ member_id: null, memberIds: [] })
    expect(await joinRows('event_members')).toEqual([{ id: expect.any(String), p: e.id, m: 'ann' }])
  })

  it('update replaces the set, keeps the ids of rows that stay, and moves the primary', async () => {
    const e = await event({ memberIds: ['ann', 'bo'] })
    const annRow = (await joinRows('event_members')).find((r) => r.m === 'ann')!
    const u = await repos.events.update(e.id, { title: 'Football', memberIds: ['cy', 'ann'] })
    expect(u).toMatchObject({ title: 'Football', member_id: 'cy', memberIds: ['cy', 'ann'] })
    const rows = await joinRows('event_members')
    expect(rows.map((r) => r.m)).toEqual(['ann', 'cy'])
    expect(rows.find((r) => r.m === 'ann')!.id).toBe(annRow.id)
  })

  it('a legacy member_id patch: unchanged keeps every member, a new one replaces the set, null clears it', async () => {
    const e = await event({ memberIds: ['ann', 'bo'] })
    expect((await repos.events.update(e.id, { member_id: 'ann', title: 'Same member' }))!.memberIds).toEqual(['ann', 'bo'])
    expect((await repos.events.update(e.id, { member_id: 'cy' }))!).toMatchObject({ member_id: 'cy', memberIds: ['cy'] })
    expect((await repos.events.update(e.id, { member_id: null }))!).toMatchObject({ member_id: null, memberIds: [] })
    expect(await joinRows('event_members')).toEqual([])
  })

  it('setMembers replaces the set; [] clears both; unknown event gives null', async () => {
    const e = await event({ memberIds: ['ann'] })
    expect(await repos.events.setMembers(e.id, ['bo', 'cy'])).toMatchObject({ member_id: 'bo', memberIds: ['bo', 'cy'] })
    expect(await repos.events.setMembers(e.id, [])).toMatchObject({ member_id: null, memberIds: [] })
    expect(await repos.events.setMembers('nope', ['ann'])).toBeNull()
  })

  it('rejects a member of another household or an unknown member, and changes nothing', async () => {
    const e = await event({ memberIds: ['ann'] })
    // The schema has one household, so an "other household" member can only be simulated with a dangling id.
    await expect(repos.events.setMembers(e.id, ['ann', 'ghost'])).rejects.toThrow(/household/)
    await expect(repos.events.update(e.id, { title: 'changed', memberIds: ['ghost'] })).rejects.toThrow(/household/)
    // create writes the primary in the INSERT, so an unknown id fails the foreign key first.
    await expect(event({ title: 'New', memberIds: ['ghost'] })).rejects.toThrow(/household|FOREIGN KEY/)
    expect(await repos.events.get(e.id)).toMatchObject({ title: 'Soccer', member_id: 'ann', memberIds: ['ann'] })
    expect((await repos.events.list('h1')).map((x) => x.title)).toEqual(['Soccer'])
  })

  it('rejects malformed memberIds before writing anything', async () => {
    await expect(event({ memberIds: 'ann' })).rejects.toThrow(/array/)
    expect(await repos.events.list('h1')).toEqual([])
  })

  it('list carries every member and filters by member, in one query', async () => {
    const a = await event({ title: 'A', memberIds: ['ann', 'bo'] })
    const b = await event({ title: 'B', memberIds: ['bo'] })
    const c = await event({ title: 'C' })
    const { driver, reads } = counting(db)
    const r = createRepos(driver)
    const all = await r.events.list('h1')
    expect(reads()).toBe(1)
    expect(Object.fromEntries(all.map((e) => [e.title, e.memberIds]))).toEqual({ A: ['ann', 'bo'], B: ['bo'], C: [] })
    expect((await r.events.list('h1', { memberId: 'bo' })).map((e) => e.id).sort()).toEqual([a.id, b.id].sort())
    expect((await r.events.list('h1', { memberId: 'ann' })).map((e) => e.id)).toEqual([a.id])
    expect((await r.events.list('h1', { memberId: 'cy' })).map((e) => e.id)).toEqual([])
    expect(c.memberIds).toEqual([])
  })

  it('listRange views carry members with names and colors (primary first), in one query', async () => {
    await event({ memberIds: ['cy', 'ann'] })
    const { driver, reads } = counting(db)
    const [v] = await createRepos(driver).events.listRange('h1', '2026-12-01T00:00:00', '2026-12-02T00:00:00')
    expect(reads()).toBe(1)
    expect(v.member).toEqual({ id: 'cy', name: 'Cy', color: '#00f' })
    expect(v.memberIds).toEqual(['cy', 'ann'])
    expect(v.members).toEqual([
      { id: 'cy', name: 'Cy', color: '#00f' },
      { id: 'ann', name: 'Ann', color: '#f00' },
    ])
  })

  it('deleting the primary member keeps the others (legacy column nulls, join rows cascade)', async () => {
    const e = await event({ memberIds: ['ann', 'bo'] })
    await repos.members.remove('ann')
    expect(await repos.events.get(e.id)).toMatchObject({ member_id: null, memberIds: ['bo'] })
  })

  it('deleting the event removes its member rows; overrides of a series list their members', async () => {
    const master = await event({ recurrence_rule: 'FREQ=WEEKLY', memberIds: ['ann', 'bo'] })
    const o = await event({ recurrence_parent_id: master.id, original_start: '2026-12-08T17:00:00', start_time: '2026-12-08T18:00:00', memberIds: ['bo'] })
    expect((await repos.events.listSeriesOverrides(master.id)).map((x) => [x.id, x.memberIds])).toEqual([[o.id, ['bo']]])
    expect(await repos.events.remove(master.id)).toBe(true)
    expect(await joinRows('event_members')).toEqual([])
  })

  it('emits events and event_members only when the set changed', async () => {
    const flush = () => new Promise((r) => setTimeout(r, 5))
    const e = await event({ memberIds: ['ann'] })
    await flush()
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    try {
      await repos.events.setMembers(e.id, ['ann'])
      await flush()
      expect(seen).toEqual([])
      await repos.events.setMembers(e.id, ['ann', 'bo'])
      await flush()
      expect(seen.sort()).toEqual(['event_members', 'events'])
    } finally {
      off()
    }
  })

  it('a re-save with the same set logs nothing to change_log', async () => {
    const e = await event({ memberIds: ['ann', 'bo'] })
    await db.run('DELETE FROM change_log')
    await repos.events.setMembers(e.id, ['ann', 'bo'])
    await repos.events.update(e.id, { memberIds: ['ann', 'bo'] })
    expect(await db.all('SELECT * FROM change_log')).toEqual([])
    await repos.events.setMembers(e.id, ['bo'])
    expect(await db.all('SELECT table_name, op FROM change_log ORDER BY seq')).toEqual([
      { table_name: 'event_members', op: 'D' },
      { table_name: 'events', op: 'U' },
    ])
  })
})

describe('tasks with several members', () => {
  it('create, update, setMembers and the legacy column stay in sync', async () => {
    const t = await task({ memberIds: ['bo', 'ann'] })
    expect(t).toMatchObject({ assigned_member_id: 'bo', memberIds: ['bo', 'ann'] })
    expect(await repos.tasks.get(t.id)).toEqual(t)
    expect(await repos.tasks.update(t.id, { memberIds: ['cy'] })).toMatchObject({ assigned_member_id: 'cy', memberIds: ['cy'] })
    expect(await repos.tasks.update(t.id, { assigned_member_id: 'cy', title: 'Dishes!' })).toMatchObject({ title: 'Dishes!', memberIds: ['cy'] })
    expect(await repos.tasks.update(t.id, { assigned_member_id: 'ann' })).toMatchObject({ assigned_member_id: 'ann', memberIds: ['ann'] })
    expect(await repos.tasks.setMembers(t.id, [])).toMatchObject({ assigned_member_id: null, memberIds: [] })
    expect(await repos.tasks.setMembers('nope', [])).toBeNull()
    expect(await repos.tasks.update('nope', { memberIds: ['ann'] })).toBeNull()
  })

  it('a legacy create with only assigned_member_id gets its join row', async () => {
    const t = await task({ assigned_member_id: 'ann' })
    expect(t.memberIds).toEqual(['ann'])
    expect((await joinRows('task_members')).map((r) => [r.p, r.m])).toEqual([[t.id, 'ann']])
  })

  it('list and listWithCompletions carry members, filter by member, and stay two queries', async () => {
    const a = await task({ title: 'A', memberIds: ['ann', 'bo'] })
    const b = await task({ title: 'B', memberIds: ['bo'] })
    await task({ title: 'C' })
    await repos.tasks.complete(a.id, 'ann')
    await repos.tasks.complete(a.id, 'bo')
    const { driver, reads } = counting(db)
    const r = createRepos(driver)
    const withC = await r.tasks.listWithCompletions('h1')
    // The tasks, then their completions: two queries, however many tasks.
    expect(reads()).toBe(2)
    const byTitle = Object.fromEntries(withC.map((x) => [x.title, x]))
    expect(byTitle.A).toMatchObject({ memberIds: ['ann', 'bo'] })
    expect(byTitle.A.completions).toHaveLength(2)
    expect(byTitle.C).toMatchObject({ memberIds: [], completions: [] })
    expect((await r.tasks.listWithCompletions('h1', { memberId: 'bo', completionsSinceIso: '2000-01-01T00:00:00.000Z' })).map((x) => x.id).sort()).toEqual(
      [a.id, b.id].sort()
    )
    expect((await r.tasks.list('h1', { memberId: 'ann' })).map((x) => x.id)).toEqual([a.id])
    expect(Object.fromEntries((await r.tasks.list('h1')).map((x) => [x.title, x.memberIds]))).toEqual({ A: ['ann', 'bo'], B: ['bo'], C: [] })
  })

  it('rejects an unknown member and rolls the create back', async () => {
    await expect(task({ memberIds: ['ann', 'ghost'] })).rejects.toThrow(/household/)
    expect(await repos.tasks.list('h1')).toEqual([])
  })

  it('removing a task removes its member rows and keeps its completions', async () => {
    const t = await task({ memberIds: ['ann', 'bo'] })
    const c = await repos.tasks.complete(t.id, 'ann')
    await repos.tasks.remove(t.id)
    expect(await joinRows('task_members')).toEqual([])
    expect(await db.get('SELECT task_id FROM task_completions WHERE id = ?', [c.id])).toEqual({ task_id: null })
  })
})

describe('reconciling the legacy column (an app build from before v4 edited it)', () => {
  /** What a pre-v4 build does: it only knows the legacy column. */
  const oldBuildSets = (table: 'events' | 'tasks', id: string, memberId: string | null) =>
    db.run(`UPDATE ${table} SET ${table === 'events' ? 'member_id' : 'assigned_member_id'} = ? WHERE id = ?`, [memberId, id])

  it("critic's scenario: the old build reassigns, the new build shows the new member first and its next save keeps it", async () => {
    const e = await event({ memberIds: ['ann', 'bo'] })
    await oldBuildSets('events', e.id, 'cy')

    // Read: cy is the primary, the join members follow.
    expect((await repos.events.get(e.id))!).toMatchObject({ member_id: 'cy', memberIds: ['cy', 'ann', 'bo'] })
    const [view] = await repos.events.listRange('h1', '2026-12-01T00:00:00', '2026-12-02T00:00:00')
    expect(view.member).toEqual({ id: 'cy', name: 'Cy', color: '#00f' }) // calendar colour follows cy
    expect(view.members.map((m) => m.id)).toEqual(['cy', 'ann', 'bo'])
    expect((await repos.events.list('h1', { memberId: 'cy' })).map((x) => x.id)).toEqual([e.id])

    // A save that does not touch members persists the reconciled set.
    await repos.events.update(e.id, { title: 'Renamed' })
    expect((await joinRows('event_members')).map((r) => r.m)).toEqual(['ann', 'bo', 'cy'])

    // A form save sends the reconciled set it loaded: cy is kept, not overwritten by the stale primary.
    const loaded = (await repos.events.get(e.id))!.memberIds
    expect(await repos.events.update(e.id, { memberIds: loaded })).toMatchObject({ member_id: 'cy', memberIds: ['cy', 'ann', 'bo'] })
  })

  it('the same holds for tasks, including the filters', async () => {
    const t = await task({ memberIds: ['ann'] })
    await oldBuildSets('tasks', t.id, 'bo')
    expect(await repos.tasks.get(t.id)).toMatchObject({ assigned_member_id: 'bo', memberIds: ['bo', 'ann'] })
    expect((await repos.tasks.list('h1', { memberId: 'bo' })).map((x) => x.id)).toEqual([t.id])
    expect((await repos.tasks.listWithCompletions('h1', { memberId: 'bo' })).map((x) => x.id)).toEqual([t.id])
    await repos.tasks.update(t.id, { star_value: 4 })
    expect((await joinRows('task_members')).map((r) => r.m)).toEqual(['ann', 'bo'])
  })

  it('a legacy-only row (no join rows at all) matches the member filter', async () => {
    const e = await event({ memberIds: [] })
    await oldBuildSets('events', e.id, 'ann')
    expect((await repos.events.list('h1', { memberId: 'ann' })).map((x) => x.id)).toEqual([e.id])
    expect((await repos.events.list('h1', { memberId: 'bo' })).map((x) => x.id)).toEqual([])
  })

  it('an old build clearing the legacy column leaves the join members, the first becoming the display primary', async () => {
    const e = await event({ memberIds: ['bo', 'cy'] })
    await oldBuildSets('events', e.id, null)
    expect(await repos.events.get(e.id)).toMatchObject({ member_id: null, memberIds: ['bo', 'cy'] })
  })
})

describe('create writes the legacy column in the INSERT', () => {
  it('logs exactly one I for the parent and one I per member, and keeps a given updated_at', async () => {
    await db.run('DELETE FROM change_log')
    const t = await repos.tasks.create({
      household_id: 'h1',
      title: 'Shared',
      memberIds: ['ann', 'bo'],
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-02T00:00:00.000Z',
    } as never)
    expect(t.updated_at).toBe('2026-01-02T00:00:00.000Z')
    expect(t.assigned_member_id).toBe('ann')
    expect(await db.all('SELECT table_name, op FROM change_log ORDER BY seq')).toEqual([
      { table_name: 'tasks', op: 'I' },
      { table_name: 'task_members', op: 'I' },
      { table_name: 'task_members', op: 'I' },
    ])
    await db.run('DELETE FROM change_log')
    await event({ memberIds: ['bo'] })
    expect(await db.all('SELECT table_name, op FROM change_log ORDER BY seq')).toEqual([
      { table_name: 'events', op: 'I' },
      { table_name: 'event_members', op: 'I' },
    ])
  })

  it('a member of another household still rolls the whole create back', async () => {
    await expect(event({ memberIds: ['ghost'] })).rejects.toThrow()
    expect(await repos.events.list('h1')).toEqual([])
  })
})

describe('events.listForMeals (merged from #195) carries members', () => {
  it('returns memberIds like every other read', async () => {
    await db.exec(`INSERT INTO meals (id, household_id, date, meal_type, title) VALUES ('ml1', 'h1', '2026-12-06', 'dinner', 'Tacos')`)
    const e = (await repos.events.upsertForMeal('ml1'))!
    expect(e.memberIds).toEqual([])
    await repos.events.setMembers(e.id, ['bo', 'ann'])
    expect((await repos.events.listForMeals(['ml1'])).map((x) => [x.id, x.memberIds])).toEqual([[e.id, ['bo', 'ann']]])
  })
})
