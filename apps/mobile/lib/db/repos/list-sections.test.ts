/** The sections of a list (#250) through the repositories, on the real schema. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import { createRepos } from './index'
import type { Repos } from './types'

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'Home');
    INSERT INTO lists (id, household_id, name) VALUES ('L1', 'h1', 'Groceries'), ('L2', 'h1', 'Other');
  `)
  repos = createRepos(db)
})
afterEach(() => db.close())

const add = (text: string, section_id?: string | null, list_id = 'L1') => repos.listItems.create({ list_id, text, section_id })
const section = async (name: string, list_id = 'L1') => (await repos.listSections.create({ list_id, name })).id
const names = async (listId = 'L1') => (await repos.listSections.list(listId)).map((s) => s.name)
const items = async (listId = 'L1') => (await repos.listItems.list(listId)).map((i) => [i.text, i.section_id, i.sort_order])
const log = async () => (await db.all<{ row_id: string; op: string }>('SELECT row_id, op FROM change_log ORDER BY seq')).map((r) => `${r.row_id}:${r.op}`)

describe('listSections', () => {
  it('adds at the end of its own list, renames, reorders and removes', async () => {
    const dairy = await section('Dairy')
    const produce = await section('Produce')
    await section('Tools', 'L2')
    expect(await repos.listSections.list('L1')).toEqual([
      { id: dairy, list_id: 'L1', name: 'Dairy', sort_order: 0 },
      { id: produce, list_id: 'L1', name: 'Produce', sort_order: 1 },
    ])
    expect(await repos.listSections.rename(dairy, 'Cold')).toBe(true)
    await repos.listSections.reorder('L1', [produce, dairy])
    expect(await names()).toEqual(['Produce', 'Cold'])
    expect(await repos.listSections.remove(produce)).toBe(true)
    expect(await names()).toEqual(['Cold'])
    expect(await names('L2')).toEqual(['Tools'])
    expect(await repos.listSections.rename(produce, 'Back')).toBe(false)
    expect(await repos.listSections.remove(produce)).toBe(false)
  })

  it('a reorder skips a section that is gone and leaves one it does not know of where it is', async () => {
    const [a, b, c] = [await section('A'), await section('B'), await section('C')]
    await repos.listSections.remove(b)
    const d = await section('D')
    await repos.listSections.reorder('L1', [d, b, a])
    expect(await names()).toEqual(['D', 'C', 'A'])
    expect(c).toBeTruthy()
  })

  it('never touches an item: rename and remove do nothing for the id of one', async () => {
    const milk = (await add('Milk')).id
    expect(await repos.listSections.rename(milk, 'x')).toBe(false)
    expect(await repos.listSections.remove(milk)).toBe(false)
    expect(await items()).toEqual([['Milk', null, 0]])
  })

  it('removing a section writes that one row: its items stay as they are, so no other change to them can be overwritten', async () => {
    const dairy = await section('Dairy')
    await add('Milk', dairy)
    await add('Eggs', dairy)
    await db.run('DELETE FROM change_log')
    await repos.listSections.remove(dairy)
    expect(await log()).toEqual([`${dairy}:D`])
    expect(await items()).toEqual([['Milk', dairy, 0], ['Eggs', dairy, 1]])
  })

  it('a rename is one row too, however many items the section has', async () => {
    const dairy = await section('Dairy')
    await add('Milk', dairy)
    await db.run('DELETE FROM change_log')
    await repos.listSections.rename(dairy, 'Cold')
    expect(await log()).toEqual([`${dairy}:U`])
  })

  it('goes with its list', async () => {
    await add('Milk', await section('Dairy'))
    await repos.lists.remove('L1')
    expect(await db.all('SELECT id FROM list_items')).toEqual([])
  })
})

describe('items and sections', () => {
  it('a section is never an item: not listed, counted, cleared, renumbered, and not in the way of the next place', async () => {
    const milk = (await add('Milk')).id
    for (const n of ['A', 'B', 'C']) await section(n)
    const eggs = (await add('Eggs')).id
    expect(await items()).toEqual([['Milk', null, 0], ['Eggs', null, 1]])
    const [l1] = await repos.lists.listWithCounts('h1')
    expect([l1.item_count, l1.unchecked_count]).toEqual([2, 2])
    expect((await repos.lists.listWithItems('h1'))[0].items.map((i) => i.text)).toEqual(['Milk', 'Eggs'])
    // As an older build could have left it.
    await db.run('UPDATE list_items SET checked = 1 WHERE is_section = 1')
    await repos.listItems.toggle(milk, true)
    expect(await repos.listItems.clearChecked('L1')).toBe(1)
    await repos.listItems.reorder('L1', [(await repos.listSections.list('L1'))[2].id, eggs])
    expect(await items()).toEqual([['Eggs', null, 1]])
    expect((await repos.listSections.list('L1')).map((s) => [s.name, s.sort_order])).toEqual([['A', 0], ['B', 1], ['C', 2]])
  })

  it('an item is added into a section, without one by default', async () => {
    const dairy = await section('Dairy')
    expect((await add('Milk', dairy)).section_id).toBe(dairy)
    expect(await add('Bags')).toMatchObject({ section_id: null, is_section: false })
  })

  it('moveToSection puts the item at the end, writes one row, and nothing when it is there already', async () => {
    const dairy = await section('Dairy')
    const milk = (await add('Milk')).id
    await add('Eggs', dairy)
    await db.run('DELETE FROM change_log')
    await repos.listItems.moveToSection(milk, dairy)
    await repos.listItems.moveToSection(milk, dairy)
    expect(await items()).toEqual([['Eggs', dairy, 1], ['Milk', dairy, 2]])
    expect(await log()).toEqual([`${milk}:U`])
    await repos.listItems.moveToSection(milk, null)
    expect(await items()).toEqual([['Eggs', dairy, 1], ['Milk', null, 3]])
  })

  it('moveToSection leaves a section and the places of another list alone', async () => {
    const [dairy, produce] = [await section('Dairy'), await section('Produce')]
    for (const t of ['a', 'b', 'c']) await add(t, null, 'L2')
    const milk = (await add('Milk')).id
    await repos.listItems.moveToSection(dairy, produce)
    await repos.listItems.moveToSection(milk, dairy)
    expect(await items()).toEqual([['Milk', dairy, 1]])
    expect(await db.get('SELECT section_id, sort_order FROM list_items WHERE id = ?', [dairy])).toEqual({ section_id: null, sort_order: 0 })
  })
})
