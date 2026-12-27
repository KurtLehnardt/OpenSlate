/** "Organize" (#251) on the real schema: from the rows as they are, all or nothing, and only the rows that must change. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from './db/migrations'
import { createRepos } from './db/repos'
import type { Repos } from './db/repos/types'
import { openNodeDriver } from './db/testing/node-driver'
import { organizeList, organizePrompt, previewOrganize } from './list-organize'

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home'); INSERT INTO lists (id, household_id, name) VALUES ('l1', 'h1', 'Groceries')`)
  repos = createRepos(db)
  for (const [i, text] of ['bread', 'milk', 'kale', '2 milk', 'soap'].entries()) await repos.listItems.create({ id: `i${i}`, list_id: 'l1', text })
})
afterEach(() => db.close())

const rows = () => db.all<{ id: string; text: string; checked: number; sort_order: number }>('SELECT id, text, checked, sort_order FROM list_items ORDER BY sort_order, id')
const texts = async () => (await rows()).map((r) => r.text)
const written = async () => (await db.all<{ row: string }>("SELECT op || ' ' || row_id AS row FROM change_log ORDER BY row_id, op")).map((r) => r.row)
const clearLog = () => db.run('DELETE FROM change_log')
const ask = () => previewOrganize(repos, 'l1')

describe('organizeList', () => {
  it('the preview writes nothing; doing it writes the sum, the removal and the fewest places; again writes nothing', async () => {
    await clearLog()
    const asked = await ask()
    expect(organizePrompt(asked).message).toBe('Merge 1 duplicate and sort 4 items by category?\n\n“milk” and “2 milk” become “3 milk”')
    expect(await written()).toEqual([])
    expect(await organizeList(repos, 'l1', asked)).toMatchObject({ done: true })
    expect(await texts()).toEqual(['kale', '3 milk', 'bread', 'soap'])
    // The duplicate, the sum in the row with the lower id, and "bread" and "kale", which trade places. "soap" is not written.
    expect(await written()).toEqual(['U i0', 'U i1', 'U i2', 'D i3'])
    await clearLog()
    const again = await ask()
    expect(organizePrompt(again).message).toBe('No duplicates to merge, and the items are already in order.')
    expect(await organizeList(repos, 'l1', again)).toMatchObject({ done: true })
    expect(await written()).toEqual([])
  })

  it('a list that changed since the question is not touched; the new plan says what would happen now', async () => {
    const asked = await ask()
    await repos.listItems.create({ id: 'i9', list_id: 'l1', text: 'Bread' })
    await clearLog()
    const result = await organizeList(repos, 'l1', asked)
    expect(result.done).toBe(false)
    expect(organizePrompt(result.plan).message).toContain('Merge 2 duplicates')
    expect(await written()).toEqual([])
    expect(await organizeList(repos, 'l1', result.plan)).toMatchObject({ done: true })
    expect(await texts()).toEqual(['kale', '3 milk', 'bread', 'soap'])
  })

  it('asks again when something else would happen now, although it would be said in the same words', async () => {
    const asked = await ask()
    await repos.listItems.remove('i2')
    await repos.listItems.create({ id: 'i9', list_id: 'l1', text: 'kale' })
    await clearLog()
    const result = await organizeList(repos, 'l1', asked)
    expect(organizePrompt(result.plan).message).toBe(organizePrompt(asked).message)
    expect(result.done).toBe(false)
    expect(await written()).toEqual([])
  })

  it('asks again when a line it would merge was checked while the question was up', async () => {
    const asked = await ask()
    await repos.listItems.toggle('i1', true)
    await clearLog()
    const result = await organizeList(repos, 'l1', asked)
    expect(result.done).toBe(false)
    expect(result.plan.removals).toEqual([])
    expect(await written()).toEqual([])
  })

  it('a change that does not alter what happens is kept: an item checked while the question was up', async () => {
    const asked = await ask()
    await repos.listItems.toggle('i0', true)
    expect(await organizeList(repos, 'l1', asked)).toMatchObject({ done: true })
    expect((await rows()).find((r) => r.id === 'i0')).toMatchObject({ text: 'bread', checked: 1 })
  })

  it('all or nothing: a write that fails leaves every row as it was', async () => {
    const before = await rows()
    const asked = await ask()
    // The removal and the sum come first; a move then fails.
    await db.exec("CREATE TRIGGER fail_move BEFORE UPDATE OF sort_order ON list_items BEGIN SELECT RAISE(ABORT, 'disk full'); END")
    await expect(organizeList(repos, 'l1', asked)).rejects.toThrow('disk full')
    expect(await rows()).toEqual(before)
  })

  it('does nothing to a list that is not for shopping, or is gone', async () => {
    const asked = await ask()
    await repos.lists.update('l1', { list_type: 'todo' })
    await clearLog()
    expect(await organizeList(repos, 'l1', asked)).toMatchObject({ done: false, plan: { removals: [] } })
    expect(await organizeList(repos, 'gone', asked)).toMatchObject({ done: false, plan: { removals: [] } })
    expect(await written()).toEqual([])
  })
})
