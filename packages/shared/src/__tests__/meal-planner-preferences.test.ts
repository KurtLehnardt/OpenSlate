import { describe, it, expect } from 'vitest'
import {
  DEFAULT_WEIGHTS,
  DIETARY_RESTRICTIONS,
  PLANNER_VERSION,
  dietaryProblem,
  dietaryRules,
  ketoBreaker,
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

  it('a value that is not a list asks for nothing, and says so; a lone text value is read as one restriction', () => {
    for (const bad of [null, undefined]) expect(dietaryRules(bad)).toMatchObject({ restrictions: [], notAList: false })
    for (const bad of [3, {}, true]) expect(dietaryRules(bad)).toMatchObject({ restrictions: [], notAList: true, includeTags: [], excludeTerms: [], scan: null, keto: false })
    expect(dietaryRules('nut-free')).toMatchObject({ restrictions: ['nut-free'], notAList: true, excludeTerms: ['tree nut', 'peanut'] })
    expect(dietaryRules('vegan').scan).toBe('vegan')
  })

  it('vegan wins over vegetarian for the text scan; tag-only diets require the tag', () => {
    expect(dietaryRules(['vegetarian', 'vegan']).scan).toBe('vegan')
    expect(dietaryRules(['vegetarian']).scan).toBe('vegetarian')
    expect(dietaryRules(['keto', 'halal']).includeTags).toEqual(['halal', 'keto'])
    expect(dietaryRules(['keto']).keto).toBe(true)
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
      { id: 'ok', title: 'Pepper bowl', ingredients: ['2 cups cauliflower rice', '1 can artichoke hearts'], tags: ['dinner', 'kosher', 'halal', 'low-carb', 'keto', 'paleo'] },
      { id: 'butter', title: 'Buttered cauliflower', ingredients: ['2 cups cauliflower rice', '2 tbsp butter'], tags: ['dinner', 'kosher', 'halal', 'low-carb', 'keto', 'paleo'] },
      { id: 'untagged', title: 'Plain cauliflower', ingredients: ['2 cups cauliflower rice'], tags: ['dinner'] },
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

  it('a restriction list that is not a list warns, and never silently drops a text value', () => {
    const asText = planMeals(input([one(['1 cup peanuts'])], { constraints: { noRepeatDays: 0, dietaryRestrictions: 'nut-free' as unknown as string[] } }))
    expect(asText.warnings.some((w) => w.code === 'invalid_input' && w.message.includes('not a list') && w.message.includes('read as one'))).toBe(true)
    expect(asText.excluded).toHaveLength(1)
    const asNumber = planMeals(input([one(['1 cup peanuts'])], { constraints: { noRepeatDays: 0, dietaryRestrictions: 7 as unknown as string[] } }))
    expect(asNumber.warnings.some((w) => w.code === 'invalid_input' && w.message.includes('ignored'))).toBe(true)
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

describe('safety review: gluten-free', () => {
  it.each([
    'wheat-free rye bread',
    '2 cups wheat free spelt flour',
    '1 loaf wheat-free barley bread',
    '8 oz wheat free pasta',
    '1 cup wheat-free flour blend',
  ])('"%s" is left out (wheat-free is not gluten-free)', (line) => {
    expect(blocked(['gluten-free'], ['1 cup rice', line])).toBe(true)
  })

  it.each(['1 lb gluten-free pasta', '2 cups gluten free flour blend', '1 loaf gluten-free bread', '8 oz pasta, gluten-free', '1 tbsp tamari (gluten-free)'])(
    '"%s" stays when it says gluten-free',
    (line) => {
      expect(blocked(['gluten-free'], ['1 cup rice', line])).toBe(false)
    }
  )

  it.each([
    'fusilli', 'rotini', 'ziti', 'farfalle', 'tortellini', 'pappardelle', 'vermicelli', 'capellini', 'tagliatelle', 'cavatappi', 'bucatini', 'gemelli',
    'orecchiette', 'cannelloni', 'manicotti', 'spaetzle', 'pastina', 'angel hair', 'lo mein',
    'croissant', 'matzo', 'matzah', 'flatbread', 'cornbread', 'farina', 'freekeh', 'cous cous', 'teriyaki sauce', 'hoisin sauce', 'sourdough',
    'focaccia', 'chapati', 'roti', 'pierogi', 'gyoza', 'oyster sauce', 'rolled oats', 'wheat germ', 'wheat berries', 'cream of wheat', 'stuffing mix',
  ])('%s is gluten', (word) => {
    expect(blocked(['gluten-free'], ['1 cup rice', `8 oz ${word}`])).toBe(true)
  })
})

describe('safety review: dairy-free and nut-free word lists', () => {
  it.each([
    'monterey jack', 'pepper jack', 'colby jack', 'colby', 'swiss', 'swiss cheese', 'cotija', 'labneh', 'crema', 'velveeta', 'alfredo sauce', 'bechamel',
    'tzatziki', 'raita', 'havarti', 'fontina', 'cheesecake', 'buttercream', 'gelato', 'lassi', 'condensed milk', 'panna cotta',
  ])('%s is dairy', (word) => {
    expect(blocked(['dairy-free'], ['1 cup rice', `1/2 cup ${word}`])).toBe(true)
  })

  it('swiss chard is a vegetable', () => {
    expect(blocked(['dairy-free'], ['1 cup rice', '1 bunch swiss chard'])).toBe(false)
  })

  it.each([
    'amaretti', 'macarons', 'romesco', 'dukkah', 'orgeat', 'pinoli', 'pignoli', 'mole', 'mole poblano', 'PB', 'pb&j', 'amaretto', 'frangelico', 'torrone',
    'pad thai sauce', 'massaman curry paste', 'marcona almonds',
  ])('%s is a nut', (word) => {
    expect(blocked(['nut-free'], ['1 cup rice', `2 tbsp ${word}`])).toBe(true)
  })
})

describe('safety review: "or gluten-free" and "or dairy-free" are alternatives, not safe forms', () => {
  it.each([
    [['dairy-free'], '2 tbsp butter (or dairy-free)'],
    [['dairy-free'], '2 tbsp butter or dairy-free margarine'],
    [['dairy-free'], '1 cup cheddar / dairy free cheese'],
    [['gluten-free'], '2 cups flour (or gluten-free)'],
    [['gluten-free'], '2 cups flour or gluten-free blend'],
    [['nut-free'], '1/2 cup almonds (or nut-free)'],
  ])('%j removes "%s"', (restrictions, line) => {
    expect(blocked(restrictions, ['1 cup rice', line])).toBe(true)
  })

  it.each([
    [['dairy-free'], '2 tbsp butter, dairy-free'],
    [['dairy-free'], '2 tbsp dairy-free butter'],
    [['dairy-free'], '2 tbsp butter (dairy-free)'],
    [['gluten-free'], '1 lb pasta, gluten-free'],
    [['gluten-free'], '1 lb gluten-free pasta'],
  ])('%j keeps "%s" (the free phrase describes the ingredient)', (restrictions, line) => {
    expect(blocked(restrictions, ['1 cup rice', line])).toBe(false)
  })
})

describe('safety review: halal, kosher and keto do not rely on the tag alone', () => {
  const tagged = ['dinner', 'halal', 'kosher', 'keto']
  it.each([['pork shoulder'], ['bacon strips'], ['ham steak'], ['lard'], ['gelatin'], ['prosciutto'], ['pepperoni']])('halal tag with %s is left out', (line) => {
    expect(blocked(['halal'], [`1 lb ${line}`], 'Dish', tagged)).toBe(true)
  })

  it('kosher tag with pork or shellfish is left out; halal tag with shrimp is fine', () => {
    expect(blocked(['kosher'], ['1 lb shrimp'], 'Stir fry', tagged)).toBe(true)
    expect(blocked(['kosher'], ['1 lb crab'], 'Cakes', tagged)).toBe(true)
    expect(blocked(['kosher'], ['4 strips bacon'], 'Dish', tagged)).toBe(true)
    expect(blocked(['halal'], ['1 lb shrimp'], 'Stir fry', tagged)).toBe(false)
    expect(blocked(['halal', 'kosher'], ['1 lb chicken'], 'Roast', tagged)).toBe(false)
  })

  it.each([['spaghetti'], ['penne'], ['bread'], ['rice'], ['sugar'], ['brown sugar'], ['potatoes'], ['all-purpose flour'], ['egg noodles'], ['fusilli']])(
    'keto tag with %s is left out',
    (line) => {
      expect(blocked(['keto'], [`1 cup ${line}`], 'Bowl', tagged)).toBe(true)
    }
  )

  it('keto keeps low carb stand-ins, and names the staple', () => {
    expect(blocked(['keto'], ['2 cups cauliflower rice', '1 cup almond flour', '1 tbsp sugar-free syrup', '1 cup sugar snap peas'], 'Bowl', tagged)).toBe(false)
    expect(blocked(['keto'], ['1 cup sugar snap peas', '2 cups zucchini noodles'], 'Zoodles', tagged)).toBe(false)
    const plan = planMeals(input([one(['1 lb spaghetti'], 'Bowl', tagged)], { constraints: { noRepeatDays: 0, dietaryRestrictions: ['keto'] } }))
    expect(plan.excluded[0]).toMatchObject({ code: 'dietary_restriction', reason: 'Not keto (has spaghetti)' })
    expect(ketoBreaker('Pasta night', [])).toBe('pasta')
    expect(ketoBreaker('Steak', ['1 steak', '1 tbsp butter'])).toBeNull()
  })

  it('the tag is still required', () => {
    expect(blocked(['halal'], ['1 cucumber'], 'Salad', ['dinner'])).toBe(true)
    expect(blocked(['keto'], ['1 steak'], 'Steak', ['dinner'])).toBe(true)
  })
})

describe('dietaryProblem (a recipe added by hand)', () => {
  const r = (ingredients: string[], tags: string[] = ['dinner'], title = 'Dish'): PlannerRecipe => ({ id: 'x', title, ingredients, tags })

  it('names the problem, or says nothing', () => {
    expect(dietaryProblem(r(['2 tbsp butter']), ['dairy-free'])).toContain('dairy')
    expect(dietaryProblem(r(['1 lb chicken']), ['vegetarian'])).toBe('Not vegetarian')
    expect(dietaryProblem(r(['1 cup rice']), ['vegetarian', 'dairy-free'])).toBeNull()
    expect(dietaryProblem(r(['1 cup rice']), [])).toBeNull()
    expect(dietaryProblem(r(['1 cup peanuts']), [], ['peanut'])).toContain('peanut')
    expect(dietaryProblem(r(['1 cup rice']), ['halal'])).toContain('halal')
  })

  it('does not depend on the meal slot tags', () => {
    expect(dietaryProblem(r(['1 lb chicken'], ['dessert']), ['vegetarian'])).toBe('Not vegetarian')
    expect(dietaryProblem(r(['1 cup rice'], ['dessert']), ['vegetarian'])).toBeNull()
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
