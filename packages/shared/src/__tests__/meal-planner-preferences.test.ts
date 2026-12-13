import { describe, it, expect } from 'vitest'
import {
  DEFAULT_WEIGHTS,
  DIETARY_RESTRICTIONS,
  PLANNER_VERSION,
  dietaryRules,
  isDietaryRestriction,
  planMeals,
  type PlanInput,
  type PlannerRecipe,
} from '../meal-planner'

const WEEK = { startDate: '2026-12-07', endDate: '2026-12-13' }

function input(recipes: PlannerRecipe[], over: Partial<PlanInput> = {}): PlanInput {
  return { recipes, pantry: [], ...WEEK, slots: ['dinner'], householdSize: 4, seed: 's', constraints: { noRepeatDays: 0 }, ...over }
}

const one = (lines: string[], title = 'Test dish', tags: string[] = ['dinner']): PlannerRecipe => ({ id: 'r', title, ingredients: lines, tags })

/** The restrictions removed the recipe (and the plan is empty), or let it through on every slot. */
function blocked(restrictions: string[], lines: string[], title?: string, tags?: string[]): boolean {
  const plan = planMeals(input([one(lines, title, tags)], { constraints: { noRepeatDays: 0, dietaryRestrictions: restrictions } }))
  const out = plan.excluded.some((e) => e.recipeId === 'r')
  if (out) expect(plan.slots.every((s) => s.source === 'empty')).toBe(true)
  else expect(plan.slots.every((s) => s.recipeId === 'r')).toBe(true)
  return out
}

describe('dietaryRules', () => {
  it('knows the web list', () => {
    expect([...DIETARY_RESTRICTIONS]).toEqual(['vegetarian', 'vegan', 'gluten-free', 'dairy-free', 'nut-free', 'kosher', 'halal', 'low-carb', 'keto', 'paleo'])
    expect(isDietaryRestriction('vegan')).toBe(true)
    expect(isDietaryRestriction('Vegan')).toBe(false)
    expect(isDietaryRestriction(4)).toBe(false)
  })

  it('folds case and spacing, drops duplicates, and keeps the unknown aside', () => {
    const r = dietaryRules(['Gluten Free', 'gluten_free', 'DAIRY-FREE', 'pescatarian', 7, null])
    expect(r.restrictions).toEqual(['gluten-free', 'dairy-free'])
    expect(r.excludeTerms).toEqual(['gluten', 'dairy'])
    expect(r.unknown).toEqual(['pescatarian', '7', 'null'])
  })

  it('a value that is not a list asks for nothing', () => {
    for (const bad of [undefined, null, 'vegan', 3, {}]) {
      expect(dietaryRules(bad)).toEqual({ restrictions: [], unknown: [], includeTags: [], excludeTerms: [], scan: null })
    }
  })

  it('vegan wins over vegetarian for the text scan; tag-only diets require the tag', () => {
    expect(dietaryRules(['vegetarian', 'vegan']).scan).toBe('vegan')
    expect(dietaryRules(['vegetarian']).scan).toBe('vegetarian')
    expect(dietaryRules(['keto', 'halal']).includeTags).toEqual(['halal', 'keto'])
  })
})

