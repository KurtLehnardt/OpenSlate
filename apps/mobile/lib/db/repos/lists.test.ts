import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Connection } from '../driver'
import { createDriver } from '../driver'
import { runMigrations } from '../migrations'
import { openNodeConnection } from '../testing/node-driver'
import { createListItemsRepo } from './list-items'
import { createListsRepo } from './lists'

let conn: ReturnType<typeof openNodeConnection>
let queries: number
let failBatchAfter: number | null
let db: ReturnType<typeof createDriver>
let lists: ReturnType<typeof createListsRepo>
let items: ReturnType<typeof createListItemsRepo>

beforeEach(async () => {
  conn = openNodeConnection()
  queries = 0
  failBatchAfter = null
  const wrapped: Connection = {
    ...conn,
    all: (sql, params) => {
      queries++
      return conn.all(sql, params)
    },
    batch: async (sql, rows) => {
      if (failBatchAfter === null) return conn.batch!(sql, rows)
      // Apply the first rows, then fail: only a rollback can undo them.
      await conn.batch!(sql, rows.slice(0, failBatchAfter))
      throw new Error('disk on fire')
    },
  }
  db = createDriver(wrapped)
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home');`)
  lists = createListsRepo(db)
  items = createListItemsRepo(db)
})
afterEach(() => conn.close())

const names = (ls: { name: string }[]) => ls.map((l) => l.name)

describe('lists.create / get / update / remove', () => {
  it('stores the list, generates an id and appends it after the existing ones', async () => {
    const a = await lists.create({ household_id: 'h1', name: 'Groceries' })
    const b = await lists.create({ household_id: 'h1', name: 'Hardware' })
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(a).toMatchObject({ household_id: 'h1', name: 'Groceries', is_default: false, sort_order: 0 })
    expect(b.sort_order).toBe(1)
    expect(await lists.get(a.id)).toEqual(a)
    expect(await lists.get('nope')).toBeNull()
  })

  it('creates a shopping list unless a list_type is given, and lists return the type', async () => {
    const a = await lists.create({ household_id: 'h1', name: 'Groceries' })
    const b = await lists.create({ household_id: 'h1', name: 'Chores', list_type: 'todo' })
    const c = await lists.create({ household_id: 'h1', name: 'Gifts', list_type: 'other' })
    expect([a.list_type, b.list_type, c.list_type]).toEqual(['shopping', 'todo', 'other'])
    expect((await lists.list('h1')).map((l) => l.list_type)).toEqual(['shopping', 'todo', 'other'])
    expect((await lists.listWithCounts('h1')).map((l) => l.list_type)).toEqual(['shopping', 'todo', 'other'])
    expect((await lists.listWithItems('h1')).map((l) => l.list_type)).toEqual(['shopping', 'todo', 'other'])
  })

  it('changes the type with update and leaves the other fields alone', async () => {
    const l = await lists.create({ household_id: 'h1', name: 'Errands' })
    const u = await lists.update(l.id, { list_type: 'todo' })
    expect(u).toMatchObject({ id: l.id, name: 'Errands', list_type: 'todo', sort_order: l.sort_order })
    expect((await lists.update(l.id, { name: 'Weekend' }))!.list_type).toBe('todo')
  })

  it('rejects an unknown type on create and update (the v3 CHECK)', async () => {
    await expect(
      lists.create({ household_id: 'h1', name: 'X', list_type: 'grocery' as never })
    ).rejects.toThrow(/CHECK/)
    const l = await lists.create({ household_id: 'h1', name: 'Y' })
    await expect(lists.update(l.id, { list_type: 'Shopping' as never })).rejects.toThrow(/CHECK/)
    expect((await lists.get(l.id))!.list_type).toBe('shopping')
  })

  it('honours a supplied id, sort_order and is_default', async () => {
    const l = await lists.create({ id: 'L', household_id: 'h1', name: 'Pinned', sort_order: 7, is_default: true })
    expect(l).toMatchObject({ id: 'L', sort_order: 7, is_default: true })
  })

  it('renames a list and returns the stored record; null for an unknown id', async () => {
    const l = await lists.create({ household_id: 'h1', name: 'Old' })
    const renamed = await lists.update(l.id, { name: 'New' })
    expect(renamed).toMatchObject({ id: l.id, name: 'New', sort_order: l.sort_order })
    expect((await lists.get(l.id))!.name).toBe('New')
    expect(await lists.update('nope', { name: 'x' })).toBeNull()
    expect(await lists.update(l.id, {})).toMatchObject({ name: 'New' }) // empty patch is a read
  })

  it('remove reports whether a row went', async () => {
    const l = await lists.create({ household_id: 'h1', name: 'Gone' })
    expect(await lists.remove(l.id)).toBe(true)
    expect(await lists.get(l.id)).toBeNull()
    expect(await lists.remove(l.id)).toBe(false)
  })

  it('delete cascades to the list items and leaves other lists alone', async () => {
    const a = await lists.create({ household_id: 'h1', name: 'A' })
    const b = await lists.create({ household_id: 'h1', name: 'B' })
    await items.create({ list_id: a.id, text: 'a1' })
    await items.create({ list_id: a.id, text: 'a2' })
    await items.create({ list_id: b.id, text: 'b1' })
    expect(await lists.remove(a.id)).toBe(true)
    expect(await items.list(a.id)).toEqual([])
    expect((await db.get<{ n: number }>('SELECT count(*) AS n FROM list_items'))!.n).toBe(1)
    expect((await items.list(b.id)).map((i) => i.text)).toEqual(['b1'])
  })
})

