import { describe, expect, it } from 'vitest'
import { householdDateKey } from './dates'
import type { PantryItemRecord } from './db/rows'
import {
  EXPIRING_SOON_DAYS,
  UNCATEGORIZED,
  addConfirmation,
  addDaysKey,
  addYearsKey,
  expiryHint,
  expiryProblem,
  expiryRange,
  daysUntil,
  deleteConfirmation,
  draftFromItem,
  editConfirmation,
  expiringItems,
  expiryLabel,
  expiryStatus,
  isDraftDirty,
  filterPantry,
  findByName,
  formatStoredAmount,
  groupByCategory,
  planAddLine,
  planEdit,
  plusOneQuantity,
  restoreInput,
  shouldConfirmLeave,
  restorePlan,
  usedCategories,
  type AddLinePlan,
} from './pantry-view'

let n = 0
const item = (over: Partial<PantryItemRecord> & { name: string }): PantryItemRecord => ({
  id: `id${++n}`,
  household_id: 'h1',
  name_key: over.name.toLowerCase(),
  quantity: null,
  unit: null,
  category: null,
  expires_on: null,
  is_staple: false,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  ...over,
})

const okPlan = (line: string, o = {}) => {
  const p = planAddLine(line, o)
  if (!p.ok) throw new Error(p.error)
  return p
}

