import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { subscribe } from '../bus'
import type { Connection } from '../driver'
import { createDriver } from '../driver'
import { runMigrations } from '../migrations'
import { createRepos } from './index'
import { openNodeConnection } from '../testing/node-driver'
import { createListItemsRepo } from './list-items'

let conn: ReturnType<typeof openNodeConnection>
let failBatchAfter: number | null
let db: ReturnType<typeof createDriver>
let items: ReturnType<typeof createListItemsRepo>

beforeEach(async () => {
  conn = openNodeConnection()
  failBatchAfter = null
  const wrapped: Connection = {
    ...conn,
    batch: async (sql, rows) => {
      if (failBatchAfter === null) return conn.batch!(sql, rows)
      await conn.batch!(sql, rows.slice(0, failBatchAfter))
      throw new Error('disk on fire')
    },
  }
  db = createDriver(wrapped)
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'Home');
    INSERT INTO lists (id, household_id, name) VALUES ('L1', 'h1', 'Groceries'), ('L2', 'h1', 'Other');
  `)
  items = createListItemsRepo(db)
})
afterEach(() => conn.close())

const texts = (rows: { text: string }[]) => rows.map((r) => r.text)

async function seed(listId = 'L1') {
  const ids: string[] = []
  for (const text of ['milk', 'eggs', 'bread', 'tea']) ids.push((await items.create({ list_id: listId, text })).id)
  return ids
}

describe('listItems.create / get / update / remove', () => {
  it('stores an unchecked item, generates an id and appends it to its list', async () => {
    const a = await items.create({ list_id: 'L1', text: 'milk' })
    const b = await items.create({ list_id: 'L1', text: 'eggs' })
    const other = await items.create({ list_id: 'L2', text: 'screws' })
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(a).toMatchObject({ list_id: 'L1', text: 'milk', checked: false, sort_order: 0 })
    expect(b.sort_order).toBe(1)
    expect(other.sort_order).toBe(0) // numbering is per list
    expect(await items.get(a.id)).toEqual(a)
    expect(await items.get('nope')).toBeNull()
  })

  it('appends after the highest sort_order once an earlier item is deleted', async () => {
    const a = await items.create({ list_id: 'L1', text: 'A' })
    await items.create({ list_id: 'L1', text: 'B' })
    await items.create({ list_id: 'L1', text: 'C' })
    await items.remove(a.id)
    await items.create({ list_id: 'L1', text: 'D' })
    expect((await items.list('L1')).map((r) => [r.text, r.sort_order])).toEqual([
      ['B', 1],
      ['C', 2],
      ['D', 3],
    ])
  })

  it('honours a supplied id, checked and sort_order', async () => {
    const it1 = await items.create({ id: 'I', list_id: 'L1', text: 'x', checked: true, sort_order: 5 })
    expect(it1).toMatchObject({ id: 'I', checked: true, sort_order: 5 })
  })

  it('rejects an item for a list that does not exist (foreign key)', async () => {
    await expect(items.create({ list_id: 'ghost', text: 'x' })).rejects.toThrow()
  })

  it('edits the text and returns the stored record; null for an unknown id', async () => {
    const a = await items.create({ list_id: 'L1', text: 'milk' })
    const edited = await items.update(a.id, { text: 'oat milk' })
    expect(edited).toMatchObject({ id: a.id, text: 'oat milk', checked: false, sort_order: 0 })
    expect(await items.update('nope', { text: 'x' })).toBeNull()
    expect(await items.update(a.id, {})).toMatchObject({ text: 'oat milk' })
  })

  it('remove reports whether a row went', async () => {
    const a = await items.create({ list_id: 'L1', text: 'milk' })
    expect(await items.remove(a.id)).toBe(true)
    expect(await items.get(a.id)).toBeNull()
    expect(await items.remove(a.id)).toBe(false)
  })

  it('lists items of one list by sort_order, ties by id', async () => {
    await items.create({ id: 'b', list_id: 'L1', text: 'tie-b', sort_order: 2 })
    await items.create({ id: 'a', list_id: 'L1', text: 'tie-a', sort_order: 2 })
    await items.create({ list_id: 'L1', text: 'first', sort_order: 1 })
    await items.create({ list_id: 'L2', text: 'foreign' })
    expect(texts(await items.list('L1'))).toEqual(['first', 'tie-a', 'tie-b'])
    expect(await items.list('empty')).toEqual([])
  })
})

describe('listItems.toggle', () => {
  it('sets checked on and off, changing nothing else', async () => {
    const a = await items.create({ list_id: 'L1', text: 'milk', sort_order: 3 })
    const on = await items.toggle(a.id, true)
    expect(on).toMatchObject({ id: a.id, text: 'milk', checked: true, sort_order: 3 })
    expect((await items.get(a.id))!.checked).toBe(true)
    const off = await items.toggle(a.id, false)
    expect(off!.checked).toBe(false)
  })

  it('returns null for an unknown id', async () => {
    expect(await items.toggle('nope', true)).toBeNull()
  })
})

describe('listItems.clearChecked', () => {
  it('deletes only the checked items of that list and returns how many', async () => {
    const [milk, eggs, bread] = await seed()
    await items.toggle(milk, true)
    await items.toggle(bread, true)
    const foreign = await items.create({ list_id: 'L2', text: 'screws', checked: true })

    expect(await items.clearChecked('L1')).toBe(2)
    expect((await items.list('L1')).map((i) => i.id)).toEqual([eggs, expect.any(String)])
    expect(texts(await items.list('L1'))).toEqual(['eggs', 'tea'])
    expect(await items.get(foreign.id)).not.toBeNull()
  })

  it('returns 0 when nothing is checked', async () => {
    await seed()
    expect(await items.clearChecked('L1')).toBe(0)
    expect(await items.list('L1')).toHaveLength(4)
  })
})

describe('listItems.clearChecked: change_log, emit, transaction', () => {
  const log = () =>
    db.all<{ op: string; row_id: string }>(
      "SELECT op, row_id FROM change_log WHERE table_name = 'list_items' AND op = 'D' ORDER BY seq"
    )

  it('writes a D change_log row per removed item (from the trigger) and none for other lists', async () => {
    const [milk, , bread] = await seed()
    const foreign = await items.create({ list_id: 'L2', text: 'screws', checked: true })
    await items.toggle(milk, true)
    await items.toggle(bread, true)
    await items.clearChecked('L1')
    const rows = await log()
    expect(rows.map((r) => r.row_id).sort()).toEqual([milk, bread].sort())
    expect(rows.every((r) => r.op === 'D')).toBe(true)
    expect(rows.map((r) => r.row_id)).not.toContain(foreign.id)
  })

  it('a list with no checked items is a no-op: no change_log row, no emit', async () => {
    await seed()
    await items.create({ list_id: 'L2', text: 'screws', checked: true })
    await new Promise((r) => setTimeout(r, 5)) // let the seed's emits flush
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    expect(await items.clearChecked('L1')).toBe(0)
    await new Promise((r) => setTimeout(r, 5))
    off()
    expect(await log()).toEqual([])
    expect(seen).toEqual([])
    expect(await items.list('L1')).toHaveLength(4)
  })

  it('emits list_items once however many items go', async () => {
    const ids = await seed()
    for (const id of ids) await items.toggle(id, true)
    await new Promise((r) => setTimeout(r, 5))
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    expect(await items.clearChecked('L1')).toBe(4)
    await new Promise((r) => setTimeout(r, 5))
    off()
    expect(seen).toEqual(['list_items'])
  })

  it('is all or nothing inside repos.tx: a rollback brings every checked item back', async () => {
    const ids = await seed()
    for (const id of ids.slice(0, 3)) await items.toggle(id, true)
    const repos = createRepos(db)
    await expect(
      repos.tx(async (r) => {
        expect(await r.listItems.clearChecked('L1')).toBe(3)
        throw new Error('abort')
      })
    ).rejects.toThrow('abort')
    expect(await items.list('L1')).toHaveLength(4)
    expect(await log()).toEqual([])
  })
})

describe('listItems.reorder', () => {
  it('renumbers 0..n-1 in the given order', async () => {
    const [milk, eggs, bread, tea] = await seed()
    await items.reorder('L1', [tea, bread, milk, eggs])
    const rows = await items.list('L1')
    expect(texts(rows)).toEqual(['tea', 'bread', 'milk', 'eggs'])
    expect(rows.map((r) => r.sort_order)).toEqual([0, 1, 2, 3])
  })

  it('closes gaps left by deletes and leaves other lists untouched', async () => {
    const [milk, , bread] = await seed()
    await items.create({ list_id: 'L2', text: 'screws', sort_order: 40 })
    await items.remove((await items.list('L1'))[1].id) // gap at 1
    await items.reorder('L1', [bread, milk])
    expect((await items.list('L1')).map((r) => [r.text, r.sort_order])).toEqual([
      ['bread', 0],
      ['milk', 1],
      ['tea', 2],
    ])
    expect((await items.list('L2'))[0].sort_order).toBe(40)
  })

  it('rolls back every change when a write fails half way', async () => {
    const [milk, eggs, bread, tea] = await seed()
    failBatchAfter = 2
    await expect(items.reorder('L1', [tea, bread, eggs, milk])).rejects.toThrow('disk on fire')
    failBatchAfter = null
    const rows = await items.list('L1')
    expect(texts(rows)).toEqual(['milk', 'eggs', 'bread', 'tea'])
    expect(rows.map((r) => r.sort_order)).toEqual([0, 1, 2, 3])
  })

  it('rejects a duplicate id, changing nothing', async () => {
    const [milk, eggs] = await seed()
    await expect(items.reorder('L1', [eggs, eggs, milk])).rejects.toThrow(/duplicate/)
    expect(texts(await items.list('L1'))).toEqual(['milk', 'eggs', 'bread', 'tea'])
  })

  it('skips an id deleted concurrently and reorders the rest', async () => {
    const [milk, eggs, bread, tea] = await seed()
    await items.remove(eggs)
    await items.reorder('L1', [tea, eggs, bread, milk])
    expect((await items.list('L1')).map((r) => [r.text, r.sort_order])).toEqual([
      ['tea', 0],
      ['bread', 1],
      ['milk', 2],
    ])
  })

  it('ignores an id from another list without touching that list', async () => {
    const [milk, eggs] = await seed()
    const foreign = await items.create({ list_id: 'L2', text: 'screws' })
    await items.reorder('L1', [eggs, foreign.id, milk])
    expect(texts(await items.list('L1'))).toEqual(['eggs', 'milk', 'bread', 'tea'])
    expect((await items.get(foreign.id))!.sort_order).toBe(0)
  })

  it('appends items it was not told about, keeping sort_order contiguous', async () => {
    const [, , bread] = await seed()
    await items.reorder('L1', [bread])
    expect((await items.list('L1')).map((r) => [r.text, r.sort_order])).toEqual([
      ['bread', 0],
      ['milk', 1],
      ['eggs', 2],
      ['tea', 3],
    ])
  })

  it('works on an empty list', async () => {
    await items.reorder('L2', [])
    expect(await items.list('L2')).toEqual([])
  })
})

describe('inside repos.tx', () => {
  it('rolls the create and the reorder back together when the transaction fails', async () => {
    const repos = createRepos(db)
    const [milk, eggs] = await seed()
    await expect(
      repos.tx(async (r) => {
        await r.listItems.create({ list_id: 'L1', text: 'extra' })
        await r.listItems.reorder('L1', [eggs, milk])
        throw new Error('abort')
      })
    ).rejects.toThrow('abort')
    expect(texts(await items.list('L1'))).toEqual(['milk', 'eggs', 'bread', 'tea'])
  })
})
