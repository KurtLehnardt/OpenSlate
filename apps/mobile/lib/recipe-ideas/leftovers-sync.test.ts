/**
 * Leftovers on two devices (docs/specs/recipe-ideas.md 3.3): a pantry item and a typed meal, which sync as both always
 * did, so two devices that do the same thing at once end the same.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { FakeCloudKit } from '../sync/testing/fake-cloudkit'
import { makePair, syncUntilQuiet, type SimDevice } from '../sync/testing/device'
import { markUsedUp, planLeftover, putBackLeftover, saveLeftovers } from './leftover-actions'

const TODAY = '2026-12-01'
const save = (d: SimDevice, useBy = '2026-12-04') => saveLeftovers(createRepos(d.db), { dish: 'Beef stew', useBy })
const state = async (d: SimDevice) => ({
  pantry: (await d.all('pantry_items')).map((p) => [p.name, p.category, p.expires_on]),
  meals: (await d.all('meals')).map((m) => [m.date, m.meal_type, m.title, m.recipe_id]),
})

async function home() {
  const pair = await makePair(new FakeCloudKit())
  const item = await save(pair.ipad)
  await syncUntilQuiet([pair.ipad, pair.phone])
  return { ...pair, item }
}

describe('leftovers on two devices', () => {
  it('"Used up" on both at once: gone on both', async () => {
    const { ipad, phone, item } = await home()
    expect(await markUsedUp(createRepos(ipad.db), item.id)).not.toBeNull()
    expect(await markUsedUp(createRepos(phone.db), item.id)).not.toBeNull()
    await syncUntilQuiet([ipad, phone])
    expect((await state(ipad)).pantry).toEqual([])
    expect((await state(phone)).pantry).toEqual([])
  })

  it('Undo of "Used up" brings them back on both', async () => {
    const { ipad, phone, item } = await home()
    const removed = (await markUsedUp(createRepos(ipad.db), item.id))!
    await syncUntilQuiet([ipad, phone])
    await putBackLeftover(createRepos(ipad.db), removed)
    await syncUntilQuiet([ipad, phone])
    const back = [['Beef stew (leftovers)', 'Leftovers', '2026-12-04']]
    expect((await state(ipad)).pantry).toEqual(back)
    expect((await state(phone)).pantry).toEqual(back)
  })

  it('the same dish saved on both at once is one item, with the earlier date', async () => {
    const { ipad, phone } = await makePair(new FakeCloudKit())
    await save(ipad, '2026-12-04')
    await save(phone, '2026-12-03')
    await syncUntilQuiet([ipad, phone])
    const one = [['Beef stew (leftovers)', 'Leftovers', '2026-12-03']]
    expect((await state(ipad)).pantry).toEqual(one)
    expect((await state(phone)).pantry).toEqual(one)
  })

  it('"Plan it" on both at once plans one dinner', async () => {
    const { ipad, phone, item } = await home()
    for (const d of [ipad, phone]) {
      expect((await planLeftover(createRepos(d.db), { itemId: item.id, date: TODAY, today: TODAY })).outcome).toBe('planned')
    }
    await syncUntilQuiet([ipad, phone])
    const after = await state(ipad)
    expect(after).toEqual(await state(phone))
    expect(after.meals).toEqual([[TODAY, 'dinner', 'Beef stew (leftovers)', null]])
    expect(after.pantry).toHaveLength(1)
  })

  it('plans nothing over a dinner, from leftovers that are gone, past their date, or for a day that is over', async () => {
    const { ipad, item } = await home()
    const repos = createRepos(ipad.db)
    const plan = async (date: string, today = TODAY) => (await planLeftover(repos, { itemId: item.id, date, today })).outcome
    expect(await plan('2026-12-05')).toBe('past_date')
    expect(await plan('2026-11-30')).toBe('over')
    expect(await plan(TODAY)).toBe('planned')
    expect(await plan(TODAY)).toBe('taken')
    await markUsedUp(repos, item.id)
    expect(await plan('2026-12-02')).toBe('used_up')
    expect(await markUsedUp(repos, item.id)).toBeNull()
  })

  it('Undo leaves the same dish alone when it was saved anew meanwhile', async () => {
    const { ipad, item } = await home()
    const repos = createRepos(ipad.db)
    const removed = (await markUsedUp(repos, item.id))!
    await save(ipad, '2026-12-09')
    await putBackLeftover(repos, removed)
    expect((await state(ipad)).pantry).toEqual([['Beef stew (leftovers)', 'Leftovers', '2026-12-09']])
  })

  it('saving the same dish again states the new date', async () => {
    const { ipad } = await home()
    await save(ipad, '2026-12-09')
    expect((await state(ipad)).pantry).toEqual([['Beef stew (leftovers)', 'Leftovers', '2026-12-09']])
  })
})
