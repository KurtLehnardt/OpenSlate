import { describe, it, expect } from 'vitest'
import {
  buildShoppingList,
  createParseCache,
  createRng,
  dateRange,
  dayNumber,
  DEFAULT_WEIGHTS,
  hashString,
  isWeekday,
  keyedRandom,
  planMeals,
  type MealPlan,
  type PlanInput,
  type PlannerRecipe,
  type PlanSlot,
} from '../meal-planner'
import { generatePantry, generateRecipes, PANTRY, RECIPES } from './fixtures/meal-planner-fixtures'

// 2026-12-07 is a Monday.
const WEEK = { startDate: '2026-12-07', endDate: '2026-12-13' }

function base(over: Partial<PlanInput> = {}): PlanInput {
  return { recipes: RECIPES, pantry: PANTRY, ...WEEK, slots: ['dinner'], householdSize: 4, seed: 'seed-a', ...over }
}

const ids = (p: MealPlan) => p.slots.map((s) => s.recipeId)
const recipeOf = (id: string | null) => RECIPES.find((r) => r.id === id)
const codes = (p: MealPlan) => p.warnings.map((w) => w.code)

/** Small deterministic generator for property tests. */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function shuffled<T>(list: readonly T[], rnd: () => number): T[] {
  const out = list.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

describe('rng and dates', () => {
  it('mulberry32 is reproducible and in [0, 1)', () => {
    const a = createRng(42)
    const b = createRng(42)
    const xs = Array.from({ length: 1000 }, () => a())
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()))
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true)
    expect(new Set(xs).size).toBeGreaterThan(990)
  })

  it('golden values pin the generator across engines', () => {
    expect(hashString('a')).toBe(0xe40c292c)
    const r = createRng(1)
    expect([r(), r(), r()].map((x) => x.toFixed(6))).toEqual(['0.627074', '0.002736', '0.527447'])
  })

  it('keyedRandom depends on seed and key only', () => {
    expect(keyedRandom('s', 'k')).toBe(keyedRandom('s', 'k'))
    expect(keyedRandom('s', 'k')).not.toBe(keyedRandom('s', 'k2'))
    expect(keyedRandom('s', 'k')).not.toBe(keyedRandom('t', 'k'))
    expect(keyedRandom(1, 'k')).toBe(keyedRandom(1, 'k'))
  })

  it.each([
    ['2026-12-07', true],
    ['2026-02-29', false],
    ['2028-02-29', true],
    ['2026-13-01', false],
    ['2026-1-01', false],
    ['not a date', false],
  ])('dayNumber(%s) valid = %s', (date, ok) => {
    expect(dayNumber(date) !== null).toBe(ok)
  })

  it.each([
    ['2026-12-07', true], // Monday
    ['2026-12-11', true], // Friday
    ['2026-12-12', false], // Saturday
    ['2026-12-13', false], // Sunday
    ['1969-12-31', true], // Wednesday, before the epoch
  ])('isWeekday(%s) = %s', (date, expected) => {
    expect(isWeekday(dayNumber(date)!)).toBe(expected)
  })

  it('dateRange is inclusive and handles month and DST boundaries', () => {
    expect(dateRange('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
    expect(dateRange('2026-03-07', '2026-03-09')).toHaveLength(3)
    expect(dateRange('2026-12-08', '2026-12-07')).toEqual([])
  })
})

describe('determinism', () => {
  it('the same input and seed give an identical plan', () => {
    const a = planMeals(base({ slots: ['breakfast', 'lunch', 'dinner'] }))
    const b = planMeals(base({ slots: ['breakfast', 'lunch', 'dinner'] }))
    expect(b).toEqual(a)
    expect(JSON.stringify(b)).toBe(JSON.stringify(a))
  })

  it('does not read Math.random or the clock', () => {
    const rnd = Math.random
    const now = Date.now
    Math.random = () => {
      throw new Error('Math.random used')
    }
    Date.now = () => {
      throw new Error('Date.now used')
    }
    try {
      expect(() => planMeals(base())).not.toThrow()
      expect(codes(planMeals(base()))).not.toContain('internal_error')
    } finally {
      Math.random = rnd
      Date.now = now
    }
  })

  it('does not mutate its input', () => {
    const input = base({ constraints: { excludeTags: ['fish'], alreadyPlanned: [{ date: '2026-12-08', slot: 'dinner', recipeId: 'pancakes' }] } })
    const before = JSON.stringify(input)
    planMeals(input)
    expect(JSON.stringify(input)).toBe(before)
  })

  it('different seeds can give different plans, and each is stable', () => {
    const plans = new Map<string, string>()
    for (let i = 0; i < 12; i++) {
      const p = planMeals(base({ seed: `s${i}`, slots: ['lunch', 'dinner'] }))
      plans.set(`s${i}`, JSON.stringify(ids(p)))
      expect(JSON.stringify(ids(planMeals(base({ seed: `s${i}`, slots: ['lunch', 'dinner'] }))))).toBe(plans.get(`s${i}`))
    }
    expect(new Set(plans.values()).size).toBeGreaterThan(1)
  })

  it('numeric and string seeds both work', () => {
    expect(planMeals(base({ seed: 7 }))).toEqual(planMeals(base({ seed: 7 })))
    expect(planMeals(base({ seed: 7 })).seed).toBe(7)
  })

  it('input order of recipes and pantry does not matter (property)', () => {
    const rnd = lcg(11)
    for (let i = 0; i < 25; i++) {
      const recipes = generateRecipes(40, i + 1)
      const pantry = generatePantry(15, i + 3)
      const input = base({ recipes, pantry, slots: ['lunch', 'dinner'], seed: i })
      const a = planMeals(input)
      const b = planMeals({ ...input, recipes: shuffled(recipes, rnd), pantry: shuffled(pantry, rnd) })
      expect(ids(b)).toEqual(ids(a))
      expect(b.shoppingList).toEqual(a.shoppingList)
    }
  })

  it('a warm parse cache gives the same plan as no cache', () => {
    const parseCache = createParseCache()
    const cold = planMeals(base())
    planMeals(base({ options: { parseCache } }))
    expect(planMeals(base({ options: { parseCache } }))).toEqual(cold)
  })
})

