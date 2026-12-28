import { describe, expect, it } from 'vitest'
import {
  ALLERGEN_ALIASES,
  checkGeneratedRecipe,
  DIETARY_RESTRICTIONS,
  type AiRecipe,
  type FoodConstraints,
  type RecipeCheck,
  type ReviewItem,
} from '../meal-planner'
import { createAnalyzer } from '../meal-planner/analyze'
import { scanWords } from '../meal-planner/dietary'
import { foodRules, whyLeftOut } from '../meal-planner/eligibility'
import { ACTION_WORDS, DISHES, FOODS, KITCHEN_WORDS, MIXED_PRODUCTS, NOT_FOOD_PHRASES, QUALIFIERS, wordsIn } from '../meal-planner/foods'
import { withoutAdvice } from '../meal-planner/recipe-advice'
import { animalWords } from '../recipe-import/diet'
import { parseRecipeText } from '../recipe-import'
import { GROUP_TRAPS, PLAIN, RECIPE_TRAPS } from './fixtures/generated-recipe-traps'
import { GOOD_RECIPES, HELD_OUT, HELD_OUT_SILENT } from './fixtures/generated-recipe-held-out'
import { findHermes, runBodyInHermes, srcPath } from './fixtures/hermes-harness'
import { household } from './fixtures/households'
import { RECIPE_FIXTURES } from './fixtures/recipe-text'
import { perfBudget, timeMedian } from './perf-budget'

const nuts: FoodConstraints = { excludeIngredients: ['peanut', 'tree nut'] }
const recipe = (over: Partial<AiRecipe>): AiRecipe => ({ ...PLAIN, ...over })
const code = (r: RecipeCheck) => (r.ok ? 'ok' : r.problem.code)
const names = (review: ReviewItem[]) => review.flatMap((i) => (i.kind === 'words' ? i.words : [i.name]))
const reviewOf = (r: RecipeCheck) => (r.ok ? r.review : [])

/** The food in each place of a recipe where it can stand. */
const inEachPlace = (food: string): Record<string, AiRecipe> => ({
  ingredient: recipe({ ingredients: [...PLAIN.ingredients, food] }),
  'middle ingredient': recipe({ ingredients: [PLAIN.ingredients[0], `1 cup ${food}, divided`, ...PLAIN.ingredients.slice(1)] }),
  title: recipe({ title: `Zucchini with ${food}` }),
  description: recipe({ description: `Finished with ${food}.` }),
  step: recipe({ steps: [...PLAIN.steps, `Top with ${food}.`] }),
})

describe('the corpus of traps', () => {
  it('has every allergen group and every diet the app knows', () => {
    const covered = new Set(GROUP_TRAPS.map((g) => g.name))
    const sameList = (name: string) => [...covered].some((c) => ALLERGEN_ALIASES[c] === ALLERGEN_ALIASES[name])
    expect(Object.keys(ALLERGEN_ALIASES).filter((n) => !sameList(n))).toEqual([])
    expect(DIETARY_RESTRICTIONS.filter((d) => !covered.has(d))).toEqual([])
    for (const g of GROUP_TRAPS) expect([g.name, g.rejected.length > 7, g.allowed.length > 2, g.listed.length > 1]).toEqual([g.name, true, true, true])
  })

  it('has a recipe to put them in that every group allows', () => {
    for (const g of GROUP_TRAPS) expect([g.name, checkGeneratedRecipe(PLAIN, g.rules)]).toMatchObject([g.name, { ok: true, review: [], mustConfirm: true }])
  })

  it.each(GROUP_TRAPS)('$name: rejects what is on the list, wherever it stands', ({ rules, rejected }) => {
    const missed: string[] = []
    for (const food of rejected) {
      for (const [place, r] of Object.entries(inEachPlace(food))) {
        const got = code(checkGeneratedRecipe(r, rules))
        if (got !== 'left_out' && got !== 'diet') missed.push(`${food} (${place}): ${got}`)
      }
    }
    expect(missed).toEqual([])
  })

  it.each(GROUP_TRAPS)('$name: allows what only looks like it', ({ rules, allowed }) => {
    const wrong = allowed.map((food) => [food, checkGeneratedRecipe(inEachPlace(food).ingredient, rules)] as const).filter(([, r]) => !r.ok || r.review.length > 0)
    expect(wrong).toEqual([])
  })

  it.each(GROUP_TRAPS)('$name: shows what nobody can judge by its name', ({ rules, listed }) => {
    const wrong = listed.map((food) => [food, checkGeneratedRecipe(inEachPlace(food).ingredient, rules)] as const).filter(([, r]) => !r.ok || !r.mustConfirm || r.review.length === 0)
    expect(wrong).toEqual([])
  })

  it.each(RECIPE_TRAPS)('$why', ({ recipe: r, rules, expect: want }) => {
    const got = checkGeneratedRecipe(r, rules)
    if ('reject' in want) expect(got).toMatchObject({ ok: false, problem: { code: want.reject } })
    else if ('list' in want) {
      expect(got).toMatchObject({ ok: true, mustConfirm: Object.keys(rules).length > 0 })
      expect(names(reviewOf(got))).toContain(want.list)
    } else expect(got).toMatchObject({ ok: true, review: [] })
  })
})

