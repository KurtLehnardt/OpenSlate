/** A step up or down on the real schema (#250): how many rows it writes. Each one is a row that can overwrite another device's change. */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { runMigrations } from './db/migrations'
import { createRepos } from './db/repos'
import type { Repos } from './db/repos/types'
import { openNodeDriver } from './db/testing/node-driver'
import { stepItem, stepSection } from './list-steps'

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home'); INSERT INTO lists (id, household_id, name) VALUES ('l1', 'h1', 'Groceries')`)
  repos = createRepos(db)
  for (let i = 0; i < 10; i++) await repos.listItems.create({ id: `i${i}`, list_id: 'l1', text: `Item ${i}` })
})
afterEach(() => db.close())

/** The rows that `run` writes. */
async function written(run: () => Promise<unknown>): Promise<string[]> {
  await db.run('DELETE FROM change_log')
  await run()
  return (await db.all<{ row_id: string }>('SELECT DISTINCT row_id FROM change_log ORDER BY row_id')).map((r) => r.row_id)
}
const order = async () => (await repos.listItems.list('l1')).map((i) => i.id.slice(1)).join('')
const place = (id: string, sort_order: number) => db.run('UPDATE list_items SET sort_order = ? WHERE id = ?', [sort_order, id])

it('two rows after an item went to a section and left a gap', async () => {
  const dairy = await repos.listSections.create({ list_id: 'l1', name: 'Dairy' })
  await repos.listItems.moveToSection('i2', dairy.id)
  expect(await written(() => stepItem(repos, 'l1', 'i1', 'up'))).toEqual(['i0', 'i1'])
  expect(await written(() => stepItem(repos, 'l1', 'i1', 'down'))).toEqual(['i0', 'i1'])
  expect(await order()).toBe('0134567892')
})

it('two rows in a list without sections, after a deletion and after Clear checked', async () => {
  await repos.listItems.remove('i2')
  expect(await written(() => stepItem(repos, 'l1', 'i4', 'up'))).toEqual(['i3', 'i4'])
  await repos.listItems.toggle('i0', true)
  await repos.listItems.toggle('i6', true)
  await repos.listItems.clearChecked('l1')
  expect(await written(() => stepItem(repos, 'l1', 'i8', 'up'))).toEqual(['i7', 'i8'])
  expect(await order()).toBe('1435879')
})

it('tied places: only as many rows as it takes', async () => {
  // Two devices each added an item at the end, and the list went on.
  await place('i8', 7)
  await place('i9', 8)
  // i7 goes to place 8 beside i9, and its id puts it first.
  expect(await written(() => stepItem(repos, 'l1', 'i8', 'up'))).toEqual(['i7'])
  expect(await order()).toBe('0123456879')
})

it('items of other sections are never written, also when their places are in the way', async () => {
  const dairy = await repos.listSections.create({ list_id: 'l1', name: 'Dairy' })
  await db.run("UPDATE list_items SET section_id = ? WHERE id IN ('i1', 'i5')", [dairy.id])
  await place('i5', 1)
  expect(await written(() => stepItem(repos, 'l1', 'i5', 'up'))).toHaveLength(1)
  expect((await repos.listItems.list('l1')).filter((i) => i.section_id).map((i) => i.id)).toEqual(['i5', 'i1'])
})

it('sections: two rows after one was deleted, and no item', async () => {
  for (const id of ['a', 'b', 'c', 'd', 'e']) await repos.listSections.create({ id, list_id: 'l1', name: id })
  await repos.listSections.remove('b')
  expect(await written(() => stepSection(repos, 'l1', 'c', 'up'))).toEqual(['a', 'c'])
  expect((await repos.listSections.list('l1')).map((s) => s.id)).toEqual(['c', 'a', 'd', 'e'])
  await place('e', 3)
  expect(await written(() => stepSection(repos, 'l1', 'e', 'up'))).toHaveLength(1)
  expect((await repos.listSections.list('l1')).map((s) => s.id)).toEqual(['c', 'a', 'e', 'd'])
})

it('nothing is written at the end, or for an item or a section that is gone', async () => {
  const run = async () => {
    await stepItem(repos, 'l1', 'i0', 'up')
    await stepItem(repos, 'l1', 'gone', 'up')
    await stepSection(repos, 'l1', 'gone', 'down')
  }
  expect(await written(run)).toEqual([])
})
