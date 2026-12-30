/**
 * Leftovers on two devices (docs/specs/recipe-ideas.md 3.3): a pantry item and a typed meal, which sync as both always
 * did, so two devices that do the same thing at once end the same.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { FakeCloudKit } from '../sync/testing/fake-cloudkit'
import { makePair, syncUntilQuiet, type SimDevice } from '../sync/testing/device'
import { markUsedUp, planLeftover, putBackLeftover, saveLeftovers, undoSaveLeftovers } from './leftover-actions'

const TODAY = '2026-12-01'
const save = (d: SimDevice, useBy = '2026-12-04', more: { byHand?: boolean; replace?: boolean; dish?: string; today?: string } = {}) =>
  saveLeftovers(createRepos(d.db), { dish: 'Beef stew', useBy, today: TODAY, byHand: false, replace: false, ...more })
/** A pantry item of the family that has the name of the leftovers and is none. */
const turkey = (d: SimDevice) =>
  createRepos(d.db).pantry.upsert({ household_id: 'h1', name: 'Turkey leftovers', quantity: '3', unit: 'lb', category: 'Frozen', expires_on: '2027-03-01' })
const full = async (d: SimDevice) => (await d.all('pantry_items')).map((p) => [p.name, p.quantity, p.unit, p.category, p.expires_on])
const state = async (d: SimDevice) => ({
  pantry: (await d.all('pantry_items')).map((p) => [p.name, p.category, p.expires_on]),
  meals: (await d.all('meals')).map((m) => [m.date, m.meal_type, m.title, m.recipe_id]),
})

async function home() {
  const pair = await makePair(new FakeCloudKit())
  const { item } = await save(pair.ipad)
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

  it('saving again keeps the earlier date of what is still there, unless a person set one', async () => {
    const { ipad } = await home()
    expect((await save(ipad, '2026-12-09')).item.expires_on).toBe('2026-12-04')
    expect((await save(ipad, '2026-12-09', { byHand: true })).item.expires_on).toBe('2026-12-09')
    expect((await state(ipad)).pantry).toEqual([['Beef stew (leftovers)', 'Leftovers', '2026-12-09']])
  })

  it('a date that has passed is replaced', async () => {
    const { ipad } = await home()
    expect((await save(ipad, '2026-12-09', { today: '2026-12-05' })).item.expires_on).toBe('2026-12-09')
  })

  it('an amount that the family wrote on the leftovers stays', async () => {
    const { ipad, item } = await home()
    await createRepos(ipad.db).pantry.update(item.id, { quantity: '2', unit: 'bowls', is_staple: true })
    const saved = await save(ipad)
    expect(await full(ipad)).toEqual([['Beef stew (leftovers)', '2', 'bowls', 'Leftovers', '2026-12-04']])
    expect(saved.item.is_staple).toBe(true)
  })

  it('an item that is no leftovers is taken over only when asked, and Undo gives it back', async () => {
    const { ipad } = await home()
    await turkey(ipad)
    const before = await full(ipad)
    await expect(save(ipad, '2026-12-04', { dish: 'Turkey' })).rejects.toThrow('has this name')
    expect(await full(ipad)).toEqual(before)

    const saved = await save(ipad, '2026-12-04', { dish: 'Turkey', replace: true })
    expect(await full(ipad)).toContainEqual(['Turkey leftovers', '3', 'lb', 'Leftovers', '2026-12-04'])
    expect(await undoSaveLeftovers(createRepos(ipad.db), saved)).toBe(true)
    expect(await full(ipad)).toEqual(before)
  })

  it('Undo of a new save removes it, and leaves what was changed since', async () => {
    const { ipad } = await home()
    const repos = createRepos(ipad.db)
    const chili = await save(ipad, '2026-12-04', { dish: 'Chili' })
    expect(await undoSaveLeftovers(repos, chili)).toBe(true)
    expect((await state(ipad)).pantry).toEqual([['Beef stew (leftovers)', 'Leftovers', '2026-12-04']])

    const again = await save(ipad, '2026-12-03', { byHand: true })
    await save(ipad, '2026-12-09', { byHand: true })
    expect(await undoSaveLeftovers(repos, again)).toBe(false)
    expect((await state(ipad)).pantry).toEqual([['Beef stew (leftovers)', 'Leftovers', '2026-12-09']])
  })

  it('saved again on both at once over an older portion ends the same, with the older date', async () => {
    const { ipad, phone } = await home()
    await save(ipad, '2026-12-06')
    await save(phone, '2026-12-07')
    await syncUntilQuiet([ipad, phone])
    const one = [['Beef stew (leftovers)', 'Leftovers', '2026-12-04']]
    expect((await state(ipad)).pantry).toEqual(one)
    expect((await state(phone)).pantry).toEqual(one)
  })

  it('an item taken over on both at once ends the same', async () => {
    const { ipad, phone } = await home()
    await turkey(ipad)
    await syncUntilQuiet([ipad, phone])
    await save(ipad, '2026-12-04', { dish: 'Turkey', replace: true })
    await save(phone, '2026-12-03', { dish: 'Turkey', replace: true, byHand: true })
    await syncUntilQuiet([ipad, phone])
    expect(await full(ipad)).toEqual(await full(phone))
    expect((await full(ipad)).filter((r) => r[0] === 'Turkey leftovers')).toHaveLength(1)
  })
})