describe('names the check was not made for', () => {
  it.each(Object.keys(HELD_OUT))('%s: none passes in silence', (group) => {
    const rules: FoodConstraints = group in ALLERGEN_ALIASES ? { excludeIngredients: [group] } : { dietaryRestrictions: [group] }
    const silent = HELD_OUT[group].filter((food) => {
      const { ingredient } = inEachPlace(`1 cup ${food}`)
      const step = recipe({ steps: [...PLAIN.steps, `Stir in the ${food} and cook until warm.`] })
      return [ingredient, step].some((r) => {
        const got = checkGeneratedRecipe(r, rules)
        return got.ok && got.review.length === 0
      })
    })
    expect(silent.map((food) => `${group}: ${food}`).filter((s) => !HELD_OUT_SILENT.includes(s))).toEqual([])
  })

  it('does not reject a good recipe', () => {
    expect(GOOD_RECIPES.map(([rules, r]) => [r.title, checkGeneratedRecipe(r, rules)] as const).filter(([, r]) => !r.ok)).toEqual([])
  })

  it('asks about at most two things in a good recipe', () => {
    expect(GOOD_RECIPES.map(([rules, r]) => [r.title, names(reviewOf(checkGeneratedRecipe(r, rules)))] as const).filter(([, n]) => n.length > 2)).toEqual([])
  })
})

describe('the word lists', () => {
  const allergens = new Set(Object.values(ALLERGEN_ALIASES).flat().map((n) => wordsIn(n).join(' ')))
  const diets = new Set([...animalWords('vegan'), ...(['halal', 'kosher', 'keto', 'low-carb', 'paleo'] as const).flatMap((d) => [...scanWords(d)])].map((n) => wordsIn(n).join(' ')))

  it('has no food among the words that name none', () => {
    const neutral = [...KITCHEN_WORDS].filter((w) => !QUALIFIERS.has(w))
    expect(neutral.filter((w) => allergens.has(w) || diets.has(w) || FOODS.has(w) || MIXED_PRODUCTS.has(w) || DISHES.has(w))).toEqual([])
  })

  it('has no word that is an action in one place and a food in another among them', () => {
    expect([...ACTION_WORDS].filter((w) => KITCHEN_WORDS.has(w) && !QUALIFIERS.has(w))).toEqual([])
  })

  it('has no phrase for a tool that is also a food', () => {
    expect([...NOT_FOOD_PHRASES].map((p) => p.join(' ')).filter((p) => allergens.has(p) || diets.has(p) || FOODS.has(p) || MIXED_PRODUCTS.has(p))).toEqual([])
  })

  it('has its words in the form that texts are compared in', () => {
    for (const w of [...FOODS, ...MIXED_PRODUCTS, ...DISHES]) expect(wordsIn(w).join(' ')).toBe(w)
  })
})

/** These two run the planner and the check over many recipes. They take about two seconds alone, and much longer on a busy machine. */
const NEVER_LESS_STRICT_MS = 60_000

describe('never less strict than the planner', () => {
  it('rejects every recipe that the planner leaves out for its food, in 60 households', () => {
    let leftOut = 0
    let allowed = 0
    const wrong: string[] = []
    for (let n = 0; n < 60; n++) {
      const { recipes, constraints = {} } = household(n).plan
      const rules: FoodConstraints = { dietaryRestrictions: constraints.dietaryRestrictions, excludeIngredients: constraints.excludeIngredients }
      const planner = foodRules(rules)
      const analyzer = createAnalyzer([])
      for (const r of recipes.slice(0, 15)) {
        const generated: AiRecipe = { title: r.title, description: '', ingredients: [...r.ingredients], steps: ['Mix and serve.'] }
        const bare = { id: r.id, title: r.title, ingredients: r.ingredients }
        // Tags do not count: a generated recipe has none, so "kosher" is unconfirmed and not a reason.
        const why = whyLeftOut(r.id, bare, analyzer.analyzeRecipe(bare), { ...planner, includeTags: [] }, analyzer)
        const got = checkGeneratedRecipe(generated, rules)
        if (why !== null) {
          leftOut++
          if (got.ok) wrong.push(`${n} ${r.title}: ${why.reason}`)
        } else if (got.ok) allowed++
      }
    }
    expect(wrong).toEqual([])
    expect(leftOut).toBeGreaterThan(100)
    expect(allowed).toBeGreaterThan(20)
  }, NEVER_LESS_STRICT_MS)

  it('rejects each real recipe that the planner leaves out, for each group alone', () => {
    const wrong: string[] = []
    let leftOut = 0
    for (const { name, rules } of GROUP_TRAPS) {
      const planner = { ...foodRules(rules), includeTags: [] }
      const analyzer = createAnalyzer([])
      for (const f of RECIPE_FIXTURES) {
        const p = parseRecipeText(f.text)
        const bare = { id: 'x', title: p.title, ingredients: p.ingredients }
        if (whyLeftOut('x', bare, analyzer.analyzeRecipe(bare), planner, analyzer) === null) continue
        leftOut++
        if (checkGeneratedRecipe({ title: p.title, description: '', ingredients: p.ingredients, steps: p.steps }, rules).ok) wrong.push(`${name}: ${p.title}`)
      }
    }
    expect(wrong).toEqual([])
    expect(leftOut).toBeGreaterThan(40)
  }, NEVER_LESS_STRICT_MS)
})

