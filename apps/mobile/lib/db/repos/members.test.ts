import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../bus'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'


const { createRepos } = await import('./index')

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>
let hid: string
let emitted: string[]
let unsubscribe: () => void

const flush = () => new Promise<void>((r) => setTimeout(r, 0))
const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  hid = (await repos.households.create({ name: 'Home' })).id
  await flush()
  emitted = []
  unsubscribe = subscribe((t) => emitted.push(t))
})
afterEach(() => {
  unsubscribe()
  db.close()
})

const add = (name: string, role?: 'admin' | 'member' | 'child') =>
  repos.members.create({ household_id: hid, name, color: '#4F46E5', role })

describe('members repo', () => {
  it('create fills id, role default and appends sort_order; list is sort_order asc', async () => {
    const a = await add('A', 'admin')
    const b = await add('B')
    const c = await add('C', 'child')
    expect(a).toMatchObject({ name: 'A', role: 'admin', sort_order: 0, deleted_at: null, color: '#4F46E5' })
    expect(b).toMatchObject({ role: 'member', sort_order: 1 })
    expect(c.sort_order).toBe(2)
    expect((await repos.members.list(hid)).map((m) => m.name)).toEqual(['A', 'B', 'C'])
    await flush()
    expect(emitted).toEqual(['members'])
  })

  it('create honours an explicit sort_order', async () => {
    await add('A')
    const z = await repos.members.create({ household_id: hid, name: 'Z', color: '#000000', sort_order: -1 })
    expect(z.sort_order).toBe(-1)
    expect((await repos.members.list(hid)).map((m) => m.name)).toEqual(['Z', 'A'])
  })

  it('the role CHECK rejects an unknown role', async () => {
    await expect(
      repos.members.create({ household_id: hid, name: 'X', color: '#000000', role: 'owner' as 'admin' })
    ).rejects.toThrow(/CHECK constraint failed/)
    const a = await add('A')
    await expect(repos.members.update(a.id, { role: 'superuser' as 'admin' })).rejects.toThrow(/CHECK constraint failed/)
    expect((await repos.members.get(a.id))?.role).toBe('member')
  })

  it('update patches fields, resolves null for an unknown id', async () => {
    const a = await add('A')
    const u = await repos.members.update(a.id, { name: 'Alice', color: '#EF4444', role: 'admin' })
    expect(u).toMatchObject({ id: a.id, name: 'Alice', color: '#EF4444', role: 'admin' })
    expect(await repos.members.update('nope', { name: 'x' })).toBeNull()
  })

  it('soft delete hides the member from list but keeps the row and its completions', async () => {
    const a = await add('A')
    const b = await add('B')
    await db.run(`INSERT INTO tasks (id, household_id, title, star_value) VALUES ('t1', ?, 'Dishes', 3)`, [hid])
    await db.run(`INSERT INTO task_completions (id, task_id, member_id, stars_earned) VALUES ('c1', 't1', ?, 3)`, [b.id])
    await flush()
    emitted.length = 0

    expect(await repos.members.softDelete(b.id)).toBe(true)
    expect((await repos.members.list(hid)).map((m) => m.id)).toEqual([a.id])
    expect((await repos.members.list(hid, { includeDeleted: true })).map((m) => m.id)).toEqual([a.id, b.id])
    expect((await repos.members.get(b.id))?.deleted_at).toMatch(ISO_Z)
    expect(await db.get(`SELECT member_id, stars_earned FROM task_completions WHERE id = 'c1'`)).toEqual({
      member_id: b.id,
      stars_earned: 3,
    })
    // Already deleted: nothing changes.
    expect(await repos.members.softDelete(b.id)).toBe(false)
    expect(await repos.members.softDelete('nope')).toBe(false)
    await flush()
    expect(emitted).toEqual(['members'])
  })

  it('hard remove cascades completions and emits the tables it touched', async () => {
    const a = await add('A')
    await db.run(`INSERT INTO tasks (id, household_id, title, assigned_member_id) VALUES ('t1', ?, 'Dishes', ?)`, [hid, a.id])
    await db.run(`INSERT INTO task_completions (id, task_id, member_id) VALUES ('c1', 't1', ?)`, [a.id])
    await flush()
    emitted.length = 0
    expect(await repos.members.remove(a.id)).toBe(true)
    expect(await db.get('SELECT count(*) AS n FROM task_completions')).toEqual({ n: 0 })
    expect(await db.get(`SELECT assigned_member_id FROM tasks WHERE id = 't1'`)).toEqual({ assigned_member_id: null })
    await flush()
    expect(emitted).toEqual(expect.arrayContaining(['members', 'tasks', 'task_completions']))
    expect(await repos.members.remove(a.id)).toBe(false)
  })

  it('reorder sets sort_order to the given order', async () => {
    const a = await add('A')
    const b = await add('B')
    const c = await add('C')
    await flush()
    emitted.length = 0
    await repos.members.reorder([c.id, a.id, b.id])
    expect((await repos.members.list(hid)).map((m) => [m.name, m.sort_order])).toEqual([
      ['C', 0],
      ['A', 1],
      ['B', 2],
    ])
    await flush()
    expect(emitted).toEqual(['members'])
  })

  it('reorder is atomic: a failure part-way leaves every sort_order unchanged', async () => {
    const a = await add('A')
    const b = await add('B')
    const c = await add('C')
    // Make the update of the LAST row in the batch fail.
    await db.exec(`
      CREATE TEMP TRIGGER fail_c BEFORE UPDATE OF sort_order ON members
      WHEN NEW.id = '${c.id}' BEGIN SELECT RAISE(ABORT, 'boom'); END;`)
    await expect(repos.members.reorder([b.id, a.id, c.id])).rejects.toThrow(/boom/)
    expect((await repos.members.list(hid)).map((m) => [m.name, m.sort_order])).toEqual([
      ['A', 0],
      ['B', 1],
      ['C', 2],
    ])
  })

  it('reorder of an empty list is a no-op', async () => {
    await expect(repos.members.reorder([])).resolves.toBeUndefined()
    await flush()
    expect(emitted).toEqual([])
  })
})