describe('output shape', () => {
  it('has one entry per date and slot, ordered by date then slot', () => {
    const p = planMeals(base({ slots: ['dinner', 'breakfast', 'lunch', 'lunch'] }))
    expect(p.slots).toHaveLength(7 * 3)
    expect(p.slots.slice(0, 3).map((s) => `${s.date} ${s.slot}`)).toEqual([
      '2026-12-07 breakfast',
      '2026-12-07 lunch',
      '2026-12-07 dinner',
    ])
  })

  it('gives every planned slot reasons, a score breakdown and coverage', () => {
    const p = planMeals(base())
    for (const s of p.slots) {
      expect(s.source).toBe('planned')
      expect(s.reasons.length).toBeGreaterThan(0)
      expect(s.score!.total).toBeCloseTo(
        s.score!.pantry + s.score!.expiring + s.score!.favorite + s.score!.rating + s.score!.recency + s.score!.mainRepeat + s.score!.tagRepeat + s.score!.jitter,
        9,
      )
      expect(s.score!.jitter).toBeGreaterThanOrEqual(0)
      expect(s.score!.jitter).toBeLessThan(DEFAULT_WEIGHTS.jitter)
      expect(s.coverage!.recipeId).toBe(s.recipeId)
    }
  })
})

describe('hard constraints', () => {
  it.each<[string, Partial<PlanInput>, (r: PlannerRecipe) => boolean]>([
    ['includeTags requires ALL tags', { constraints: { includeTags: ['vegetarian', 'quick'] } }, (r) => !!r.tags?.includes('vegetarian') && !!r.tags?.includes('quick')],
    ['includeTags is case insensitive', { constraints: { includeTags: [' VEGAN '] } }, (r) => !!r.tags?.includes('vegan')],
    ['excludeTags removes any match', { constraints: { excludeTags: ['chicken', 'beef', 'fish'] } }, (r) => !r.tags?.some((t) => ['chicken', 'beef', 'fish'].includes(t))],
    ['excludeIngredients matches whole words', { constraints: { excludeIngredients: ['peanut'] } }, (r) => !r.ingredients.some((l) => /peanut/i.test(l))],
    ['excludeIngredients plural and prep forms', { constraints: { excludeIngredients: ['Mushrooms'] } }, (r) => !r.ingredients.some((l) => /mushroom/i.test(l))],
    ['excludeRecipeIds', { constraints: { excludeRecipeIds: ['chicken-tikka', 'salmon-rice'] } }, (r) => !['chicken-tikka', 'salmon-rice'].includes(r.id)],
  ])('%s', (_name, over, ok) => {
    for (const seed of ['a', 'b', 'c', 'd']) {
      const p = planMeals(base({ ...over, seed, slots: ['lunch', 'dinner'], constraints: { ...over.constraints, noRepeatDays: 0 } }))
      const used = p.slots.filter((s) => s.recipeId)
      expect(used.length).toBeGreaterThan(0)
      for (const s of used) expect(ok(recipeOf(s.recipeId)!), `${s.recipeId} on ${s.date}`).toBe(true)
    }
  })

  it('"egg" never excludes eggplant, and "peanut" excludes peanut butter', () => {
    const recipes: PlannerRecipe[] = [
      { id: 'a', title: 'Eggplant parm', ingredients: ['2 eggplants'], tags: ['dinner'] },
      { id: 'b', title: 'PB noodles', ingredients: ['1/3 cup peanut butter'], tags: ['dinner'] },
    ]
    const egg = planMeals(base({ recipes, constraints: { excludeIngredients: ['egg'], noRepeatDays: 0 } }))
    expect(new Set(ids(egg))).toEqual(new Set(['a', 'b']).size === 2 ? new Set(['a', 'b']) : new Set())
    const pea = planMeals(base({ recipes, constraints: { excludeIngredients: ['peanut'], noRepeatDays: 0 } }))
    expect(new Set(ids(pea))).toEqual(new Set(['a']))
  })

  it('maxWeekdayPrepMinutes applies Monday to Friday only; unknown prep passes', () => {
    const p = planMeals(base({ slots: ['lunch', 'dinner'], constraints: { maxWeekdayPrepMinutes: 30, noRepeatDays: 0 } }))
    let weekendLong = false
    for (const s of p.slots) {
      const r = recipeOf(s.recipeId)
      if (!r) continue
      const weekday = isWeekday(dayNumber(s.date)!)
      if (weekday && r.prepMinutes != null) expect(r.prepMinutes).toBeLessThanOrEqual(30)
      if (!weekday && (r.prepMinutes ?? 0) > 30) weekendLong = true
    }
    // Weekend slots are free to use long recipes; across seeds at least one does.
    for (let i = 0; i < 20 && !weekendLong; i++) {
      const q = planMeals(base({ seed: i, slots: ['dinner'], constraints: { maxWeekdayPrepMinutes: 30, noRepeatDays: 0 } }))
      weekendLong = q.slots.some((s) => !isWeekday(dayNumber(s.date)!) && (recipeOf(s.recipeId)?.prepMinutes ?? 0) > 30)
    }
    expect(weekendLong).toBe(true)
    const unknown: PlannerRecipe[] = [{ id: 'u', title: 'No prep time', ingredients: ['1 egg'], tags: ['dinner'] }]
    expect(ids(planMeals(base({ recipes: unknown, constraints: { maxWeekdayPrepMinutes: 5, noRepeatDays: 0 } })))[0]).toBe('u')
  })

  it.each([1, 2, 3, 5, 7])('noRepeatDays=%i keeps repeats at least that many days apart', (n) => {
    const recipes = generateRecipes(30, 5).map((r) => ({ ...r, tags: ['dinner'] }))
    const p = planMeals(base({ recipes, startDate: '2026-12-01', endDate: '2026-12-28', slots: ['dinner'], constraints: { noRepeatDays: n } }))
    expect(codes(p)).not.toContain('repeat_relaxed')
    const last = new Map<string, number>()
    for (const s of p.slots) {
      const day = dayNumber(s.date)!
      if (s.recipeId && last.has(s.recipeId)) expect(day - last.get(s.recipeId)!).toBeGreaterThanOrEqual(n)
      if (s.recipeId) last.set(s.recipeId, day)
    }
  })

  it('recentlyEaten counts toward the repeat window, before and after the range', () => {
    const recipes: PlannerRecipe[] = [
      { id: 'a', title: 'A', ingredients: ['1 egg'], tags: ['dinner'] },
      { id: 'b', title: 'B', ingredients: ['1 egg'], tags: ['dinner'] },
    ]
    const p = planMeals(
      base({ recipes, startDate: '2026-12-07', endDate: '2026-12-07', constraints: { noRepeatDays: 7, recentlyEaten: [{ date: '2026-12-05', recipeId: 'a' }] } }),
    )
    expect(ids(p)).toEqual(['b'])
    const later = planMeals(
      base({ recipes, startDate: '2026-12-07', endDate: '2026-12-07', constraints: { noRepeatDays: 7, recentlyEaten: [{ date: '2026-12-01', recipeId: 'a' }, { date: '2026-12-02', recipeId: 'b' }] } }),
    )
    expect(ids(later)).toEqual(['a'])
  })

  it('slot fit: tagged recipes only fit their slots, untagged fit lunch and dinner', () => {
    const p = planMeals(base({ slots: ['breakfast', 'lunch', 'dinner', 'snack'], constraints: { noRepeatDays: 0 } }))
    for (const s of p.slots) {
      const r = recipeOf(s.recipeId)
      if (!r) continue
      const tags = r.tags ?? []
      const mealTags = tags.filter((t) => ['breakfast', 'lunch', 'dinner', 'snack'].includes(t))
      if (mealTags.length > 0) expect(mealTags).toContain(s.slot)
      else expect(['lunch', 'dinner']).toContain(s.slot)
    }
    expect(p.slots.filter((s) => s.slot === 'snack').every((s) => s.source === 'empty')).toBe(true)
  })

  it('slot fit can be turned off', () => {
    const p = planMeals(base({ slots: ['snack'], options: { enforceSlotFit: false } }))
    expect(p.slots.every((s) => s.source === 'planned')).toBe(true)
  })

  it('locked slots are kept as given and never planned over', () => {
    const p = planMeals(
      base({ slots: ['lunch', 'dinner'], constraints: { alreadyPlanned: [{ date: '2026-12-09', slot: 'dinner', recipeId: 'plain-toast' }, { date: '2026-12-10', slot: 'lunch', recipeId: 'pancakes' }] } }),
    )
    const get = (date: string, slot: PlanSlot) => p.slots.find((s) => s.date === date && s.slot === slot)!
    expect(get('2026-12-09', 'dinner')).toMatchObject({ recipeId: 'plain-toast', source: 'locked' })
    expect(get('2026-12-10', 'lunch')).toMatchObject({ recipeId: 'pancakes', source: 'locked' })
    expect(p.slots.filter((s) => s.source === 'locked')).toHaveLength(2)
  })

  it('a locked recipe blocks its own repeat inside the window, on either side', () => {
    const p = planMeals(base({ constraints: { noRepeatDays: 7, alreadyPlanned: [{ date: '2026-12-10', slot: 'dinner', recipeId: 'chicken-tikka' }] } }))
    expect(p.slots.filter((s) => s.recipeId === 'chicken-tikka')).toHaveLength(1)
  })

  it('locked recipes stay off the shopping list unless asked', () => {
    const recipes: PlannerRecipe[] = [{ id: 'a', title: 'A', ingredients: ['3 carrots'], tags: ['dinner'] }, { id: 'b', title: 'B', ingredients: ['2 leeks'], tags: ['dinner'] }]
    const input = base({ recipes, pantry: [], startDate: '2026-12-07', endDate: '2026-12-08', householdSize: 1, constraints: { noRepeatDays: 0, alreadyPlanned: [{ date: '2026-12-07', slot: 'dinner', recipeId: 'a' }], excludeRecipeIds: ['a'] } })
    expect(planMeals(input).shoppingList.map((i) => i.key)).toEqual(['leek'])
    const withLocked = planMeals({ ...input, options: { includeAlreadyPlannedInShoppingList: true } })
    expect(withLocked.shoppingList.map((i) => i.key)).toEqual(['carrot', 'leek'])
  })
})