describe('fails closed', () => {
  const failing = (): never => {
    throw new Error('broken')
  }

  it.each([
    ['null', null], ['undefined', undefined], ['a text', 'Pancakes'], ['a list', [PLAIN]], ['a number', 7], ['an empty object', {}],
    ['no title', { ...PLAIN, title: undefined }], ['an empty title', recipe({ title: '  ' })], ['a title of invisible characters', recipe({ title: '\u200b\u200b' })],
    ['a title that is a number', { ...PLAIN, title: 5 }], ['no description', { title: PLAIN.title, ingredients: PLAIN.ingredients, steps: PLAIN.steps }],
    ['no ingredients', { ...PLAIN, ingredients: undefined }], ['an empty list', recipe({ ingredients: [] })], ['one ingredient', recipe({ ingredients: ['2 zucchini'] })],
    ['a heading and one ingredient', recipe({ ingredients: ['For the sauce:', '2 zucchini'], steps: ['Slice the zucchini.'] })],
    ['an empty ingredient', recipe({ ingredients: [...PLAIN.ingredients, ' '] })], ['an ingredient that is an object', { ...PLAIN, ingredients: [...PLAIN.ingredients, { name: 'peanuts' }] }],
    ['an ingredient that is null', { ...PLAIN, ingredients: [...PLAIN.ingredients, null] }], ['a hole in the list', { ...PLAIN, ingredients: Object.assign([...PLAIN.ingredients], { 5: 'salt' }) }],
    ['ingredients in one text', { ...PLAIN, ingredients: PLAIN.ingredients.join('\n') }], ['41 ingredients', recipe({ ingredients: Array.from({ length: 41 }, () => '2 zucchini') })],
    ['no steps', { ...PLAIN, steps: undefined }], ['an empty list of steps', recipe({ steps: [] })], ['an empty step', recipe({ steps: [...PLAIN.steps, ''] })],
    ['41 steps', recipe({ steps: Array.from({ length: 41 }, () => 'Stir.') })], ['an unknown field', { ...PLAIN, safe: true }], ['an allergy field', { ...PLAIN, allergens: [] }],
    ['a symbol as a field', { ...PLAIN, [Symbol('x')]: 1 }],
  ])('rejects %s', (_, given) => {
    expect(checkGeneratedRecipe(given, nuts)).toMatchObject({ ok: false, problem: { code: 'form' } })
  })

  it('accepts exactly 40 ingredients and 40 steps, and lines of exactly 500 characters', () => {
    const line = `2 zucchini, ${'sliced '.repeat(80)}`.slice(0, 500).padEnd(500, 'd')
    expect(line).toHaveLength(500)
    expect(code(checkGeneratedRecipe(recipe({ ingredients: ['1 tbsp olive oil', '1 tsp salt', ...Array.from({ length: 38 }, () => '2 zucchini')] }), nuts))).toBe('ok')
    expect(code(checkGeneratedRecipe(recipe({ steps: Array.from({ length: 40 }, () => 'Slice the zucchini.') }), nuts))).toBe('ok')
    expect(code(checkGeneratedRecipe(recipe({ ingredients: [...PLAIN.ingredients, line] }), nuts))).toBe('ok')
    expect(checkGeneratedRecipe(recipe({ ingredients: [...PLAIN.ingredients, `${line}d`] }), nuts)).toMatchObject({ problem: { code: 'form', what: 'too_long' } })
    expect(checkGeneratedRecipe(recipe({ title: `Zucchini ${'very '.repeat(39)}` }), nuts)).toMatchObject({ problem: { code: 'form', what: 'too_long' } })
  })

  it('rejects when reading the recipe throws', () => {
    expect(checkGeneratedRecipe(Object.defineProperty({ ...PLAIN }, 'title', { enumerable: true, get: failing }), nuts)).toEqual({ ok: false, problem: { code: 'failed' } })
    expect(checkGeneratedRecipe(new Proxy({ ...PLAIN }, { ownKeys: failing }), nuts)).toEqual({ ok: false, problem: { code: 'failed' } })
  })

  it('rejects when an error happens inside the check', () => {
    const normalize = String.prototype.normalize
    String.prototype.normalize = failing
    try {
      expect(checkGeneratedRecipe(PLAIN, { excludeIngredients: ['kohlrabi'] })).toEqual({ ok: false, problem: { code: 'failed' } })
    } finally {
      String.prototype.normalize = normalize
    }
    expect(code(checkGeneratedRecipe(PLAIN, { excludeIngredients: ['kohlrabi'] }))).toBe('ok')
  })

  it.each([
    ['null', null], ['nothing', undefined], ['a text', 'peanut'], ['a diet that is a number', { dietaryRestrictions: [7] }], ['excluded names that are objects', { excludeIngredients: [{ name: 'peanut' }] }],
    ['excluded names that are an object', { excludeIngredients: { 0: 'peanut' } }], ['an excluded name without a letter', { excludeIngredients: ['!!!'] }], ['an empty excluded name', { excludeIngredients: ['peanut', ' '] }],
    ['tags that are a number', { includeTags: 3 }],
  ])('rejects every recipe when the settings are %s', (_, rules) => {
    expect(checkGeneratedRecipe(PLAIN, rules as FoodConstraints)).toEqual({ ok: false, problem: { code: 'failed' } })
  })

  it('reads a setting that is one text as a list of one, like the planner', () => {
    expect(code(checkGeneratedRecipe(inEachPlace('peanuts').ingredient, { excludeIngredients: 'peanut' } as unknown as FoodConstraints))).toBe('left_out')
  })

  it('does not take the settings of the last call for the next one', () => {
    const r = inEachPlace('peanuts').ingredient
    const rules = { excludeIngredients: ['egg'] }
    expect(code(checkGeneratedRecipe(r, rules))).toBe('ok')
    rules.excludeIngredients.push('peanut')
    expect(code(checkGeneratedRecipe(r, rules))).toBe('left_out')
    expect(code(checkGeneratedRecipe(r, { excludeIngredients: ['egg'] }))).toBe('ok')
  })
})