describe('dates', () => {
  it('adds days across month and year ends', () => {
    expect(addDaysKey('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDaysKey('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('counts whole days, negative once past', () => {
    expect(daysUntil('2026-12-10', '2026-12-10')).toBe(0)
    expect(daysUntil('2026-12-13', '2026-12-10')).toBe(3)
    expect(daysUntil('2026-12-08', '2026-12-10')).toBe(-2)
  })
  it('classifies expiry', () => {
    const t = '2026-12-10'
    expect(expiryStatus(null, t)).toBe('none')
    expect(expiryStatus('2026-12-09', t)).toBe('expired')
    expect(expiryStatus('2026-12-10', t)).toBe('today')
    expect(expiryStatus('2026-12-17', t)).toBe('soon')
    expect(expiryStatus('2026-12-18', t)).toBe('ok')
  })
  it('words the label', () => {
    const t = '2026-12-10'
    expect(expiryLabel(null, t)).toBe('')
    expect(expiryLabel('2026-12-09', t)).toBe('Expired yesterday')
    expect(expiryLabel('2026-12-05', t)).toBe('Expired 5 days ago')
    expect(expiryLabel('2026-12-10', t)).toBe('Expires today')
    expect(expiryLabel('2026-12-11', t)).toBe('Expires tomorrow')
    expect(expiryLabel('2026-12-14', t)).toBe('Expires in 4 days')
    expect(expiryLabel('2027-01-01', t)).toBe('Expires 2027-01-01')
  })
})

describe('typed expiry range', () => {
  const t = '2026-12-10'
  it('moves a year and handles 29 February', () => {
    expect(addYearsKey('2028-02-29', 1)).toBe('2029-02-28')
    expect(addYearsKey('2026-12-10', -1)).toBe('2025-12-10')
    expect(expiryRange(t)).toEqual({ min: '2025-12-10', max: '2031-12-10' })
  })
  it('accepts blank and dates inside the range, past ones with a hint', () => {
    expect(expiryProblem('', t)).toBeNull()
    expect(expiryProblem('2026-12-20', t)).toBeNull()
    expect(expiryProblem('2031-12-10', t)).toBeNull()
    expect(expiryProblem('2025-12-10', t)).toBeNull()
    expect(expiryHint('2026-12-20', t)).toBeNull()
    expect(expiryHint('2026-12-10', t)).toBeNull()
    expect(expiryHint('2026-12-09', t)).toMatch(/passed/)
    expect(expiryHint('', t)).toBeNull()
  })
  it('refuses a slipped year, a far past date and a bad format', () => {
    expect(expiryProblem('2062-12-20', t)).toMatch(/between 2025-12-10 and 2031-12-10/)
    expect(expiryProblem('0026-12-20', t)).toMatch(/between/)
    expect(expiryProblem('2025-12-09', t)).toMatch(/between/)
    expect(expiryProblem('12/20/2026', t)).toMatch(/YYYY-MM-DD/)
    expect(expiryHint('2062-12-20', t)).toBeNull()
  })
  it('is enforced by the add line and the edit plan when today is given', () => {
    expect(planAddLine('milk', { expires_on: '2062-12-20', today: t }).ok).toBe(false)
    expect(planAddLine('milk', { expires_on: '2062-12-20' }).ok).toBe(true)
    expect(planAddLine('milk', { expires_on: '2026-12-20', today: t }).ok).toBe(true)
    const old = item({ name: 'rice', expires_on: '2019-01-01' })
    // An expiry the item already has is left alone; a changed one is checked.
    expect(planEdit(old, draftFromItem(old), [old], t).ok).toBe(true)
    expect(planEdit(old, { ...draftFromItem(old), expires_on: '2062-01-01' }, [old], t).ok).toBe(false)
    expect(planEdit(old, { ...draftFromItem(old), expires_on: '' }, [old], t).ok).toBe(true)
  })
})

describe('expiring soon around household midnight', () => {
  // 2026-12-11T04:30Z is still the 10th in New York (23:30) and already the 11th in Berlin.
  const instant = new Date('2026-12-11T04:30:00Z')
  const items = [item({ name: 'milk', expires_on: '2026-12-10' }), item({ name: 'cheese', expires_on: '2026-12-18' })]

  it('uses the household date, not the device or UTC date', () => {
    const ny = householdDateKey(instant, 'America/New_York')
    const berlin = householdDateKey(instant, 'Europe/Berlin')
    expect(ny).toBe('2026-12-10')
    expect(berlin).toBe('2026-12-11')
    expect(expiryStatus('2026-12-10', ny)).toBe('today')
    expect(expiryStatus('2026-12-10', berlin)).toBe('expired')
    // 7-day window: the 18th is 8 days out from the 10th (NY) but 7 from the 11th (Berlin).
    expect(expiringItems(items, ny).map((i) => i.name)).toEqual(['milk'])
    expect(expiringItems(items, berlin).map((i) => i.name)).toEqual(['milk', 'cheese'])
  })

  it('rolls an item into the window exactly at the boundary', () => {
    const cheese = [item({ name: 'cheese', expires_on: '2026-12-17' })]
    expect(expiringItems(cheese, '2026-12-10', EXPIRING_SOON_DAYS)).toHaveLength(1)
    expect(expiringItems(cheese, '2026-12-09', EXPIRING_SOON_DAYS)).toHaveLength(0)
  })

  it('lists expired items first, soonest first then by name, and skips items with no expiry', () => {
    const list = [
      item({ name: 'b', expires_on: '2026-12-12' }),
      item({ name: 'a', expires_on: '2026-12-12' }),
      item({ name: 'old', expires_on: '2026-11-01' }),
      item({ name: 'none' }),
    ]
    expect(expiringItems(list, '2026-12-10').map((i) => i.name)).toEqual(['old', 'a', 'b'])
  })
})

describe('filter and group', () => {
  const list = [
    item({ name: 'Rice', category: 'Dry goods', is_staple: true }),
    item({ name: 'chicken thighs', category: 'meat' }),
    item({ name: 'Beef mince', category: 'Meat' }),
    item({ name: 'Zucchini' }),
    item({ name: 'apples', category: 'Produce' }),
  ]
  it('filters by name or category, case-insensitive', () => {
    expect(filterPantry(list, { search: 'RIC' }).map((i) => i.name)).toEqual(['Rice'])
    expect(filterPantry(list, { search: 'meat' }).map((i) => i.name).sort()).toEqual(['Beef mince', 'chicken thighs'])
    expect(filterPantry(list, { search: '  ' })).toHaveLength(5)
  })
  it('filters staples', () => {
    expect(filterPantry(list, { staplesOnly: true }).map((i) => i.name)).toEqual(['Rice'])
    expect(filterPantry(list, { staplesOnly: true, search: 'beef' })).toEqual([])
  })
  it('groups by category case-insensitively, uncategorized last, items by name', () => {
    const groups = groupByCategory(list)
    expect(groups.map((g) => g.title)).toEqual(['Dry goods', 'Meat', 'Produce', UNCATEGORIZED])
    expect(groups[1].items.map((i) => i.name)).toEqual(['Beef mince', 'chicken thighs'])
    expect(groups[3].items.map((i) => i.name)).toEqual(['Zucchini'])
  })
  it('has no uncategorized group when everything has a category, and none for an empty pantry', () => {
    expect(groupByCategory([item({ name: 'a', category: 'x' })]).map((g) => g.title)).toEqual(['x'])
    expect(groupByCategory([])).toEqual([])
  })
  it('lists used categories', () => {
    expect(usedCategories(list)).toEqual(['Dry goods', 'Meat', 'Produce'])
  })
})

describe('amount text', () => {
  it('formats stored amounts', () => {
    expect(formatStoredAmount('2', 'lb')).toBe('2 lb')
    expect(formatStoredAmount('1.5', 'cup')).toBe('1 1/2 cups')
    expect(formatStoredAmount('12', null)).toBe('12')
    expect(formatStoredAmount('a pinch', null)).toBe('a pinch')
    expect(formatStoredAmount('3', 'scoops')).toBe('3 scoops')
    expect(formatStoredAmount(null, null)).toBe('')
  })
})

describe('add line plan', () => {
  it('parses "2 lb chicken thighs" into an add upsert', () => {
    const p = okPlan('2 lb chicken thighs')
    expect(p.input).toEqual({ name: 'chicken thighs', quantity: '2', unit: 'lb', mode: 'add' })
    expect(p.amount).toBe('2 lb')
  })
  it('keeps optional expiry and category', () => {
    const p = okPlan('1 dozen eggs', { expires_on: ' 2026-12-24 ', category: '  Dairy  ' })
    expect(p.input).toMatchObject({ name: 'eggs', quantity: '12', expires_on: '2026-12-24', category: 'Dairy' })
  })
  it('adds a bare name without touching the amount', () => {
    const p = okPlan('eggs')
    expect(p.input).toEqual({ name: 'eggs', mode: 'add' })
    expect(p.amount).toBe('')
  })
  it('turns a bare count into a quantity with no unit', () => {
    expect(okPlan('3 onions').input).toMatchObject({ quantity: '3' })
    expect(okPlan('3 onions').input.unit).toBeUndefined()
  })
  it('refuses empty lines, no name, and a bad date', () => {
    expect(planAddLine('   ').ok).toBe(false)
    expect(planAddLine('2 lb').ok).toBe(false)
    const bad = planAddLine('eggs', { expires_on: '2026-02-30' })
    expect(bad.ok).toBe(false)
    const e = planAddLine('eggs', { expires_on: 'tomorrow' }) as Extract<AddLinePlan, { ok: false }>
    expect(e.error).toMatch(/YYYY-MM-DD/)
  })
})

describe('confirmation text', () => {
  const plan = okPlan('2 lb chicken thighs')
  const row = (over = {}) => item({ name: 'chicken thighs', quantity: '3', unit: 'lb', ...over })
  it('says what was added to an existing item and the new total', () => {
    expect(addConfirmation(plan, row({ quantity: '1' }), row())).toBe('Added 2 lb to chicken thighs (now 3 lb)')
  })
  it('names a new item with its amount', () => {
    expect(addConfirmation(plan, undefined, row({ quantity: '2' }))).toBe('Added chicken thighs (2 lb)')
    expect(addConfirmation(okPlan('eggs'), undefined, item({ name: 'eggs' }))).toBe('Added eggs')
  })
  it('says so when a bare name matches an existing item', () => {
    expect(addConfirmation(okPlan('chicken thighs'), row(), row())).toBe('chicken thighs is already in your pantry')
  })
  it('says "is now" when the amounts could not be added', () => {
    const flour = (over = {}) => item({ name: 'flour', quantity: '2', unit: 'cup', ...over })
    const p = okPlan('1 lb flour')
    expect(addConfirmation(p, flour(), flour({ quantity: '1', unit: 'lb' }))).toBe('flour is now 1 lb (was 2 cups)')
    const pinch = okPlan('2 lb flour')
    expect(addConfirmation(pinch, flour({ quantity: 'a pinch', unit: null }), flour({ quantity: '2', unit: 'lb' }))).toBe(
      'flour is now 2 lb (was a pinch)'
    )
    // Summed amounts and a zero amount are not replacements.
    expect(addConfirmation(p, flour({ quantity: '1', unit: 'lb' }), flour({ quantity: '2', unit: 'lb' }))).toBe(
      'Added 1 lb to flour (now 2 lb)'
    )
    expect(addConfirmation(p, flour({ quantity: '0', unit: 'lb' }), flour({ quantity: '1', unit: 'lb' }))).toBe(
      'Added 1 lb to flour (now 1 lb)'
    )
  })
  it('omits the total when the item has no amount', () => {
    expect(addConfirmation(plan, row(), row({ quantity: null, unit: null }))).toBe('Added 2 lb to chicken thighs')
  })
  it('words delete, edit and used-up messages', () => {
    expect(deleteConfirmation({ name: 'milk' }).message).toBe('Delete "milk" from the pantry?')
  })
  it('finds the existing item an add line lands on by name key', () => {
    const list = [item({ name: 'Eggs', name_key: 'egg' })]
    expect(findByName(list, 'egg')?.name).toBe('Eggs')
    expect(findByName(list, 'milk')).toBeUndefined()
  })
})

describe('edit plan', () => {
  const milk = item({ name: 'milk', name_key: 'milk', quantity: '2', unit: 'l', category: 'Dairy', expires_on: '2026-12-12' })
  const other = item({ name: 'oat milk', name_key: 'oat milk' })
  const ok = (draft: ReturnType<typeof draftFromItem>) => {
    const p = planEdit(milk, draft, [milk, other])
    if (!p.ok) throw new Error(p.error)
    return p
  }
  it('sets the amount exactly and leaves the name out when unchanged', () => {
    const p = ok({ ...draftFromItem(milk), quantity: '0.5' })
    // Only what changed is sent (the amount and its unit travel together).
    expect(p.patch).toEqual({ quantity: '0.5', unit: 'l' })
    expect(p.renamed).toBe(false)
    expect(ok(draftFromItem(milk)).patch).toEqual({})
  })
  it('clears the expiry, the category and the amount with blanks', () => {
    const p = ok({ ...draftFromItem(milk), quantity: '', unit: '', category: '', expires_on: '' })
    expect(p.patch).toEqual({ quantity: null, unit: null, category: null, expires_on: null })
  })
  it('marks a staple', () => {
    expect(ok({ ...draftFromItem(milk), is_staple: true }).patch).toEqual({ is_staple: true })
  })
  it('renames, and reports a collision with another item', () => {
    const p = ok({ ...draftFromItem(milk), name: '  Oat   milk ' })
    // A rename onto another item sends the name only: nothing else is stated, so the target's values survive the fold.
    expect(p.patch).toEqual({ name: 'Oat milk' })
    expect(p.renamed).toBe(true)
    expect(p.mergesWith?.id).toBe(other.id)
    expect(editConfirmation(p, { ...other, name: 'oat milk' })).toBe('Merged into oat milk')
    const q = ok({ ...draftFromItem(milk), name: 'whole milk' })
    expect(q.mergesWith).toBeNull()
    expect(editConfirmation(q, { ...milk, name: 'whole milk' })).toBe('Renamed to whole milk')
    expect(editConfirmation(ok(draftFromItem(milk)), milk)).toBe('Saved milk')
  })
  it('a case-only rename is a rename onto itself, not a collision', () => {
    const p = ok({ ...draftFromItem(milk), name: 'Milk' })
    expect(p.renamed).toBe(true)
    expect(p.mergesWith).toBeNull()
  })
  it('refuses a blank name, a bad amount and a bad date', () => {
    expect(planEdit(milk, { ...draftFromItem(milk), name: ' ' }, [milk]).ok).toBe(false)
    expect(planEdit(milk, { ...draftFromItem(milk), quantity: '1/0' }, [milk]).ok).toBe(false)
    expect(planEdit(milk, { ...draftFromItem(milk), quantity: '-2' }, [milk]).ok).toBe(false)
    expect(planEdit(milk, { ...draftFromItem(milk), expires_on: '12/12/2026' }, [milk]).ok).toBe(false)
    expect(planEdit(milk, { ...draftFromItem(milk), quantity: 'a splash' }, [milk]).ok).toBe(true)
  })
})

describe('unsaved edits', () => {
  const milk = item({ name: 'milk', quantity: '2', unit: 'l', category: 'Dairy', expires_on: '2026-12-12' })
  it('is clean for the stored values, with stray whitespace ignored', () => {
    expect(isDraftDirty(milk, draftFromItem(milk))).toBe(false)
    expect(isDraftDirty(milk, { ...draftFromItem(milk), name: ' milk ', quantity: ' 2' })).toBe(false)
  })
  it('is dirty after any field changes', () => {
    const d = draftFromItem(milk)
    expect(isDraftDirty(milk, { ...d, name: 'oat milk' })).toBe(true)
    expect(isDraftDirty(milk, { ...d, quantity: '3' })).toBe(true)
    expect(isDraftDirty(milk, { ...d, unit: '' })).toBe(true)
    expect(isDraftDirty(milk, { ...d, category: '' })).toBe(true)
    expect(isDraftDirty(milk, { ...d, expires_on: '' })).toBe(true)
    expect(isDraftDirty(milk, { ...d, is_staple: true })).toBe(true)
  })
})

describe('leaving the editor route', () => {
  it('asks only for unsaved edits, and not on the exit after a save or delete', () => {
    expect(shouldConfirmLeave({ dirty: false, leaving: false })).toBe(false)
    expect(shouldConfirmLeave({ dirty: true, leaving: false })).toBe(true)
    expect(shouldConfirmLeave({ dirty: true, leaving: true })).toBe(false)
  })
})

describe('quick actions', () => {
  it('+1 adds one, starts from 1, and is off for free text', () => {
    expect(plusOneQuantity({ quantity: '2' })).toBe('3')
    expect(plusOneQuantity({ quantity: '1/2' })).toBe('1.5')
    expect(plusOneQuantity({ quantity: null })).toBe('1')
    expect(plusOneQuantity({ quantity: '  ' })).toBe('1')
    expect(plusOneQuantity({ quantity: 'a pinch' })).toBeNull()
  })
  it('Undo with the name re-added merges in add mode instead of overwriting', () => {
    const old = item({ name: 'rice', quantity: '5', unit: 'lb', expires_on: '2027-01-01', is_staple: true })
    const now = item({ name: 'Rice', quantity: '2', unit: 'lb' })
    expect(restorePlan(old, undefined)).toEqual(restoreInput(old))
    expect(restorePlan(old, now)).toEqual({
      household_id: 'h1',
      name: 'Rice',
      quantity: '5',
      unit: 'lb',
      expires_on: '2027-01-01',
      is_staple: true,
      mode: 'add',
    })
    const bare = item({ name: 'salt' })
    expect(restorePlan(bare, item({ name: 'salt', is_staple: true }))).toEqual({
      household_id: 'h1',
      name: 'salt',
      mode: 'add',
    })
  })
  it('Undo restores every field in set mode with the same id', () => {
    const it1 = item({ name: 'rice', quantity: '2', unit: 'kg', category: 'Dry goods', expires_on: '2027-01-01', is_staple: true })
    expect(restoreInput(it1)).toEqual({
      household_id: 'h1',
      id: it1.id,
      name: 'rice',
      quantity: '2',
      unit: 'kg',
      category: 'Dry goods',
      expires_on: '2027-01-01',
      is_staple: true,
      mode: 'set',
    })
  })
})