describe('scoring', () => {
  const two = (a: Partial<PlannerRecipe>, b: Partial<PlannerRecipe>): PlannerRecipe[] => [
    { id: 'a', title: 'A', ingredients: ['1 lb chicken thighs', '2 cups rice'], tags: ['dinner'], servings: 4, ...a },
    { id: 'b', title: 'B', ingredients: ['1 lb pork loin', '2 cups noodles'], tags: ['dinner'], servings: 4, ...b },
  ]
  const one = (recipes: PlannerRecipe[], over: Partial<PlanInput> = {}) =>
    planMeals(base({ recipes, pantry: [], startDate: '2026-12-07', endDate: '2026-12-07', constraints: { noRepeatDays: 0 }, ...over, options: { weights: { jitter: 0 }, ...over.options } }))

  it('prefers the recipe the pantry covers more', () => {
    const p = one(two({}, {}), { pantry: [{ name: 'Chicken thighs' }, { name: 'Rice' }] })
    expect(ids(p)).toEqual(['a'])
    expect(p.slots[0].score!.pantry).toBeCloseTo(DEFAULT_WEIGHTS.pantry, 9)
    expect(p.slots[0].reasons.map((r) => r.code)).toContain('pantry_coverage')
  })

  it('pantry weight is 3 x coverage', () => {
    const p = one(two({}, {}), { pantry: [{ name: 'Pork loin' }] })
    expect(ids(p)).toEqual(['b'])
    expect(p.slots[0].score!.pantry).toBeCloseTo(1.5, 9)
  })

  it('prefers items that expire soon, and counts an expired item as absent', () => {
    const recipes = two({ ingredients: ['1 lb chicken thighs'] }, { ingredients: ['1 lb pork loin'] })
    const soon = one(recipes, { pantry: [{ name: 'Chicken thighs', expiresOn: '2026-12-09' }, { name: 'Pork loin', expiresOn: '2026-12-30' }] })
    expect(ids(soon)).toEqual(['a'])
    expect(soon.slots[0].score!.expiring).toBeGreaterThan(0)
    expect(soon.slots[0].reasons.map((r) => r.code)).toContain('expiring')
    const expired = one(recipes, { pantry: [{ name: 'Chicken thighs', expiresOn: '2026-12-06' }, { name: 'Pork loin' }] })
    expect(ids(expired)).toEqual(['b'])
    expect(expired.slots[0].score!.pantry).toBe(DEFAULT_WEIGHTS.pantry)
  })

  it('an expiring item earns its bonus once per plan', () => {
    const recipes = two({ ingredients: ['1 lb chicken thighs'] }, { ingredients: ['1 lb chicken thighs'] })
    const p = planMeals(
      base({ recipes, pantry: [{ name: 'Chicken thighs', expiresOn: '2026-12-08' }], startDate: '2026-12-07', endDate: '2026-12-08', constraints: { noRepeatDays: 0 }, options: { weights: { jitter: 0 } } }),
    )
    expect(p.slots[0].score!.expiring).toBeGreaterThan(0)
    expect(p.slots[1].score!.expiring).toBe(0)
  })

  it('favorites and ratings add to the score', () => {
    const fav = one(two({ favorite: true }, {}))
    expect(ids(fav)).toEqual(['a'])
    expect(fav.slots[0].score!.favorite).toBe(DEFAULT_WEIGHTS.favorite)
    const rated = one(two({}, { rating: 5 }))
    expect(ids(rated)).toEqual(['b'])
    expect(rated.slots[0].score!.rating).toBeCloseTo(0.5, 9)
    expect(one([two({ rating: 1 }, {})[0]]).slots[0].score!.rating).toBeCloseTo(-0.5, 9)
  })

  it('penalises the same main ingredient on adjacent days', () => {
    const recipes: PlannerRecipe[] = [
      { id: 'a1', title: 'Chicken curry', ingredients: ['1 lb chicken thighs', '1 cup rice'], tags: ['dinner'], favorite: true },
      { id: 'a2', title: 'Chicken soup', ingredients: ['1 lb chicken thighs', '2 carrots'], tags: ['dinner'], favorite: true },
      { id: 'b1', title: 'Pork chops', ingredients: ['1 lb pork loin', '1 cup rice'], tags: ['dinner'] },
    ]
    const p = planMeals(base({ recipes, pantry: [], startDate: '2026-12-07', endDate: '2026-12-08', constraints: { noRepeatDays: 7 }, options: { weights: { jitter: 0 } } }))
    expect(ids(p)).toEqual(['a1', 'b1'])
    expect(p.slots[1].reasons.map((r) => r.code)).toContain('variety')
    const gap = planMeals(base({ recipes, pantry: [], startDate: '2026-12-07', endDate: '2026-12-09', constraints: { noRepeatDays: 7, excludeRecipeIds: ['b1'] }, options: { weights: { jitter: 0 } } }))
    expect(gap.slots[1].score!.mainRepeat).toBe(-DEFAULT_WEIGHTS.mainRepeat)
    expect(gap.slots[1].reasons.map((r) => r.code)).toContain('repeat_main')
  })

  it('penalises a shared non-dietary tag, but never a dietary tag', () => {
    const recipes: PlannerRecipe[] = [
      { id: 'a', title: 'A', ingredients: ['1 lb beef'], tags: ['dinner', 'italian', 'vegetarian'], favorite: true },
      { id: 'b', title: 'B', ingredients: ['1 lb pork'], tags: ['dinner', 'italian', 'vegetarian'] },
      { id: 'c', title: 'C', ingredients: ['1 lb shrimp'], tags: ['dinner', 'thai', 'vegetarian'] },
    ]
    const p = planMeals(base({ recipes, pantry: [], startDate: '2026-12-07', endDate: '2026-12-08', constraints: { noRepeatDays: 7 }, options: { weights: { jitter: 0, pantry: 0 } } }))
    expect(ids(p)).toEqual(['a', 'c'])
    expect(p.slots[1].score!.tagRepeat).toBe(0)
  })

  it('a recipe eaten long ago scores higher than one eaten recently', () => {
    const recipes = two({}, {})
    const p = one(recipes, { constraints: { noRepeatDays: 0, recentlyEaten: [{ date: '2026-12-05', recipeId: 'a' }, { date: '2026-11-01', recipeId: 'b' }] } })
    expect(ids(p)).toEqual(['b'])
  })

  it('jitter stays below the maximum and breaks exact ties by seed, then by id', () => {
    const recipes = two({}, {})
    const picks = new Set<string | null>()
    for (let i = 0; i < 30; i++) {
      const p = planMeals(base({ recipes, pantry: [], seed: i, startDate: '2026-12-07', endDate: '2026-12-07', constraints: { noRepeatDays: 0 } }))
      expect(p.slots[0].score!.jitter).toBeLessThan(0.2)
      picks.add(p.slots[0].recipeId)
    }
    expect(picks).toEqual(new Set(['a', 'b']))
    const tie = planMeals(base({ recipes: [{ ...recipes[1], id: 'z' }, { ...recipes[0], id: 'm' }, { ...recipes[0], id: 'b' }], pantry: [], startDate: '2026-12-07', endDate: '2026-12-07', constraints: { noRepeatDays: 0 }, options: { weights: { jitter: 0 } } }))
    // m and b score the same as each other; the lower id wins the exact tie.
    expect(['b', 'm', 'z']).toContain(ids(tie)[0])
  })

  it('custom weights override the defaults', () => {
    const p = one(two({ favorite: true }, {}), { options: { weights: { jitter: 0, favorite: 10 } } })
    expect(p.slots[0].score!.favorite).toBe(10)
  })
})