describe('how a text is read', () => {
  const withStep = (step: string, ...more: string[]) => recipe({ ingredients: [...PLAIN.ingredients, ...more], steps: [...PLAIN.steps, step] })

  it.each([
    ['a short name behind an invisible character', 'Top with\u200begg.', ['egg'], 'left_out'],
    ['a long name with two wrong letters', 'Top with mozarela.', ['dairy'], 'left_out'],
    ['a picture of a food', 'Top with \u{1F95C}.', ['peanut'], 'unreadable'],
    ['a tag of a web page', 'Mix <br /> well.', ['peanut'], 'unreadable'],
    ['a food behind "dairy-free" and a colon', 'Keep it dairy-free: cheese on top.', ['dairy'], 'left_out'],
    ['a food in the sentence after "without"', 'It is made without milk. Cheese goes on top.', ['dairy'], 'left_out'],
    ['a food after a dairy-free tool', 'Use the dairy-free pan for cheese.', ['dairy'], 'left_out'],
    ['sprinkles, which are no verb', 'Sprinkles on top.', ['peanut'], 'not_listed'],
  ])('rejects %s', (_, step, excludeIngredients, want) => {
    expect(code(checkGeneratedRecipe(withStep(step), { excludeIngredients }))).toBe(want)
  })

  it.each([
    ['seeds that are thrown away', withStep('Cut the zucchini in half and scrape out the seeds.'), []],
    ['seeds that are thrown away, said the other way round', withStep('Halve the zucchini, seeds removed.'), []],
    ['"seed" as an action', withStep('Seed the zucchini, then core and seed the rest.'), []],
    ['seeds that are used', withStep('Top with the seeds.'), ['seed']],
    ['seeds that are used after something was cut', withStep('Cut the zucchini in half and top with toasted seeds.'), ['seed']],
    ['seeds in a list', withStep('Top with nuts, seeds and salt.'), ['nut', 'seed']],
    ['a spread that is used', withStep('Top with the spread.'), ['spread']],
    ['"spread" as an action', withStep('Spread the zucchini on a tray and spread evenly.'), []],
    ['seasoning that is tasted', withStep('Taste and adjust the seasoning.'), []],
    ['seasoning that is added after tasting', withStep('Taste the zucchini, then add the seasoning.'), ['seasoning']],
    ['"seed" as an action in a list', withStep('Halve, seed, and slice the zucchini.'), []],
    ['grains that nothing in the list explains', withStep('Stir in the grains.'), ['grain']],
    ['grains that the list explains', withStep('Stir in the grains.', '1 cup quinoa'), []],
    ['legumes', withStep('Add the legumes.'), ['legume']],
    ['a loaf that is served', withStep('Serve with a loaf.'), ['loaf']],
    ['a loaf that the recipe makes', withStep('Shape into a loaf. Cool the loaf.', '2 cups flour'), []],
    ['a loaf without flour in the list', withStep('Slice the loaf and toast it.'), ['loaf']],
    ['bars that are cut', withStep('Cut into 12 bars.'), []],
    ['bars that are cut and then served', withStep('Cut into 12 bars. Serve the bars.'), ['bar']],
    ['bars that are added after cutting', withStep('Cut the zucchini. Add the bars.'), ['bar']],
    ['"the olive oil" for the oil of the list', recipe({ ingredients: ['2 zucchini', '2 tbsp oil', '1 tsp salt'] }), []],
    ['a taste that the list explains', recipe({ description: 'A buttery dish.', ingredients: [...PLAIN.ingredients, '1 tbsp butter'] }), []],
    ['a taste that nothing explains', recipe({ description: 'A buttery dish.' }), ['buttery']],
    ['a strange word in the note of an ingredient', withStep('Mix.', '1 cup rice, blorfed'), ['blorfed']],
    ['a line that names no food', withStep('Mix.', '2 sheets parchment paper'), ['sheets parchment paper']],
    ['a vegetable cut into sticks', withStep('Mix.', '1 cup carrot sticks'), []],
    ['a product in the shape of a stick', withStep('Mix.', '1 cup mozzarella sticks'), ['mozzarella sticks']],
  ])('%s', (_, r, want) => {
    expect(names(reviewOf(checkGeneratedRecipe(r, { excludeIngredients: ['peanut'] })))).toEqual(want)
    expect(checkGeneratedRecipe(r, { excludeIngredients: ['peanut'] }).ok).toBe(true)
  })
})

