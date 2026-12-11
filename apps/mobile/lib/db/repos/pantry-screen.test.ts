import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import type { Repos } from './types'
import {
  addConfirmation,
  draftFromItem,
  editConfirmation,
  expiringItems,
  findByName,
  planAddLine,
  planEdit,
  plusOneQuantity,
  restoreInput,
  restorePlan,
} from '../../pantry-view'

// lib/utils imports the React Native polyfill (Flow source); Node has crypto already.
vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('./index')

let db: ReturnType<typeof openNodeDriver>
let repos: Repos

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home')`)
  repos = createRepos(db)
})
afterEach(() => db.close())

/** What the Add button does: parse the line, upsert in mode 'add', build the message. */
async function addLine(line: string, options = {}) {
  const plan = planAddLine(line, options)
  if (!plan.ok) throw new Error(plan.error)
  const before = findByName(await repos.pantry.list('h1'), plan.input.name)
  const after = await repos.pantry.upsert({ household_id: 'h1', ...plan.input })
  return { after, message: addConfirmation(plan, before, after) }
}

describe('Pantry screen flows on the repo', () => {
  it('adds a new item from a line, then adds to it with the quoted confirmation', async () => {
    const first = await addLine('1 lb chicken thighs', { category: 'Meat', expires_on: '2026-12-20' })
    expect(first.message).toBe('Added chicken thighs (1 lb)')
    expect(first.after).toMatchObject({ name: 'chicken thighs', quantity: '1', unit: 'lb', category: 'Meat' })

    const second = await addLine('2 lb chicken thighs', { expires_on: '2026-12-15' })
    expect(second.message).toBe('Added 2 lb to chicken thighs (now 3 lb)')
    expect(second.after.id).toBe(first.after.id)
    // The earlier expiry wins in mode 'add'; the category is kept when not given.
    expect(second.after).toMatchObject({ quantity: '3', unit: 'lb', expires_on: '2026-12-15', category: 'Meat' })
    expect(await repos.pantry.list('h1')).toHaveLength(1)
  })

  it('adds across compatible units and folds a plural or case variant onto one item', async () => {
    await addLine('500 g flour')
    const { after, message } = await addLine('1 kg Flour')
    expect(after).toMatchObject({ quantity: '1.5', unit: 'kg' })
    expect(message).toBe('Added 1 kg to flour (now 1.5 kg)')
    await addLine('2 eggs')
    const eggs = await addLine('Egg')
    expect(eggs.message).toBe('eggs is already in your pantry')
    expect(eggs.after.quantity).toBe('2')
  })

  it('a bare number adds in the existing unit', async () => {
    await addLine('2 kg rice')
    const { after } = await addLine('3 rice')
    expect(after).toMatchObject({ quantity: '5', unit: 'kg' })
  })

  it('sets the amount exactly (lower, zero) and clears the expiry with an edit', async () => {
    const { after } = await addLine('5 lb potatoes', { expires_on: '2026-12-30' })
    const plan = planEdit(after, { ...draftFromItem(after), quantity: '2', expires_on: '' }, [after])
    if (!plan.ok) throw new Error(plan.error)
    const saved = (await repos.pantry.update(after.id, plan.patch))!
    expect(saved).toMatchObject({ quantity: '2', unit: 'lb', expires_on: null })
    expect(editConfirmation(plan, saved)).toBe('Saved potatoes')

    const zero = planEdit(saved, { ...draftFromItem(saved), quantity: '0' }, [saved])
    if (!zero.ok) throw new Error(zero.error)
    expect((await repos.pantry.update(saved.id, zero.patch))!.quantity).toBe('0')
  })

  it('"set" through upsert replaces where "add" would sum', async () => {
    await addLine('3 lb rice')
    const set = await repos.pantry.upsert({ household_id: 'h1', name: 'rice', quantity: '1', unit: 'lb', mode: 'set' })
    expect(set.quantity).toBe('1')
  })

  it('marks a staple and clears the category with an edit', async () => {
    const { after } = await addLine('salt', { category: 'Spices' })
    const plan = planEdit(after, { ...draftFromItem(after), is_staple: true, category: '' }, [after])
    if (!plan.ok) throw new Error(plan.error)
    expect(await repos.pantry.update(after.id, plan.patch)).toMatchObject({ is_staple: true, category: null })
  })

  it('+1 is an add of 1: it sums onto the stored amount, in its unit, even from a stale row', async () => {
    const { after } = await addLine('2 cans tomatoes')
    expect(plusOneQuantity(after)).not.toBeNull()
    const plusOne = () => repos.pantry.upsert({ household_id: 'h1', name: after.name, quantity: '1', mode: 'add' })
    expect(await plusOne()).toMatchObject({ quantity: '3', unit: 'can' })
    // Two quick taps on the same stale row (it still shows 2) both count.
    expect(await plusOne()).toMatchObject({ quantity: '4', unit: 'can' })
  })

  it('a rename onto another item folds the two, and the plan warned of it', async () => {
    const milk = (await addLine('1 l milk', { category: 'Dairy' })).after
    const oat = (await addLine('1 l oat milk')).after
    // The oldest row survives a fold; make the order explicit (both rows may share a millisecond).
    await db.run(`UPDATE pantry_items SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?`, [milk.id])
    const plan = planEdit(oat, { ...draftFromItem(oat), name: 'Milk', quantity: '4' }, await repos.pantry.list('h1'))
    if (!plan.ok) throw new Error(plan.error)
    expect(plan.mergesWith?.id).toBe(milk.id)
    const saved = (await repos.pantry.update(oat.id, plan.patch))!
    expect(saved.id).toBe(milk.id)
    expect(saved).toMatchObject({ name: 'milk', quantity: '4' })
    expect(editConfirmation(plan, saved)).toBe('Merged into milk')
    expect(await repos.pantry.list('h1')).toHaveLength(1)
  })

  it('a rename-merge keeps the other item\'s amount, category, expiry and staple flag', async () => {
    const eggs = (await addLine('12 eggs', { category: 'Dairy', expires_on: '2026-12-20' })).after
    await repos.pantry.update(eggs.id, { is_staple: true })
    const large = await repos.pantry.upsert({ household_id: 'h1', name: 'brown eggs', quantity: '6' })
    await db.run(`UPDATE pantry_items SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?`, [eggs.id])
    const all = await repos.pantry.list('h1')
    const plan = planEdit(large, { ...draftFromItem(large), name: 'Eggs' }, all)
    if (!plan.ok) throw new Error(plan.error)
    expect(plan.mergesWith?.id).toBe(eggs.id)
    expect(plan.patch).toEqual({ name: 'Eggs' })
    const saved = (await repos.pantry.update(large.id, plan.patch))!
    expect(editConfirmation(plan, saved)).toBe('Merged into eggs')
    expect(saved.id).toBe(eggs.id)
    // Both items had a bare count (no unit), so the amounts add up; nothing else is overwritten.
    expect(saved).toMatchObject({ name: 'eggs', quantity: '18', category: 'Dairy', expires_on: '2026-12-20', is_staple: true })
    expect(await repos.pantry.list('h1')).toHaveLength(1)
  })

  it('Used up removes the item and Undo restores it with the same id', async () => {
    const { after } = await addLine('2 lb rice', { category: 'Dry goods', expires_on: '2027-01-01' })
    expect(await repos.pantry.remove(after.id)).toBe(true)
    expect(await repos.pantry.list('h1')).toHaveLength(0)
    const restored = await repos.pantry.upsert(restoreInput(after))
    expect(restored).toMatchObject({
      id: after.id,
      name: 'rice',
      quantity: '2',
      unit: 'lb',
      category: 'Dry goods',
      expires_on: '2027-01-01',
    })
  })

  it('Undo after the name was added again merges instead of overwriting', async () => {
    const old = (await addLine('5 lb rice', { expires_on: '2027-02-01' })).after
    await repos.pantry.remove(old.id)
    const fresh = (await addLine('2 lb rice', { expires_on: '2027-03-01' })).after
    const current = (await repos.pantry.list('h1')).find((i) => i.name_key === old.name_key)
    const restored = await repos.pantry.upsert(restorePlan(old, current))
    expect(restored.id).toBe(fresh.id)
    expect(restored).toMatchObject({ quantity: '7', unit: 'lb', expires_on: '2027-02-01' })
    expect(await repos.pantry.list('h1')).toHaveLength(1)
  })

  it('the screen-side expiring list matches pantry.expiringSoon, expired items included', async () => {
    await addLine('milk', { expires_on: '2026-12-08' })
    await addLine('yogurt', { expires_on: '2026-12-10' })
    await addLine('cheese', { expires_on: '2026-12-17' })
    await addLine('butter', { expires_on: '2026-12-18' })
    await addLine('salt')
    for (const today of ['2026-12-09', '2026-12-10', '2026-12-11']) {
      const fromRepo = await repos.pantry.expiringSoon('h1', 7, today)
      expect(expiringItems(await repos.pantry.list('h1'), today, 7).map((i) => i.id)).toEqual(fromRepo.map((i) => i.id))
    }
    expect((await repos.pantry.expiringSoon('h1', 7, '2026-12-10')).map((i) => i.name)).toEqual(['milk', 'yogurt', 'cheese'])
  })
})