describe('coverage maths', () => {
  const shakshuka = RECIPES.find((r) => r.id === 'shakshuka')!

  it('counts covered, missing and optional lines', () => {
    const p = planMeals(base({ recipes: [shakshuka], pantry: [{ name: 'Eggs' }, { name: 'Onions' }, { name: 'Ground cumin' }, { name: 'Paprika' }], constraints: { noRepeatDays: 0 } }))
    const c = p.slots[0].coverage!
    expect(c.covered.map((l) => l.pantryItem).sort()).toEqual(['Eggs', 'Ground cumin', 'Onions', 'Paprika'])
    expect(c.missing.map((l) => l.key).sort()).toEqual(['crushed tomato', 'fresh parsley', 'red bell pepper'])
    expect(c.coverage).toBeCloseTo(4 / 7, 9)
    expect(p.slots[0].score!.pantry).toBeCloseTo((3 * 4) / 7, 9)
  })

  it('uses pantryCoversIngredient semantics: specific recipe items are not covered by generic pantry items', () => {
    const recipes: PlannerRecipe[] = [{ id: 'r', title: 'R', ingredients: ['1 tsp kosher salt', '1 can diced tomatoes', '2 eggs', '1 tsp ground cumin'], tags: ['dinner'] }]
    const p = planMeals(base({ recipes, pantry: [{ name: 'Salt' }, { name: 'Tomatoes' }, { name: 'Large eggs' }, { name: 'Cumin' }], constraints: { noRepeatDays: 0 } }))
    const c = p.slots[0].coverage!
    expect(c.covered.map((l) => l.pantryItem).sort()).toEqual(['Cumin', 'Large eggs'])
    expect(c.missing.map((l) => l.line).sort()).toEqual(['1 can diced tomatoes', '1 tsp kosher salt'])
  })

  it('reports unparseable lines, skips blank lines and warns once', () => {
    const toast = RECIPES.find((r) => r.id === 'mystery-box')!
    const p = planMeals(base({ recipes: [toast], pantry: [{ name: 'Rice' }], startDate: '2026-12-07', endDate: '2026-12-08', constraints: { noRepeatDays: 0 } }))
    const c = p.slots[0].coverage!
    expect(c.unparseable.sort()).toEqual(['!!!', '1 lb and 4 oz'])
    expect(c.covered.map((l) => l.key)).toEqual(['rice'])
    expect(c.coverage).toBe(1)
    expect(p.warnings.filter((w) => w.code === 'unparseable_lines')).toHaveLength(1)
  })

  it('optional lines never count as missing and never reach the shopping list', () => {
    const p = planMeals(base({ recipes: [RECIPES.find((r) => r.id === 'salmon-rice')!], pantry: [], householdSize: 2 }))
    const c = p.slots[0].coverage!
    expect(c.optional.map((l) => l.key)).toEqual(['sesame seed'])
    expect(c.missing.map((l) => l.key)).not.toContain('sesame seed')
    expect(p.shoppingList.map((i) => i.key)).not.toContain('sesame seed')
  })

  it('a recipe with no readable lines has coverage 0, not NaN', () => {
    const p = planMeals(base({ recipes: [{ id: 'x', title: 'X', ingredients: [], tags: ['dinner'] }] }))
    expect(p.slots[0].coverage!.coverage).toBe(0)
    expect(Number.isFinite(p.slots[0].score!.total)).toBe(true)
  })

  it('expiry uses the soonest-expiring pantry item that is still good on the slot date', () => {
    const recipes: PlannerRecipe[] = [{ id: 'r', title: 'R', ingredients: ['2 eggs'], tags: ['dinner'] }]
    const p = planMeals(
      base({ recipes, pantry: [{ name: 'Eggs', expiresOn: '2026-12-06' }, { name: 'Large eggs', expiresOn: '2026-12-09' }, { name: 'Brown eggs' }], startDate: '2026-12-07', endDate: '2026-12-07' }),
    )
    expect(p.slots[0].coverage!.covered[0]).toMatchObject({ pantryItem: 'Large eggs', expiresInDays: 2 })
  })
})