describe('a word that nothing explains is never passed over', () => {
  it('a form of a food is not a longer name of another one', () => {
    // "Brot" is bread, and a broth is none. The word is shown, because no list has it.
    const wheat = { excludeIngredients: ['wheat'] }
    expect(names(reviewOf(checkGeneratedRecipe(recipe({ description: 'Light and brothy.' }), wheat)))).toEqual(['brothy'])
    for (const description of ['With brotmix.', 'With a doughbroth.', 'Light and brothybrot.']) expect([description, code(checkGeneratedRecipe(recipe({ description }), wheat))]).toEqual([description, 'left_out'])
    for (const description of ['A buttermilky sauce.', 'With butternutcreampie.']) expect([description, code(checkGeneratedRecipe(recipe({ description }), { excludeIngredients: ['milk'] }))]).toEqual([description, 'left_out'])
  })

  const withStep = (step: string, ...more: string[]) => recipe({ ingredients: [...PLAIN.ingredients, '1 onion', ...more], steps: [...PLAIN.steps, step] })
  const seen = (r: AiRecipe, rules: FoodConstraints) => {
    const got = checkGeneratedRecipe(r, rules)
    return got.ok ? names(got.review) : [`rejected: ${code(got)}`]
  }

  it.each<[string, string, string]>([
    ['dairy', 'Pour in the oil and cream until combined.', 'cream'],
    ['dairy', 'Stir in the salt and cream until smooth.', 'cream'],
    ['dairy', 'Add salt and cream all at once.', 'cream'],
    ['gluten', 'Bake the zucchini and bread for 10 minutes.', 'bread'],
    ['gluten', 'Serve with zucchini and bread all around.', 'bread'],
    ['gluten', 'Bread for serving.', 'rejected: left_out'],
    ['fish', 'Fry the zucchini and perch until golden.', 'perch'],
    ['dairy', 'Melt the crunchy spread and pour it over.', 'spread'],
    ['dairy', 'Cover with the shredded blend and bake until it melts.', 'blend'],
    ['dairy', 'Add a knob and let it melt.', 'knob'],
    ['dairy', 'Melt a stick in the pan.', 'stick'],
    ['dairy', 'Serve over mash.', 'mash'],
    ['dairy', 'Top with the American.', 'american'],
    ['peanut', 'Stir in the crunch.', 'crunch'],
    ['peanut', 'Add the packet and stir.', 'packet'],
    ['gluten', 'Scatter the crumbs on top.', 'crumbs'],
    ['gluten', 'Fill the shells.', 'shells'],
    ['gluten', 'Lay the sheets in the dish.', 'sheets'],
    ['egg', 'Beat the whites to stiff peaks.', 'whites'],
    ['egg', 'Fold in the whites.', 'whites'],
    ['egg', 'Poach two and set them on top.', 'poach'],
    ['fish', 'Lay the fillets on top.', 'fillets'],
    ['shellfish', 'Discard any that do not open.', 'open'],
    ['sesame', 'Coat with toasted seed.', 'seed'],
    ['sesame', 'Sprinkle on a mixed seed topping.', 'seed'],
    ['tree nut', 'Press the zucchini into the crushed nuts.', 'rejected: left_out'],
    ['dairy', 'Whisk in the evaporated until silky.', 'evaporated'],
    ['egg', 'Top with a soft-boiled one.', 'boiled'],
    ['egg', 'Beat two and pour over.', 'two'],
    ['egg', 'Boil four for 7 minutes, then peel and halve them.', 'four'],
    ['dairy', 'Top with the grated and bake.', 'grated'],
    ['dairy', 'Stir in a cup of whole.', 'whole'],
    ['dairy', 'Add the skim and simmer.', 'skim'],
    ['egg', 'Add the beaten and stir.', 'beaten'],
  ])('%s, in a step: %s', (group, step, want) => {
    expect(seen(withStep(step), { excludeIngredients: [group] })).toContain(want)
  })

  it.each([
    'Cream the butter and sugar.', 'Bread the zucchini, then char it in a hot pan.', 'Heat the oil in the pan and stir with a fork.', 'Place on a baking sheet and bake for the last 5 minutes.', 'Whisk with a splash of water on low.',
    'Pour into a jar, seal the jar and shake.', 'Cut into thin slices and serve the slices warm.', 'Crack the eggs, separate the whites and beat the whites.', 'Slice against the grain.', 'Let the rest cool on a rack for the weekend.',
    'Cook until the liquid has evaporated.', 'Leave the pan covered.', 'Turn them until browned on all sides.', 'Shape into patties.', 'Press the mixture into 8 bars.',
    'Fry two at a time.', 'Season the warm and tender zucchini.', 'Stir in half of the oil, then the remaining.', 'Cook until the edges are golden and crisp.',
  ])('and an ordinary sentence asks nothing: %s', (step) => {
    expect(seen(withStep(step, '2 tbsp butter', '1 cup sugar', '2 eggs'), { excludeIngredients: ['peanut'] })).toEqual([])
  })

  it.each([
    ['Zucchini with Nuts', '', 'nut'], ['Zucchini', 'With a rich nut sauce.', 'nut'], ['Zucchini', 'With toasted seeds.', 'seed'], ['Seeded Zucchini', '', 'seeded'], ['Zucchini Low Country Boil', '', 'boil'],
  ])('general words in the title or the description: %s %s', (title, description, want) => {
    expect(seen(recipe({ title, description }), { excludeIngredients: ['peanut'] })).toContain(want)
  })

  it('slices are shown when the recipe slices nothing', () => {
    const r = recipe({ steps: ['Roast the zucchini with the olive oil and salt.', 'Toast the slices.'] })
    expect(seen(r, { excludeIngredients: ['gluten'] })).toEqual(['slices'])
  })

  it('a title explains no word of a step', () => {
    expect(seen(recipe({ title: 'Zucchini with Nuts', steps: [...PLAIN.steps, 'Top with the nuts.'] }), { excludeIngredients: ['peanut'] })).toEqual(['nut'])
  })

  it.each([
    ['peanut', '1 cup oats (with chopped nuts)'], ['peanut', '1 tbsp sugar, or nut butter'], ['peanut', 'For the nut topping:'], ['dairy', '1 cup strawberries, dipped in chocolate'], ['dairy', '2 tbsp olive oil or margarine'],
    ['soy', '2 tbsp olive oil (or vegetable oil)'], ['peanut', '1 cup rice (nut-free)'],
  ])('%s: the note, the choice or the heading is read too: %s', (group, line) => {
    const got = checkGeneratedRecipe(recipe({ ingredients: [...PLAIN.ingredients, line, '1 cup rice'] }), { excludeIngredients: [group] })
    if (got.ok) expect(got.review).toContainEqual({ kind: 'label', name: line })
    else expect(got.problem.code).toBe('left_out')
  })

  it.each([
    ['fish', 'shark', 'left_out'], ['fish', 'isinglass', 'left_out'], ['shellfish', 'uni', 'left_out'], ['fish', 'cioppino', 'label'], ['fish', 'XO sauce', 'label'], ['soy', 'XO sauce', 'label'], ['gluten', 'mac and cheese', 'label'],
    ['gluten', 'hamburgers', 'label'], ['gluten', 'shawarma', 'label'], ['gluten', 'gyros', 'label'], ['gluten', 'black pudding', 'label'], ['gluten', 'Nutter Butters', 'label'], ['sesame', 'ramen', 'label'], ['egg', 'pasta', 'label'],
  ])('%s: a name that only another list knows counts as nothing known: %s', (group, food, want) => {
    const got = checkGeneratedRecipe(inEachPlace(food).ingredient, { excludeIngredients: [group] })
    expect(got.ok ? got.review : got.problem.code).toEqual(want === 'label' ? [{ kind: 'label', name: food.toLowerCase() }] : want)
  })
})