describe('dietary restrictions are hard filters', () => {
  it.each([
    [['dairy-free'], '2 tbsp butter'],
    [['dairy-free'], '1 cup grated parmesan'],
    [['dairy-free'], '1/2 cup whey protein'],
    [['dairy-free'], '2 tbsp butter or margarine'],
    [['nut-free'], '1 cup almond flour'],
    [['nut-free'], '1/4 cup pesto'],
    [['nut-free'], '2 tbsp peanut oil'],
    [['nut-free'], '1/2 cup chopped walnuts'],
    [['gluten-free'], '2 cups all-purpose flour'],
    [['gluten-free'], '1 lb spaghetti'],
    [['gluten-free'], '2 tbsp soy sauce'],
    [['vegetarian'], '1 lb chicken thighs'],
    [['vegetarian'], '2 tbsp fish sauce'],
    [['vegetarian'], '1 packet gelatin'],
    [['vegan'], '2 eggs'],
    [['vegan'], '1 tbsp honey'],
    [['vegan'], '1 cup cheddar'],
    [['vegan'], '2 tbsp butter'],
  ])('%j removes a recipe with "%s"', (restrictions, line) => {
    expect(blocked(restrictions, ['1 cup rice', line])).toBe(true)
  })

  it.each([
    [['dairy-free'], '1 cup almond milk'],
    [['dairy-free'], '2 tbsp peanut butter'],
    [['dairy-free'], '1 can butter beans'],
    [['dairy-free'], '1 tsp cream of tartar'],
    [['dairy-free'], '1/2 cup coconut cream'],
    [['gluten-free'], '2 cups almond flour'],
    [['gluten-free'], '8 oz rice noodles'],
    [['gluten-free'], '1 lb gluten-free pasta'],
    [['nut-free'], '1 cup coconut milk'],
    [['nut-free'], '1 tbsp olive oil'],
    [['vegetarian'], '2 eggs'],
    [['vegetarian'], '1 cup cheddar'],
    [['vegetarian'], '2 stalks celery'],
    [['vegan'], '1 cup oat milk'],
    [['vegan'], '1 tbsp tahini'],
  ])('%j keeps a recipe with "%s" (a safe form)', (restrictions, line) => {
    expect(blocked(restrictions, ['1 cup rice', line])).toBe(false)
  })

  it('looks at the title and at a mention hidden in an alternative or a note', () => {
    expect(blocked(['vegetarian'], ['1 cup rice'], 'Chicken and rice')).toBe(true)
    expect(blocked(['dairy-free'], ['1 cup rice', '2 tbsp oil (or butter)'])).toBe(true)
    expect(blocked(['nut-free'], ['1 cup rice', '1 tbsp oil, almond or canola'])).toBe(true)
  })

  it('a recipe tagged vegetarian that lists chicken is still removed', () => {
    expect(blocked(['vegetarian'], ['1 lb chicken breast'], 'Easy supper', ['dinner', 'vegetarian'])).toBe(true)
  })

  it('tag-only restrictions need the tag, and an untagged recipe is left out', () => {
    expect(blocked(['keto'], ['2 eggs'])).toBe(true)
    expect(blocked(['keto'], ['2 eggs'], 'Omelet', ['dinner', 'Keto'])).toBe(false)
    expect(blocked(['halal', 'kosher'], ['2 eggs'], 'Omelet', ['dinner', 'halal'])).toBe(true)
    expect(blocked(['halal', 'kosher'], ['2 eggs'], 'Omelet', ['dinner', 'halal', 'kosher'])).toBe(false)
  })

  it('every restriction at once still never lets a violating recipe through', () => {
    const recipes: PlannerRecipe[] = [
      { id: 'ok', title: 'Rice bowl', ingredients: ['1 cup rice', '1 can black beans'], tags: ['dinner', 'kosher', 'halal', 'low-carb', 'keto', 'paleo'] },
      { id: 'butter', title: 'Buttered rice', ingredients: ['1 cup rice', '2 tbsp butter'], tags: ['dinner', 'kosher', 'halal', 'low-carb', 'keto', 'paleo'] },
      { id: 'untagged', title: 'Plain rice', ingredients: ['1 cup rice'], tags: ['dinner'] },
    ]
    const plan = planMeals(input(recipes, { constraints: { noRepeatDays: 0, dietaryRestrictions: [...DIETARY_RESTRICTIONS] } }))
    expect(plan.slots.every((s) => s.recipeId === 'ok')).toBe(true)
    expect(plan.excluded.map((e) => e.recipeId)).toEqual(['butter', 'untagged'])
  })

  it('gives the reason for the UI', () => {
    const plan = planMeals(
      input([one(['1 lb chicken'], 'Roast'), { ...one(['2 tbsp butter'], 'Toast'), id: 'b' }, { ...one(['1 lb fish'], 'Pie'), id: 'c' }], {
        constraints: { noRepeatDays: 0, dietaryRestrictions: ['vegetarian', 'dairy-free'] },
      })
    )
    const by = Object.fromEntries(plan.excluded.map((e) => [e.recipeId, e]))
    expect(by.r).toMatchObject({ code: 'dietary_restriction', reason: 'Not vegetarian' })
    expect(by.b.code).toBe('ingredient_excluded')
    expect(by.b.reason).toContain('dairy')
  })

  it('an unknown restriction warns and enforces nothing; the rest still apply', () => {
    const plan = planMeals(input([one(['2 tbsp butter'])], { constraints: { noRepeatDays: 0, dietaryRestrictions: ['pescatarian', 'dairy-free'] } }))
    expect(plan.warnings.some((w) => w.code === 'invalid_input' && w.message.includes('pescatarian'))).toBe(true)
    expect(plan.excluded).toHaveLength(1)
  })

  it('adds to, and never replaces, the excluded ingredients already set', () => {
    const plan = planMeals(
      input([one(['1 lb shrimp'], 'Scampi'), { ...one(['2 tbsp butter'], 'Toast'), id: 'b' }], {
        constraints: { noRepeatDays: 0, excludeIngredients: ['shrimp'], dietaryRestrictions: ['dairy-free'] },
      })
    )
    expect(plan.excluded.map((e) => e.recipeId)).toEqual(['b', 'r'])
  })

  it('does nothing when no restriction is set', () => {
    for (const c of [{}, { dietaryRestrictions: [] }, { dietaryRestrictions: undefined }]) {
      const plan = planMeals(input([one(['1 lb chicken', '2 tbsp butter'])], { constraints: { noRepeatDays: 0, ...c } }))
      expect(plan.excluded).toEqual([])
    }
  })
})