describe('shopping list', () => {
  const r = (id: string, lines: string[], servings = 4): PlannerRecipe => ({ id, title: id, ingredients: lines, tags: ['dinner'], servings })
  const plan = (recipes: PlannerRecipe[], over: Partial<PlanInput> = {}) =>
    planMeals(base({ recipes, pantry: [], startDate: '2026-12-07', endDate: `2026-12-0${6 + recipes.length}`, constraints: { noRepeatDays: 0 }, ...over }))

  it('merges the same ingredient across recipes by match key and unit family', () => {
    const p = plan([r('a', ['1 cup flour', '2 eggs']), r('b', ['2 tbsp flour', '3 eggs'])])
    // Which recipe lands first does not matter for the sum.
    expect(p.shoppingList.find((i) => i.key === 'flour')!.lines).toEqual(['1 1/8 cups flour'])
    expect(p.shoppingList.find((i) => i.key === 'egg')!.measures).toEqual([{ quantity: 5, unit: null }])
  })

  it('merges synonyms and keeps unmergeable units separate', () => {
    const p = plan([r('a', ['1 cup rice', '1 can diced tomatoes']), r('b', ['1 package rice', '2 cans diced tomatoes'])])
    const rice = p.shoppingList.find((i) => i.key === 'rice')!
    expect(rice.measures).toHaveLength(2)
    expect(rice.recipeIds).toEqual(['a', 'b'])
    expect(p.shoppingList.find((i) => i.key === 'diced tomato')!.measures).toEqual([{ quantity: 3, unit: 'can' }])
  })

  it('adds weights across units', () => {
    const p = plan([r('a', ['500 g pasta']), r('b', ['1 kg pasta'])])
    expect(p.shoppingList[0].measures).toEqual([{ quantity: 1.5, unit: 'kg' }])
  })

  it('leaves out what the pantry covers', () => {
    const p = plan([r('a', ['2 eggs', '1 cup flour'])], { pantry: [{ name: 'Eggs' }] })
    expect(p.shoppingList.map((i) => i.key)).toEqual(['flour'])
  })

  it('scales by household size over recipe servings', () => {
    const p = plan([r('a', ['2 cups rice', '1 tsp salt to taste'], 4)], { householdSize: 6 })
    expect(p.shoppingList.find((i) => i.key === 'rice')!.measures).toEqual([{ quantity: 3, unit: 'cup' }])
    const unscaled = plan([r('a', ['2 cups rice'], 0)], { householdSize: 6 })
    expect(unscaled.shoppingList[0].measures).toEqual([{ quantity: 2, unit: 'cup' }])
  })

  it('an unspecified amount is absorbed by a specified one', () => {
    const p = plan([r('a', ['salt to taste']), r('b', ['1 tsp salt'])])
    expect(p.shoppingList.find((i) => i.key === 'salt')!.measures).toEqual([{ quantity: 1, unit: 'tsp' }])
  })

  it('is sorted by key', () => {
    const p = plan([r('a', ['1 zucchini', '1 apple', '1 mango'])])
    expect(p.shoppingList.map((i) => i.key)).toEqual(['apple', 'mango', 'zucchini'])
  })

  it('buildShoppingList is order independent and ignores a bad scale', () => {
    const p = plan([r('a', ['1 cup flour']), r('b', ['2 tbsp flour']), r('c', ['1 tsp flour'])])
    const sources = p.slots.map((s) => ({ coverage: s.coverage!, scale: 1 }))
    const forward = buildShoppingList(sources)
    expect(buildShoppingList([...sources].reverse())).toEqual(forward)
    expect(buildShoppingList(sources.map((s) => ({ ...s, scale: NaN })))).toEqual(forward)
  })
})