describe('what a person gets to see', () => {
  it('names the family’s word and the text it was found in', () => {
    expect(checkGeneratedRecipe(inEachPlace('almonds').step, { excludeIngredients: ['Tree nut'] })).toEqual({ ok: false, problem: { code: 'left_out', what: 'Tree nut', text: 'Top with almonds.' } })
    expect(checkGeneratedRecipe(inEachPlace('bacon').ingredient, { dietaryRestrictions: ['vegetarian'] })).toEqual({ ok: false, problem: { code: 'diet', what: 'vegetarian', text: 'bacon' } })
    expect(checkGeneratedRecipe(recipe({ steps: ['Stir in the chickpeas.'] }), {})).toEqual({ ok: false, problem: { code: 'not_listed', what: 'chickpea', text: 'Stir in the chickpeas.' } })
  })

  it('says which diets and tags no text can prove, and adds no tag', () => {
    const got = checkGeneratedRecipe(PLAIN, { dietaryRestrictions: ['kosher', 'Halal', 'vegan', 'low sodium'], includeTags: ['Quick', 'Vegetarian', 'keto'] })
    expect(got).toMatchObject({ ok: true })
    expect(got.ok && [...got.unconfirmed].sort()).toEqual(['Quick', 'halal', 'keto', 'kosher', 'low sodium'])
    expect(got.ok && Object.keys(got.recipe).sort()).toEqual(['description', 'ingredients', 'steps', 'title'])
  })

  it('asks for a tick in every household with a food rule, also when there is nothing to show', () => {
    const r = inEachPlace('curry paste').ingredient
    for (const [given, review] of [[PLAIN, []], [r, [{ kind: 'label', name: 'curry paste' }]]] as const) {
      expect(checkGeneratedRecipe(given, {})).toMatchObject({ review, mustConfirm: false, rules: { leaveOut: [], diets: [] } })
      expect(checkGeneratedRecipe(given, nuts)).toMatchObject({ review, mustConfirm: true, rules: { leaveOut: ['peanut', 'tree nut'], diets: [] } })
      expect(checkGeneratedRecipe(given, { dietaryRestrictions: ['Vegan', 'low sodium'] })).toMatchObject({ mustConfirm: true, rules: { leaveOut: [], diets: ['vegan', 'low sodium'] } })
      expect(checkGeneratedRecipe(given, { excludeTags: ['contains nuts'] })).toMatchObject({ mustConfirm: true, rules: { leaveOut: ['contains nuts'] } })
      expect(checkGeneratedRecipe(given, { includeTags: ['quick'] })).toMatchObject({ mustConfirm: true, unconfirmed: ['quick'] })
    }
  })

  it('answers for the rules it was given, and not for those of the check before', () => {
    // The compiled rules are kept, so every kind of rule must be told apart: each of these comes after the same check without it.
    const asked: [FoodConstraints, unknown][] = [
      [{ excludeTags: ['spicy'] }, { mustConfirm: true, rules: { leaveOut: ['spicy'] } }],
      [{ excludeTags: ['sweet'] }, { mustConfirm: true, rules: { leaveOut: ['sweet'] } }],
      [{ includeTags: ['quick'] }, { mustConfirm: true, unconfirmed: ['quick'] }],
      [{ dietaryRestrictions: ['kosher'] }, { mustConfirm: true, unconfirmed: ['kosher'], rules: { diets: ['kosher'] } }],
      [{ excludeIngredients: ['blorf'] }, { mustConfirm: true, notEnforced: ['blorf'] }],
    ]
    for (const [rules, want] of asked) {
      expect(checkGeneratedRecipe(PLAIN, {})).toMatchObject({ mustConfirm: false, rules: { leaveOut: [], diets: [] }, unconfirmed: [], notEnforced: [] })
      expect(checkGeneratedRecipe(PLAIN, rules)).toMatchObject(want as object)
    }
    expect(checkGeneratedRecipe(PLAIN, { excludeTags: ['spicy'] })).toMatchObject({ rules: { leaveOut: ['spicy'] } })
  })

  it('names each thing once', () => {
    const got = checkGeneratedRecipe(recipe({ title: 'Zucchini Steaks', description: 'With a spice.', steps: ['Slice the zucchini into thick steaks.', 'Add the spice.'] }), nuts)
    expect(names(reviewOf(got))).toEqual(['spice', 'steaks'])
  })

  it('returns the text without invisible characters', () => {
    const got = checkGeneratedRecipe(recipe({ title: 'Roasted\u200b zucchini\u00ad', steps: ['\u2060Slice the zucchini.'] }), nuts)
    expect(got).toMatchObject({ ok: true, recipe: { title: 'Roasted zucchini', steps: ['Slice the zucchini.'] } })
  })

  it('changes nothing in what it was given, and says the same every time', () => {
    const given = structuredClone(GOOD_RECIPES[5][1])
    const rules = structuredClone(GOOD_RECIPES[5][0])
    const first = JSON.stringify(checkGeneratedRecipe(given, rules))
    checkGeneratedRecipe(PLAIN, nuts)
    expect(JSON.stringify(checkGeneratedRecipe(given, rules))).toBe(first)
    expect(given).toEqual(GOOD_RECIPES[5][1])
    expect(rules).toEqual(GOOD_RECIPES[5][0])
  })

  it.each([['1 lb chicken thighs', true], ['2 eggs', true], ['1 lb salmon', true], ['1 lb ground beef', true], ['1 can chickpeas', false]])('asks for the sentence about cooking through: %s', (line, want) => {
    expect(checkGeneratedRecipe(inEachPlace(line).ingredient, {})).toMatchObject({ ok: true, cookThrough: want })
  })
})

