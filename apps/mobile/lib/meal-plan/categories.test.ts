import { describe, expect, it } from 'vitest'
import { colors } from '../../theme/colors'
import { mealEventTitle } from '../meal-event-time'
import {
  DEFAULT_CATEGORY_COLORS,
  DEFAULT_CATEGORY_NAMES,
  MEAL_CATEGORY_KEYS,
  SWATCH_KEYS,
  SWATCH_TOKENS,
  applyCategoriesChange,
  categoriesOf,
  categoryColor,
  categoryName,
  categoryNames,
  categoryTint,
  defaultOverrides,
  effectiveSlots,
  hasCustomNamesOrColors,
  hideConfirmMessage,
  readCategoryOverrides,
  resetNamesAndColors,
  shownCategories,
  toStoredCategories,
  validateCategoriesChange,
} from './categories'
import { applyMealPlanPatch, resolveMealPlanSettings, toStoredPatch, validateMealPlanPatch } from './settings'
import { optionsFromSettings, rowA11ySummary, slotLabel, slotName, actionA11yLabel, plannedSlots, formatSummary } from './review'

const base = defaultOverrides()
const errors = (input: unknown, current = base) => {
  const r = validateCategoriesChange(current, input)
  if (r.ok) throw new Error('expected an error')
  return r.errors.join(' | ')
}
const ok = (input: unknown, current = base) => {
  const r = validateCategoriesChange(current, input)
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r
}
const settingsWith = (categories: unknown, extra: Record<string, unknown> = {}) => ({ meal_plan: { categories, ...extra } })