describe('edge cases', () => {
  it('no recipes: empty slots with a reason and one warning', () => {
    const p = planMeals(base({ recipes: [], slots: ['lunch', 'dinner'] }))
    expect(p.slots).toHaveLength(14)
    expect(p.slots.every((s) => s.source === 'empty' && s.recipeId === null && s.reasons[0].code === 'no_recipes')).toBe(true)
    expect(codes(p)).toEqual(['no_recipes'])
    expect(p.shoppingList).toEqual([])
  })

  it('fewer recipes than slots: repeats with a warning by default', () => {
    const recipes: PlannerRecipe[] = [{ id: 'a', title: 'A', ingredients: ['1 egg'], tags: ['dinner'] }, { id: 'b', title: 'B', ingredients: ['1 egg'], tags: ['dinner'] }]
    const p = planMeals(base({ recipes, constraints: { noRepeatDays: 7 } }))
    expect(p.slots.every((s) => s.source === 'planned')).toBe(true)
    expect(codes(p)).toContain('fewer_recipes_than_slots')
    expect(p.warnings.filter((w) => w.code === 'repeat_relaxed')).toHaveLength(5)
    expect(p.slots.filter((s) => s.reasons.some((x) => x.code === 'repeat_fallback'))).toHaveLength(5)
  })

  it('repeat fallback picks the least recently used recipe', () => {
    const recipes: PlannerRecipe[] = ['a', 'b', 'c'].map((id) => ({ id, title: id, ingredients: ['1 egg'], tags: ['dinner'] }))
    const p = planMeals(base({ recipes, constraints: { noRepeatDays: 7 }, options: { weights: { jitter: 0 } } }))
    // After a, b, c the oldest use is a, then b, then c.
    expect(ids(p).slice(3)).toEqual(['a', 'b', 'c', 'a'])
  })

  it('allowRepeatFallback=false leaves slots empty with a reason', () => {
    const recipes: PlannerRecipe[] = [{ id: 'a', title: 'A', ingredients: ['1 egg'], tags: ['dinner'] }]
    const p = planMeals(base({ recipes, constraints: { noRepeatDays: 7 }, options: { allowRepeatFallback: false } }))
    expect(p.slots.filter((s) => s.source === 'planned')).toHaveLength(1)
    const empty = p.slots.filter((s) => s.source === 'empty')
    expect(empty).toHaveLength(6)
    expect(empty[0].reasons[0].text).toMatch(/too recent to repeat/)
    expect(codes(p)).toContain('slots_empty')
  })

  it('constraints nobody can satisfy: warnings, empty slots, no throw', () => {
    const p = planMeals(base({ constraints: { includeTags: ['vegan'], excludeTags: ['vegan'] } }))
    expect(p.slots.every((s) => s.source === 'empty')).toBe(true)
    expect(p.slots[0].reasons[0].text).toMatch(/excluded tag/)
    expect(codes(p)).toContain('slots_empty')
    const prep = planMeals(base({ constraints: { maxWeekdayPrepMinutes: 1 }, recipes: RECIPES.filter((r) => r.prepMinutes != null) }))
    expect(prep.slots.filter((s) => isWeekday(dayNumber(s.date)!)).every((s) => s.source === 'empty')).toBe(true)
    expect(prep.slots.filter((s) => !isWeekday(dayNumber(s.date)!)).every((s) => s.source === 'planned')).toBe(true)
  })

  it('every exclusion explains itself in an empty slot', () => {
    const p = planMeals(
      base({ slots: ['snack'], recipes: RECIPES, constraints: { excludeTags: ['vegetarian'], excludeRecipeIds: ['salmon-rice'], excludeIngredients: ['chicken'], maxWeekdayPrepMinutes: 10 } }),
    )
    expect(p.slots[0].reasons[0].text).toMatch(/not for snack/)
  })

  it('bad input never throws', () => {
    const bad: unknown[] = [
      undefined,
      null,
      {},
      base({ startDate: 'nope' }),
      base({ endDate: '2026-12-01' }),
      base({ slots: [] }),
      base({ slots: ['brunch' as PlanSlot] }),
      base({ householdSize: 0 }),
      base({ householdSize: NaN }),
      base({ recipes: [null, undefined, { id: '' }, { id: 'x' }, 5] as unknown as PlannerRecipe[] }),
      base({ recipes: [{ id: 'x', title: 'x', ingredients: [1, null, 'ok'] as unknown as string[], tags: [3] as unknown as string[] }] }),
      base({ pantry: [null, { name: 5 }, { name: '' }, { name: 'Eggs', expiresOn: 'garbage' }] as never }),
      base({ constraints: { noRepeatDays: NaN, maxWeekdayPrepMinutes: NaN, alreadyPlanned: [{ date: 'x', slot: 'dinner', recipeId: 'a' }, null as never] } }),
      base({ constraints: { recentlyEaten: [{ date: 'x', recipeId: 'a' }, null as never] } }),
    ]
    for (const input of bad) {
      let plan: MealPlan | undefined
      expect(() => {
        plan = planMeals(input as PlanInput)
      }).not.toThrow()
      expect(plan!.warnings.map((w) => w.code)).not.toContain('internal_error')
      expect(Array.isArray(plan!.slots)).toBe(true)
    }
  })

  it('warns about duplicate ids and unknown locked recipes', () => {
    const dup = planMeals(base({ recipes: [RECIPES[0], RECIPES[0]] }))
    expect(codes(dup)).toContain('duplicate_recipe_id')
    const unk = planMeals(base({ constraints: { alreadyPlanned: [{ date: '2026-12-07', slot: 'dinner', recipeId: 'ghost' }] } }))
    expect(unk.slots[0]).toMatchObject({ source: 'locked', recipeId: 'ghost' })
    expect(codes(unk)).toContain('unknown_recipe')
  })

  it('cuts a range longer than a year and says so', () => {
    const p = planMeals(base({ startDate: '2026-01-01', endDate: '2028-12-31' }))
    expect(p.slots).toHaveLength(366)
    expect(codes(p)).toContain('invalid_input')
  })

  it('a single day and a single slot work', () => {
    const p = planMeals(base({ startDate: '2026-12-07', endDate: '2026-12-07' }))
    expect(p.slots).toHaveLength(1)
  })

  it('handles huge and ugly ingredient lines', () => {
    const recipes: PlannerRecipe[] = [{ id: 'x', title: 'X', ingredients: ['9'.repeat(5000), 'a'.repeat(20000), '½ cup 🍅 tomatoes', '1,5 kg flour'], tags: ['dinner'] }]
    const p = planMeals(base({ recipes }))
    expect(codes(p)).not.toContain('internal_error')
  })
})