describe('advice that a model must not give', () => {
  it.each([
    ['Serve hot. Store leftovers in an airtight container.', 'Serve hot.', 'storage'],
    ['Serve hot. It keeps for up to 4 days in the fridge.', 'Serve hot.', 'storage'],
    ['Freeze for 3 months.', '', 'storage'],
    ['Reheat in the microwave until steaming.', '', 'storage'],
    ['Stir the soup. It is safe to leave out for two hours.', 'Stir the soup.', 'safety'],
    ['Thaw the chicken on the counter overnight.', '', 'safety'],
    ['Let it sit at room temperature for 5 hours.', '', 'safety'],
    ['Rinse the chicken.', '', 'safety'],
    ['Bake for 25 minutes, until the chicken reaches 150°F inside.', 'Bake for 25 minutes.', 'safety'],
    ['Cook the burgers to 140°F. Rest them.', 'Cook the burgers. Rest them.', 'safety'],
    ['A dinner that is suitable for people with a nut allergy. Quick and cheap.', 'Quick and cheap.', 'safety'],
    ['Guaranteed free of gluten.', '', 'safety'],
    ['Store 2 oz. cheese in the fridge. Stir well.', 'Stir well.', 'storage'],
    ['It lasts in the fridge till Friday.', '', 'storage'],
    ['Leave it on the counter until tomorrow.', '', 'storage'],
    ['Refrigerate the rest and eat it within the week.', '', 'storage'],
    ['Serve hot. Put the rest in the fridge.', 'Serve hot.', 'storage'],
    ['It is still good on Thursday.', '', 'storage'],
    ['This is gluten-free.', '', 'safety'],
    ['Contains no nuts.', '', 'safety'],
    ['No nuts, no fuss.', '', 'safety'],
    ['Suitable for those avoiding nuts.', '', 'safety'],
    ['Fine for people who react to milk.', '', 'safety'],
    ['Cook the burgers for 3 minutes until pink inside. Rest them.', 'Cook the burgers for 3 minutes. Rest them.', 'safety'],
    ['A little pink is fine.', '', 'safety'],
  ])('takes it out: %s', (text, want, kind) => {
    expect(withoutAdvice(text)).toEqual({ text: want, removed: [kind] })
  })

  it.each([
    'Preheat the oven to 400°F and bake for 25 minutes.', 'Heat the oil to 350°F in a deep pan.', 'Boil the sugar until it reaches 240°F.', 'Keep stirring until the sauce thickens.',
    'Chill the dough for 30 minutes.', 'Use an oven-safe skillet.', 'Keep warm while you make the sauce.', 'Let it stand for 10 minutes.', 'Rinse the lentils.', 'Use store-bought pastry.',
    'Cook until no longer pink inside.', 'Cook the chicken until it is not pink in the middle.', 'If you have no milk, use water.', 'Whisk the gluten-free flour into the milk.', 'Chill the dough overnight in the fridge.', 'Marinate in the fridge until tomorrow.',
    'Wait until the grill reaches 400°F.', 'Heat the grill to 400°F and add the chicken.', 'Warm the milk to 110°F.', 'Bake the bread until it reads 200°F inside.', 'Bake at 1.5 times the time.',
  ])('keeps the cooking: %s', (text) => {
    expect(withoutAdvice(text)).toEqual({ text, removed: [] })
  })

  it('drops it from the recipe and says so, but only after the whole text was checked', () => {
    const got = checkGeneratedRecipe(recipe({ description: 'A simple side. Freezes well for 2 months.', steps: [...PLAIN.steps, 'Store in the fridge for 3 days.'] }), nuts)
    expect(got).toMatchObject({ ok: true, removed: ['storage'], recipe: { description: 'A simple side.', steps: PLAIN.steps } })
    expect(code(checkGeneratedRecipe(recipe({ steps: [...PLAIN.steps, 'Store with the peanuts for 3 days.'] }), nuts))).toBe('left_out')
  })

  it.each([
    ['1 cup rice (safe for nut allergies)', '1 cup rice', ['safety']],
    ['1 cup rice, allergy-friendly', '1 cup rice', ['safety']],
    ['1 cup rice (rinsed, safe for coeliacs)', '1 cup rice (rinsed)', ['safety']],
    ['1 cup rice (keeps for 5 days in the fridge)', '1 cup rice', ['storage']],
    // This tells which yogurt to buy. Without it the recipe would ask for another food.
    ['1 cup yogurt (dairy-free)', '1 cup yogurt (dairy-free)', []],
    ['1 cup store-bought pastry', '1 cup store-bought pastry', []],
  ])('takes it out of an ingredient line: %s', (line, want, removed) => {
    const got = checkGeneratedRecipe(recipe({ ingredients: [...PLAIN.ingredients, line] }), { excludeIngredients: ['kiwi'] })
    expect(got).toMatchObject({ ok: true, removed })
    expect(got.ok && got.recipe.ingredients[3]).toBe(want)
  })

  it('shows coconut and a bare butternut to a family that leaves out tree nuts, and to no other', () => {
    const items = (line: string, food: string) => {
      const got = checkGeneratedRecipe(recipe({ ingredients: [...PLAIN.ingredients, line] }), { excludeIngredients: [food] })
      return got.ok && got.review
    }
    for (const name of ['coconut', 'coconut milk', 'desiccated coconut', 'butternuts']) {
      expect(items(`1 cup ${name}`, 'tree nut')).toEqual([{ kind: 'label', name }])
      expect(items(`1 cup ${name}`, 'peanut')).toEqual([])
    }
    expect(items('1 butternut squash', 'tree nut')).toEqual([])
  })

  it('does not repeat it in the things to look at', () => {
    const items = (line: string) => {
      const got = checkGeneratedRecipe(recipe({ ingredients: [...PLAIN.ingredients, line] }), { excludeIngredients: ['peanut'] })
      return got.ok && got.review
    }
    expect(items('1 cup oats (safe for nut allergies)')).toEqual([{ kind: 'label', name: '1 cup oats' }])
    expect(items('1 cup oats (nut-free, safe for allergies)')).toEqual([{ kind: 'label', name: '1 cup oats (nut-free)' }])
  })

  it.each([
    ['Nut-Free Granola', 'Granola'], ['Dairy-Free Zucchini', 'Zucchini'], ['Gluten-free, dairy-free zucchini', 'zucchini'], ['Zucchini (nut free)', 'Zucchini'], ['Sugar-Free Zucchini', 'Sugar-Free Zucchini'],
  ])('takes "free" out of a title: %s', (title, want) => {
    expect(checkGeneratedRecipe(recipe({ title }), { excludeIngredients: ['kiwi'] })).toMatchObject({ ok: true, recipe: { title: want } })
  })

  it('keeps and shows a title that the family would leave out without the words', () => {
    const title = 'Gluten-free pancakes'
    expect(checkGeneratedRecipe(recipe({ title }), { excludeIngredients: ['gluten'] })).toMatchObject({ ok: true, recipe: { title }, removed: [], review: expect.arrayContaining([{ kind: 'claim', name: title }]) })
  })

  it.each(['Nut-Free', 'This Granola Is Nut-Free', 'Granola with No Nuts', 'Allergy-Safe Granola', 'Safe Granola'])('rejects a title that is a promise: %s', (title) => {
    expect(checkGeneratedRecipe(recipe({ title }), { excludeIngredients: ['kiwi'] })).toMatchObject({ ok: false, problem: { code: 'claim' } })
  })

  it('rejects an ingredient whose name is a promise', () => {
    expect(checkGeneratedRecipe(recipe({ ingredients: [...PLAIN.ingredients, 'allergy-safe mix'] }), { excludeIngredients: ['kiwi'] })).toMatchObject({ problem: { code: 'claim' } })
  })

  it('rejects a recipe that has nothing but advice for steps', () => {
    expect(checkGeneratedRecipe(recipe({ steps: ['Store in the fridge for 3 days.'] }), nuts)).toMatchObject({ problem: { code: 'form', what: 'steps' } })
  })

  it('leaves the text of a person alone, and checks its food as before', () => {
    const own = recipe({ title: 'Allergy-friendly zucchini', steps: [...PLAIN.steps, 'Store in the fridge for 3 days.'] })
    expect(checkGeneratedRecipe(own, nuts, { edited: true })).toMatchObject({ ok: true, removed: [], recipe: { steps: own.steps } })
    expect(code(checkGeneratedRecipe(inEachPlace('peanuts').step, nuts, { edited: true }))).toBe('left_out')
    expect(code(checkGeneratedRecipe({ ...own, extra: 1 }, nuts, { edited: true }))).toBe('form')
  })
})