describe('preferred cuisines are a soft preference', () => {
  const recipes: PlannerRecipe[] = [
    { id: 'a-thai', title: 'Pad thai', ingredients: ['8 oz rice noodles'], tags: ['dinner', 'Thai'] },
    { id: 'b-pasta', title: 'Penne', ingredients: ['8 oz penne'], tags: ['dinner', 'italian'] },
    { id: 'c-stew', title: 'Stew', ingredients: ['1 lb beef'], tags: ['dinner', 'american'] },
    { id: 'd-curry', title: 'Curry', ingredients: ['1 can coconut milk'], tags: ['dinner', 'Middle Eastern'] },
  ]
  const flat = { topPicks: 1, jitter: 0 }
  const run = (preferredCuisines: unknown, seed = 's', over: Partial<PlanInput> = {}) =>
    planMeals(input(recipes, { preferredCuisines: preferredCuisines as string[], seed, options: { weights: flat }, ...over }))

  it('a preferred cuisine wins a slot it would otherwise lose, and never removes the others', () => {
    const plain = run(undefined)
    const cuisineOf: Record<string, string> = { 'a-thai': 'thai', 'b-pasta': 'italian', 'c-stew': 'american', 'd-curry': 'middle-eastern' }
    // Prefer the cuisine of every recipe that is NOT the plain winner, one at a time.
    for (const [id, cuisine] of Object.entries(cuisineOf)) {
      if (id === plain.slots[0].recipeId) continue
      const preferred = run([cuisine])
      expect(preferred.slots[0].recipeId).toBe(id)
      expect(preferred.slots[0].score!.cuisine).toBe(DEFAULT_WEIGHTS.cuisine)
      expect(preferred.slots[0].reasons.some((r) => r.code === 'cuisine' && r.text.includes(cuisine))).toBe(true)
      expect(preferred.excluded).toEqual([])
    }
  })

  it('spells the cuisine however the tag is spelled, and takes several', () => {
    expect(run(['MIDDLE_EASTERN']).slots[0].recipeId).toBe('d-curry')
    expect(run(['  middle eastern  ']).slots[0].recipeId).toBe('d-curry')
    expect(run(['italian', 'thai']).slots[0].score!.cuisine).toBe(DEFAULT_WEIGHTS.cuisine)
  })

  it('is deterministic: same input and seed, same plan, whatever order the recipes arrive in', () => {
    const weights = { jitter: 0.2 }
    const a = JSON.stringify(run(['thai', 'italian'], 'seed-1', { options: { weights } }))
    const b = JSON.stringify(run(['thai', 'italian'], 'seed-1', { options: { weights } }))
    const shuffled = JSON.stringify(
      planMeals(input([...recipes].reverse(), { preferredCuisines: ['italian', 'thai'], seed: 'seed-1', options: { weights } }))
    )
    const reordered = JSON.stringify(run(['italian', 'thai'], 'seed-1', { options: { weights } }))
    expect(a).toBe(b)
    expect(shuffled).toBe(a)
    expect(reordered).toBe(a)
  })

  it('an empty, missing or malformed preference changes nothing', () => {
    const base = JSON.stringify(run(undefined))
    for (const bad of [[], [''], ['   '], [4, null], null, 'italian', 7, {}]) {
      expect(JSON.stringify(run(bad))).toBe(base)
    }
    expect(run(undefined).slots.every((s) => s.score!.cuisine === 0)).toBe(true)
  })

  it('the weight can be changed, and 0 turns it off', () => {
    const off = run(['middle-eastern'], 's', { options: { weights: { ...flat, cuisine: 0 } } })
    expect(off.slots[0].recipeId).toBe(run(undefined).slots[0].recipeId)
    expect(off.slots[0].reasons.some((r) => r.code === 'cuisine')).toBe(false)
  })
})

describe('the planner version', () => {
  it('is 3 since dietary restrictions and cuisines joined the planner', () => {
    expect(PLANNER_VERSION).toBe(3)
  })
})