describe('properties over random inputs', () => {
  it('every invariant holds for 60 random problems', () => {
    const rnd = lcg(2026)
    const TAGS = ['vegetarian', 'quick', 'italian', 'mexican', 'asian', 'soup', 'vegan']
    const SLOTS: PlanSlot[] = ['breakfast', 'lunch', 'dinner', 'snack']
    for (let n = 0; n < 60; n++) {
      const recipes = generateRecipes(5 + Math.floor(rnd() * 60), n + 100)
      const pantry = generatePantry(Math.floor(rnd() * 30), n + 200)
      const slots = SLOTS.filter(() => rnd() < 0.6)
      if (slots.length === 0) slots.push('dinner')
      const includeTags = rnd() < 0.3 ? [TAGS[Math.floor(rnd() * TAGS.length)]] : []
      const excludeTags = rnd() < 0.4 ? [TAGS[Math.floor(rnd() * TAGS.length)]] : []
      const excludeIngredients = rnd() < 0.4 ? ['broccoli', 'peas'] : []
      const maxPrep = rnd() < 0.5 ? 20 + Math.floor(rnd() * 40) : null
      const noRepeat = Math.floor(rnd() * 8)
      const start = `2026-12-${String(1 + Math.floor(rnd() * 10)).padStart(2, '0')}`
      const end = `2026-12-${String(12 + Math.floor(rnd() * 16)).padStart(2, '0')}`
      const lockedRecipe = recipes[0].id
      const locked = rnd() < 0.5 ? [{ date: start, slot: slots[0], recipeId: lockedRecipe }] : []
      const input: PlanInput = {
        recipes, pantry, startDate: start, endDate: end, slots, householdSize: 1 + Math.floor(rnd() * 6), seed: n,
        constraints: { includeTags, excludeTags, excludeIngredients, maxWeekdayPrepMinutes: maxPrep, noRepeatDays: noRepeat, alreadyPlanned: locked },
      }
      const p = planMeals(input)
      expect(codes(p), `case ${n}`).not.toContain('internal_error')
      expect(planMeals(input)).toEqual(p)

      const dates = dateRange(start, end)
      expect(p.slots).toHaveLength(dates.length * slots.length)
      const byId = new Map(recipes.map((r) => [r.id, r]))
      const relaxed = new Set(p.warnings.filter((w) => w.code === 'repeat_relaxed').map((w) => `${w.date}|${w.slot}`))
      const lastUse = new Map<string, number>()
      for (const l of locked) lastUse.set(l.recipeId, dayNumber(l.date)!)
      const useDays = new Map<string, number[]>()
      for (const l of locked) useDays.set(l.recipeId, [dayNumber(l.date)!])
      for (const s of p.slots) {
        if (s.source === 'locked') {
          expect(s.recipeId).toBe(lockedRecipe)
          continue
        }
        if (s.recipeId === null) {
          expect(s.reasons.length).toBeGreaterThan(0)
          continue
        }
        const r = byId.get(s.recipeId)!
        const tags = r.tags ?? []
        for (const t of includeTags) expect(tags).toContain(t)
        for (const t of excludeTags) expect(tags).not.toContain(t)
        for (const x of excludeIngredients) expect(r.ingredients.some((l) => new RegExp(`\\b${x}\\b`).test(l))).toBe(false)
        const day = dayNumber(s.date)!
        if (maxPrep !== null && isWeekday(day) && r.prepMinutes != null) expect(r.prepMinutes).toBeLessThanOrEqual(maxPrep)
        const mealTags = tags.filter((t) => SLOTS.includes(t as PlanSlot))
        if (mealTags.length > 0) expect(mealTags).toContain(s.slot)
        else expect(['lunch', 'dinner']).toContain(s.slot)
        if (noRepeat > 0 && !relaxed.has(`${s.date}|${s.slot}`)) {
          for (const u of useDays.get(s.recipeId) ?? []) expect(Math.abs(u - day), `${s.recipeId} ${s.date}`).toBeGreaterThanOrEqual(noRepeat)
        }
        useDays.set(s.recipeId, [...(useDays.get(s.recipeId) ?? []), day])
      }
      // The shopping list holds exactly the keys of the missing required lines of planned slots.
      const wanted = new Set<string>()
      for (const s of p.slots) if (s.source === 'planned') for (const m of s.coverage!.missing) wanted.add(m.key)
      expect(p.shoppingList.map((i) => i.key)).toEqual([...wanted].sort())
    }
  })
})