describe('lists.list / listWithCounts', () => {
  it('sorts by sort_order', async () => {
    await lists.create({ household_id: 'h1', name: 'third', sort_order: 3 })
    await lists.create({ household_id: 'h1', name: 'first', sort_order: 1 })
    await lists.create({ household_id: 'h1', name: 'second', sort_order: 2 })
    expect(names(await lists.list('h1'))).toEqual(['first', 'second', 'third'])
    expect(await lists.list('empty')).toEqual([])
  })

  it('counts items and unchecked items per list in one query', async () => {
    const a = await lists.create({ household_id: 'h1', name: 'A' })
    const b = await lists.create({ household_id: 'h1', name: 'B' })
    await items.create({ list_id: a.id, text: '1' })
    await items.create({ list_id: a.id, text: '2', checked: true })
    await items.create({ list_id: a.id, text: '3', checked: true })
    queries = 0
    const rows = await lists.listWithCounts('h1')
    expect(queries).toBe(1)
    expect(rows.map((r) => [r.name, r.item_count, r.unchecked_count])).toEqual([
      ['A', 3, 1],
      ['B', 0, 0],
    ])
    expect(rows[0].is_default).toBe(false)
    expect(b.id).toBe(rows[1].id)
  })
})

describe('lists.listWithItems', () => {
  it('returns lists and their items, both sort_order asc, in exactly two queries', async () => {
    const b = await lists.create({ household_id: 'h1', name: 'B', sort_order: 2 })
    const a = await lists.create({ household_id: 'h1', name: 'A', sort_order: 1 })
    await items.create({ list_id: a.id, text: 'a-late', sort_order: 9 })
    await items.create({ list_id: a.id, text: 'a-early', sort_order: 1 })
    await items.create({ list_id: b.id, text: 'b1', checked: true, sort_order: 5 })

    queries = 0
    const result = await lists.listWithItems('h1')
    expect(queries).toBe(2)
    expect(result.map((l) => l.name)).toEqual(['A', 'B'])
    expect(result[0].items.map((i) => i.text)).toEqual(['a-early', 'a-late'])
    expect(result[1].items).toHaveLength(1)
    expect(result[1].items[0]).toMatchObject({ text: 'b1', checked: true, list_id: b.id })
  })

  it('keeps two queries regardless of the number of lists, and gives empty lists an empty array', async () => {
    for (let i = 0; i < 12; i++) await lists.create({ household_id: 'h1', name: `L${i}` })
    queries = 0
    const result = await lists.listWithItems('h1')
    expect(queries).toBe(2)
    expect(result).toHaveLength(12)
    expect(result.every((l) => Array.isArray(l.items) && l.items.length === 0)).toBe(true)
  })

  it('resolves [] for a household with no lists', async () => {
    expect(await lists.listWithItems('h1')).toEqual([])
  })
})

describe('lists.reorder', () => {
  async function three() {
    const a = await lists.create({ household_id: 'h1', name: 'A' })
    const b = await lists.create({ household_id: 'h1', name: 'B' })
    const c = await lists.create({ household_id: 'h1', name: 'C' })
    return [a.id, b.id, c.id] as const
  }

  it('renumbers 0..n-1 in the given order', async () => {
    const [a, b, c] = await three()
    await lists.reorder([c, a, b])
    const rows = await lists.list('h1')
    expect(rows.map((r) => [r.name, r.sort_order])).toEqual([['C', 0], ['A', 1], ['B', 2]])
  })

  it('makes sparse sort_orders contiguous and appends lists it was not told about', async () => {
    const x = await lists.create({ household_id: 'h1', name: 'X', sort_order: 10 })
    const y = await lists.create({ household_id: 'h1', name: 'Y', sort_order: 20 })
    const z = await lists.create({ household_id: 'h1', name: 'Z', sort_order: 30 })
    await lists.reorder([z.id])
    const rows = await lists.list('h1')
    expect(rows.map((r) => [r.name, r.sort_order])).toEqual([['Z', 0], ['X', 1], ['Y', 2]])
    expect([x.id, y.id]).toHaveLength(2)
  })

  it('rolls back every change when a write fails half way', async () => {
    const [a, b, c] = await three()
    failBatchAfter = 2
    await expect(lists.reorder([c, b, a])).rejects.toThrow('disk on fire')
    failBatchAfter = null
    const rows = await lists.list('h1')
    expect(rows.map((r) => [r.name, r.sort_order])).toEqual([['A', 0], ['B', 1], ['C', 2]])
  })

  it('rejects unknown ids and duplicates without changing anything', async () => {
    const [a, b] = await three()
    await expect(lists.reorder([b, 'nope'])).rejects.toThrow()
    await expect(lists.reorder([b, b, a])).rejects.toThrow(/duplicate/)
    expect(names(await lists.list('h1'))).toEqual(['A', 'B', 'C'])
  })

  it('does nothing for an empty order', async () => {
    await three()
    await lists.reorder([])
    expect(names(await lists.list('h1'))).toEqual(['A', 'B', 'C'])
  })
})