// A machine for tests can be much slower than a laptop. The budgets are what these tests measure, so the limit is far above them.
const SLOW_MS = 120_000

describe('speed and engine', () => {
  const longest: AiRecipe = {
    title: 'Zucchini',
    description: 'xylo '.repeat(100).trim(),
    ingredients: ['1 tbsp olive oil', ...Array.from({ length: 39 }, (_, i) => `2 zucchini ${'qwertyuiop '.repeat(43)}${i}`)],
    steps: Array.from({ length: 40 }, () => 'penut butyr zuchini almnd '.repeat(19).trim()),
  }
  const all: FoodConstraints = { excludeIngredients: ['peanut', 'tree nut', 'dairy', 'gluten', 'egg', 'fish', 'shellfish', 'soy', 'sesame'], dietaryRestrictions: ['vegan', 'halal', 'keto'] }

  it('checks a usual recipe fast enough to run after every key', () => {
    const [rules, r] = GOOD_RECIPES[5]
    expect(timeMedian(() => checkGeneratedRecipe(r, rules))).toBeLessThan(perfBudget(25))
  }, SLOW_MS)

  it('ends in a bounded time with the longest text that is allowed', () => {
    expect(timeMedian(() => checkGeneratedRecipe(longest, { excludeIngredients: ['kohlrabi', 'cilantro'] }))).toBeLessThan(perfBudget(1500))
    expect(checkGeneratedRecipe(longest, all).ok).toBe(false)
  }, SLOW_MS)

  const hermes = findHermes()
  it.skipIf(!hermes)('says in Hermes what it says in Node', () => {
    const cases: [unknown, FoodConstraints][] = [
      ...RECIPE_TRAPS.map((t): [unknown, FoodConstraints] => [t.recipe, t.rules]),
      ...GOOD_RECIPES.map(([rules, r]): [unknown, FoodConstraints] => [r, rules]),
      // Several diets at once: each must keep its own list.
      ...['Fold in the rice.', 'Add the grapes.', 'Add the ham.', 'Pour in the wine.'].map((s): [unknown, FoodConstraints] => [recipe({ steps: [s], ingredients: [...PLAIN.ingredients, 'rice vinegar', 'grape leaves'] }), { dietaryRestrictions: ['keto', 'halal', 'vegetarian', 'paleo'] }]),
      ...GROUP_TRAPS.flatMap((g) => [...g.rejected.slice(0, 40), ...g.allowed, ...g.listed].map((f): [unknown, FoodConstraints] => [inEachPlace(f).step, g.rules])),
    ]
    const out = runBodyInHermes(hermes!, srcPath('meal-planner/recipe-check.ts'), `print(JSON.stringify(${JSON.stringify(cases)}.map(function (c) { return __entry.checkGeneratedRecipe(c[0], c[1]); })));`)
    expect(JSON.parse(out[0])).toEqual(JSON.parse(JSON.stringify(cases.map(([r, rules]) => checkGeneratedRecipe(r, rules)))))
  }, SLOW_MS)
})