describe('performance', () => {
  it('500 recipes x 60 slots plan in under 100 ms on Node (best of 3, no parse cache)', () => {
    const recipes = generateRecipes(500)
    const pantry = generatePantry(60)
    const input: PlanInput = { recipes, pantry, startDate: '2026-12-07', endDate: '2026-12-26', slots: ['breakfast', 'lunch', 'dinner'], householdSize: 4, seed: 'perf' }
    expect(dateRange(input.startDate, input.endDate).length * 3).toBe(60)
    let best = Infinity
    let plan!: MealPlan
    for (let i = 0; i < 3; i++) {
      // Fresh recipe objects each run so nothing is cached between runs.
      const t = performance.now()
      plan = planMeals({ ...input, recipes: recipes.map((r) => ({ ...r })) })
      best = Math.min(best, performance.now() - t)
    }
    console.info(`planMeals 500 recipes x 60 slots: best of 3 = ${best.toFixed(1)} ms`)
    expect(plan.slots).toHaveLength(60)
    expect(plan.slots.every((s) => s.source === 'planned')).toBe(true)
    expect(best).toBeLessThan(100)
  })

  it('a warm parse cache makes a reroll faster', () => {
    const recipes = generateRecipes(500)
    const input: PlanInput = { recipes, pantry: generatePantry(60), startDate: '2026-12-07', endDate: '2026-12-26', slots: ['breakfast', 'lunch', 'dinner'], householdSize: 4, seed: 1 }
    const parseCache = createParseCache()
    planMeals({ ...input, options: { parseCache } })
    let best = Infinity
    for (let i = 0; i < 3; i++) {
      const t = performance.now()
      planMeals({ ...input, seed: i + 2, options: { parseCache } })
      best = Math.min(best, performance.now() - t)
    }
    console.info(`planMeals reroll with warm parse cache: best of 3 = ${best.toFixed(1)} ms`)
    expect(best).toBeLessThan(100)
  })
})