describe('defaults', () => {
  it('names and colours follow the design (10.7)', () => {
    expect(DEFAULT_CATEGORY_NAMES).toEqual({ breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' })
    expect(DEFAULT_CATEGORY_COLORS).toEqual({ breakfast: 'saffron', lunch: 'basil', dinner: 'raspberry', snack: 'blueberry' })
    expect([...SWATCH_KEYS]).toEqual(['saffron', 'basil', 'raspberry', 'blueberry'])
  })

  it('a household that saved nothing gets four shown categories under their defaults', () => {
    for (const settings of [null, undefined, {}, { meal_plan: {} }, { meal_plan: { categories: 'x' } }]) {
      const cs = categoriesOf(settings)
      expect(cs.map((c) => [c.key, c.name, c.color, c.hidden])).toEqual([
        ['breakfast', 'Breakfast', 'saffron', false],
        ['lunch', 'Lunch', 'basil', false],
        ['dinner', 'Dinner', 'raspberry', false],
        ['snack', 'Snack', 'blueberry', false],
      ])
    }
  })

  it('every swatch has tokens in the classic palette', () => {
    for (const key of SWATCH_KEYS) {
      expect(colors[SWATCH_TOKENS[key].color as keyof typeof colors]).toMatch(/^#[0-9A-F]{6}$/)
      expect(colors[SWATCH_TOKENS[key].tint as keyof typeof colors]).toMatch(/^#[0-9A-F]{6}$/)
    }
    const dinner = categoriesOf({})[2]
    expect(categoryColor(colors, dinner)).toBe('#BE185D')
    expect(categoryTint(colors, dinner)).toBe(colors.mealRaspberryTint)
  })
})

describe('lenient read', () => {
  it('reads the documented shape', () => {
    const cs = categoriesOf(settingsWith({ snack: { name: ' Dessert ', color: 'raspberry' }, breakfast: { hidden: true } }))
    expect(cs.find((c) => c.key === 'snack')).toMatchObject({ name: 'Dessert', customName: 'Dessert', color: 'raspberry', hidden: false })
    expect(cs.find((c) => c.key === 'breakfast')).toMatchObject({ name: 'Breakfast', hidden: true })
  })

  it('recovers field by field from damaged storage', () => {
    const o = readCategoryOverrides({
      breakfast: { name: 7, color: 'hotpink', hidden: 'yes' },
      lunch: { name: 'x'.repeat(25), color: 'basil' },
      dinner: 'nope',
      snack: { name: '   ', hidden: true },
      brunch: { name: 'Brunch' },
    })
    expect(o.breakfast).toEqual({ name: null, color: null, hidden: false })
    expect(o.lunch).toEqual({ name: null, color: 'basil', hidden: false })
    expect(o.dinner).toEqual({ name: null, color: null, hidden: false })
    expect(o.snack).toEqual({ name: null, color: null, hidden: true })
  })

  it('keeps shown names distinct and never reads every category as hidden', () => {
    const o = readCategoryOverrides({ lunch: { name: 'dinner' }, snack: { name: 'Treat' } })
    expect(categoriesOf(settingsWith({ breakfast: { name: 'Lunch' } })).map((c) => c.name.toLowerCase())).toEqual(['breakfast', 'lunch', 'dinner', 'snack'])
    expect(o.snack.name).toBe('Treat')
    const all = readCategoryOverrides({ breakfast: { hidden: true }, lunch: { hidden: true }, dinner: { hidden: true }, snack: { hidden: true } })
    expect(MEAL_CATEGORY_KEYS.every((k) => !all[k].hidden)).toBe(true)
  })
})

describe('names that clash or hide', () => {
  it('the lenient read repeats the duplicate pass until stable (F4)', () => {
    const names = (raw: unknown) => categoriesOf(settingsWith(raw)).map((c) => c.name)
    expect(names({ breakfast: { name: 'Lunch' }, lunch: { name: 'Dinner' } })).toEqual(['Breakfast', 'Lunch', 'Dinner', 'Snack'])
    // A chain: each reset creates the next clash.
    const chain = names({ breakfast: { name: 'Lunch' }, lunch: { name: 'Dinner' }, dinner: { name: 'Snack' } })
    expect(new Set(chain.map((n) => n.toLowerCase())).size).toBe(4)
  })

  it('refuses a name with no visible character, and strips invisible ones (F5)', () => {
    expect(errors({ snack: { name: '\u200B' } })).toMatch(/at least one letter or number/)
    expect(errors({ snack: { name: '\u200B\u200D' } })).toMatch(/at least one letter or number/)
    expect(errors({ snack: { name: '...' } })).toMatch(/at least one letter or number/)
    expect(ok({ snack: { name: 'Des\u200Bsert' } }).result.snack.name).toBe('Dessert')
    // Whitespace only is an empty name: the default.
    expect(ok({ snack: { name: '   ' } }).result.snack.name).toBeNull()
    expect(categoriesOf(settingsWith({ snack: { name: '\u200B' } }))[3].name).toBe('Snack')
  })

  it('typing the default name stores nothing', () => {
    expect(ok({ dinner: { name: 'Dinner' } }).change).toEqual({ dinner: { name: null } })
  })
})

describe('strict write', () => {
  it('trims names, and an empty name restores the default', () => {
    const r = ok({ snack: { name: '  Dessert  ' }, lunch: { name: '   ' }, dinner: { name: null } })
    expect(r.change).toEqual({ snack: { name: 'Dessert' }, lunch: { name: null }, dinner: { name: null } })
    expect(r.result.snack.name).toBe('Dessert')
    const named = { ...base, lunch: { name: 'Midday', color: null, hidden: false } }
    expect(ok({ lunch: { name: '' } }, named).result.lunch.name).toBeNull()
  })

  it('accepts names of 1 to 24 characters only', () => {
    expect(ok({ snack: { name: 'x'.repeat(24) } }).result.snack.name).toHaveLength(24)
    expect(errors({ snack: { name: 'x'.repeat(25) } })).toMatch(/at most 24/)
    expect(errors({ snack: { name: 5 } })).toMatch(/must be text/)
  })

  it('names are unique, ignoring case, default names included', () => {
    expect(errors({ snack: { name: 'dinner' } })).toMatch(/already used by Dinner/)
    expect(errors({ snack: { name: 'Brunch' }, lunch: { name: 'BRUNCH' } })).toMatch(/already used/)
    // Swapping in one change is fine: the result is what counts.
    expect(ok({ breakfast: { name: 'Lunch' }, lunch: { name: 'Breakfast' } }).result.breakfast.name).toBe('Lunch')
    // A category may keep its own default name.
    expect(ok({ dinner: { name: 'dinner' } }).result.dinner.name).toBe('dinner')
  })

  it('limits colours to the four swatch keys and refuses unknown keys and fields', () => {
    expect(ok({ snack: { color: 'basil' } }).result.snack.color).toBe('basil')
    expect(errors({ snack: { color: '#FF0000' } })).toMatch(/use saffron, basil, raspberry, blueberry/)
    expect(errors({ snack: { color: 'teal' } })).toMatch(/color/)
    expect(errors({ brunch: { name: 'x' } })).toMatch(/unknown meal "brunch"/)
    expect(errors({ snack: { size: 3 } })).toMatch(/unknown setting "size"/)
    expect(errors({ snack: { hidden: 'yes' } })).toMatch(/true or false/)
    expect(errors('x')).toMatch(/must be an object/)
    expect(errors({ snack: 'x' })).toMatch(/must be an object/)
  })

  it('several categories may share a colour', () => {
    expect(ok({ lunch: { color: 'saffron' } }).result.lunch.color).toBe('saffron')
  })

  it('at least one category stays shown', () => {
    const three = applyCategoriesChange(base, { breakfast: { hidden: true }, lunch: { hidden: true }, dinner: { hidden: true } })
    expect(ok({ breakfast: { hidden: true } }).result.breakfast.hidden).toBe(true)
    expect(errors({ snack: { hidden: true } }, three)).toMatch(/at least one meal must stay shown/)
    expect(errors({ breakfast: { hidden: true }, lunch: { hidden: true }, dinner: { hidden: true }, snack: { hidden: true } })).toMatch(/stay shown/)
  })

  it('the stored patch removes defaults with null so storage never keeps one', () => {
    expect(toStoredCategories({ snack: { name: 'Dessert', color: 'basil', hidden: false }, lunch: { name: null, color: null, hidden: true } })).toEqual({
      snack: { name: 'Dessert', color: 'basil', hidden: null },
      lunch: { name: null, color: null, hidden: true },
    })
  })

  it('Reset restores names and colours and leaves hidden flags', () => {
    const changed = applyCategoriesChange(base, { snack: { name: 'Dessert', color: 'basil', hidden: true } })
    expect(hasCustomNamesOrColors(changed)).toBe(true)
    const back = applyCategoriesChange(changed, resetNamesAndColors())
    expect(back.snack).toEqual({ name: null, color: null, hidden: true })
    expect(hasCustomNamesOrColors(back)).toBe(false)
  })
})

describe('meal_plan settings patch', () => {
  it('a categories change leaves the other meal_plan keys alone and merges per category', () => {
    const r = validateMealPlanPatch({ categories: { snack: { name: 'Dessert' } } })
    if (!r.ok) throw new Error(r.errors.join())
    const stored = toStoredPatch(r.patch)
    expect(stored).toEqual({ meal_plan: { categories: { snack: { name: 'Dessert' } } } })
    expect(Object.keys((stored as { meal_plan: object }).meal_plan)).toEqual(['categories'])
  })

  it('checks a change against the saved categories when they are given', () => {
    const current = resolveMealPlanSettings(settingsWith({ lunch: { name: 'Midday' } }))
    const r = validateMealPlanPatch({ categories: { snack: { name: 'midday' } } }, current)
    expect(r.ok).toBe(false)
    expect(validateMealPlanPatch({ categories: { snack: { name: 'Dessert' } } }, current).ok).toBe(true)
  })

  it('applyMealPlanPatch shows the result the optimistic screen needs', () => {
    const next = applyMealPlanPatch(resolveMealPlanSettings({}), { categories: { dinner: { hidden: true } } })
    expect(next.categories.dinner.hidden).toBe(true)
    expect(next.slots).toEqual(['dinner'])
  })
})

describe('hidden categories in planning', () => {
  it('drops hidden slots and falls back to the FIRST shown category, not dinner', () => {
    const cs = categoriesOf(settingsWith({ dinner: { hidden: true } }))
    expect(effectiveSlots(['dinner'], cs)).toEqual(['breakfast'])
    expect(effectiveSlots(['dinner', 'lunch'], cs)).toEqual(['lunch'])
    const noBreakfast = categoriesOf(settingsWith({ dinner: { hidden: true }, breakfast: { hidden: true } }))
    expect(effectiveSlots(['dinner'], noBreakfast)).toEqual(['lunch'])
    expect(effectiveSlots(['dinner'], categoriesOf({}))).toEqual(['dinner'])
  })

  it('Plan my week starts from the shown slots: slots [dinner] with dinner hidden plans the first shown category', () => {
    const settings = resolveMealPlanSettings({ meal_plan: { slots: ['dinner'], categories: { dinner: { hidden: true } } } })
    expect(settings.slots).toEqual(['dinner'])
    expect(optionsFromSettings('2026-12-07', settings).slots).toEqual(['breakfast'])
    const hiddenFirst = resolveMealPlanSettings({ meal_plan: { slots: ['dinner'], categories: { dinner: { hidden: true }, breakfast: { hidden: true } } } })
    expect(optionsFromSettings('2026-12-07', hiddenFirst).slots).toEqual(['lunch'])
  })

  it('the grid shows only shown categories, in the fixed order', () => {
    const cs = categoriesOf(settingsWith({ lunch: { hidden: true }, snack: { name: 'Dessert' } }))
    expect(shownCategories(cs).map((c) => c.name)).toEqual(['Breakfast', 'Dinner', 'Dessert'])
  })
})

describe('names everywhere', () => {
  const cs = categoriesOf(settingsWith({ snack: { name: 'Dessert' } }))

  it('categoryName and categoryNames read the household names', () => {
    expect(categoryName(cs, 'snack')).toBe('Dessert')
    expect(categoryName(cs, 'brunch')).toBe('Meal')
    expect(categoryNames(cs).snack).toBe('Dessert')
  })

  it('a meal event with a blank title is named after the category', () => {
    expect(mealEventTitle({ title: '  ', meal_type: 'snack' }, 'Dessert')).toBe('Dessert')
    expect(mealEventTitle({ title: '', meal_type: 'snack' })).toBe('Snack')
    expect(mealEventTitle({ title: ' Cake ', meal_type: 'snack' }, 'Dessert')).toBe('Cake')
    expect(mealEventTitle({ title: '', meal_type: 'brunch' }, 'Dessert')).toBe('Meal')
  })

  it('Plan my week rows carry the names and say them aloud', () => {
    expect(slotLabel('snack')).toBe('Snack')
    expect(slotLabel('snack', categoryNames(cs))).toBe('Dessert')
    const row = { day: 'Tue 8', slot: 'snack' as const, slotText: 'Dessert', title: 'Cake' }
    expect(slotName('2026-12-08', 'snack', { snack: 'Dessert' })).toBe('Tue 8 Dessert')
    expect(slotName('2026-12-08', 'snack')).toBe('Tue 8 snack')
    expect(actionA11yLabel(row, 'swap')).toBe('Swap Tue 8 Dessert, Cake')
    expect(actionA11yLabel({ ...row, slotText: 'Snack' }, 'swap')).toBe('Swap Tue 8 snack, Cake')
    expect(rowA11ySummary({ ...row, status: 'proposal', locked: false, replacesTitle: null, coverage: null } as never)).toBe('Tue 8 Dessert: Cake')
  })
})

describe('a plan never reads or writes a hidden category (F7)', () => {
  it('plannedSlots drops hidden slots and falls back to the first shown one', () => {
    expect(plannedSlots({ slots: ['dinner', 'lunch'] }, { hiddenSlots: ['dinner'] })).toEqual(['lunch'])
    expect(plannedSlots({ slots: ['dinner'] }, { hiddenSlots: ['dinner'] })).toEqual(['breakfast'])
    expect(plannedSlots({ slots: ['dinner'] }, { hiddenSlots: ['breakfast', 'dinner'] })).toEqual(['lunch'])
    expect(plannedSlots({ slots: ['dinner'] }, {})).toEqual(['dinner'])
  })

  it('the result screen names the category the household uses (F3)', () => {
    const summary = {
      meals: { created: 1, replaced: 1, unchanged: 0, skipped: 0 },
      events: { created: 0, existing: 0, skipped: 0 },
      groceries: null,
      skipped: [],
      slots: [{ date: '2026-12-08', slot: 'dinner', status: 'replaced', title: 'Pasta', previousTitle: 'Soup' }],
    } as never
    expect(JSON.stringify(formatSummary(summary, null, { dinner: 'Supper' }))).toContain('Tue 8 Supper: Pasta replaced Soup')
    expect(JSON.stringify(formatSummary(summary, null))).toContain('Tue 8 dinner: Pasta replaced Soup')
  })
})

describe('words', () => {
  it('the hide confirmation names the category and the count', () => {
    expect(hideConfirmMessage('Snack', 3)).toBe(
      'Snack has 3 planned meals from today on. They stay saved and come back when you show Snack again. Until then they are not shown on the meal planner and not added to the shopping list.'
    )
    expect(hideConfirmMessage('Snack', 1)).toMatch(/^Snack has 1 planned meal from today on\. It stays saved and comes back/)
  })
})
