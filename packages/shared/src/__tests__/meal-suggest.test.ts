import { describe, expect, it, vi } from 'vitest'
import {
  createSuggestCache,
  MAX_KEPT_LINES,
  MAX_KEPT_NAMES,
  dayNumber,
  dayToDate,
  ideaSentences,
  planMeals,
  startSuggestMeals,
  suggestionDay,
  suggestMeals,
  toBuyText,
  type LeftOutRecipe,
  type PlanInput,
  type ReasonFacts,
  type RecipeUse,
  type SuggestInput,
  type SuggestResult,
  type VersionedRecipe,
} from '../meal-planner'
import { pantryCoversIngredient } from '../ingredients'
import { ingredientKeys, keysCover } from '../ingredients/parse'
import { createAnalyzer } from '../meal-planner/analyze'
import { findHermes, runBodyInHermes, srcPath } from './fixtures/hermes-harness'
import { household, lcg, shuffled } from './fixtures/households'

/** docs/specs/recipe-ideas.md, section 4.4: Wednesday, October 14, 11:00, dinner. */
const TODAY = '2026-10-14'
const r = (id: string, title: string, tags: string[], ingredients: string[], more: Partial<VersionedRecipe> = {}): VersionedRecipe => ({ id, title, tags, ingredients, ...more })
/** The history by recipe id: when it was last made, how often, and when it is planned. */
const past = (uses: Record<string, Partial<RecipeUse>>): ReadonlyMap<string, RecipeUse> =>
  new Map(Object.entries(uses).map(([id, use]) => [id, { lastDate: null, count: 0, upcoming: [], ...use }]))
const EXAMPLE: SuggestInput = {
  today: TODAY,
  minuteOfDay: 11 * 60,
  recipes: [
    r('skillet', 'Chicken and rice skillet', ['Dinner'], ['1 1/2 lb chicken thighs', '1 cup rice', '1 onion, chopped', '2 cloves garlic', '2 carrots, sliced', '2 cups chicken broth', '3 cups spinach', '1 lemon', '1 tsp salt']),
    r('omelet', 'Spinach and cheddar omelet', ['Dinner', 'Quick', 'Vegetarian'], ['6 eggs', '2 cups spinach', '1/2 cup cheddar cheese', '1 tbsp butter', '1/4 tsp salt']),
    r('stew', 'Beef stew', ['Dinner', 'Slow cooker', 'Favorite'], ['2 lb beef chuck', '4 potatoes', '3 carrots', '1 onion', '4 cups beef broth', '2 tbsp tomato paste', '1 tsp thyme', '1 tsp salt']),
    r('spaghetti', 'Spaghetti with tomato sauce', ['Dinner', 'Italian', 'Vegetarian'], ['12 oz spaghetti', '1 can diced tomatoes', '3 cloves garlic', '1 onion', '2 tbsp olive oil', '1/2 cup basil', '1/2 cup parmesan cheese', '1/2 tsp salt']),
    r('tacos', 'Black bean tacos', ['Dinner', 'Mexican', 'Quick'], ['1 can black beans', '8 tortillas', '1 cup cheddar cheese', '1 onion', '1 lime', '1 avocado', '1/2 cup salsa']),
    r('shrimp', 'Shrimp stir fry', ['Dinner'], ['1 lb shrimp', '2 cups rice', '3 tbsp soy sauce', '2 cloves garlic', '1 onion']),
    r('bake', 'Pasta bake', ['Dinner', 'Italian'], ['1 lb penne', '2 cups ricotta', '3 cups tomato sauce']),
  ],
  history: past({
    skillet: { lastDate: '2026-09-09', count: 2 },
    stew: { lastDate: '2026-08-05', count: 1 },
    spaghetti: { lastDate: '2026-09-28', count: 5 },
    tacos: { lastDate: '2026-10-08', count: 6 },
    bake: { lastDate: '2026-10-13', count: 1 },
  }),
  pantry: [
    { name: 'chicken thighs', expiresOn: '2026-10-16' }, { name: 'spinach', expiresOn: '2026-10-15' }, { name: 'eggs', expiresOn: '2026-10-28' }, { name: 'milk', expiresOn: '2026-10-18' },
    ...['rice', 'spaghetti', 'cheddar cheese', 'onions', 'garlic', 'diced tomatoes', 'black beans', 'tortillas', 'carrots', 'soy sauce'].map((name) => ({ name })),
  ],
  staples: ['salt', 'black pepper', 'olive oil', 'butter'],
  constraints: { excludeIngredients: ['shellfish'] },
}

const example = (over: Partial<SuggestInput> = {}): SuggestInput => ({ ...EXAMPLE, ...over })
const ids = (s: SuggestResult) => s.ideas.map((i) => i.recipeId)
const scores = (s: SuggestResult) => Object.fromEntries(s.ideas.map((i) => [i.recipeId, i.score.toFixed(2)]))
const text = (s: SuggestResult, id: string) => s.ideas.find((i) => i.recipeId === id)!.sentences.map((x) => x.text).join(' ')
const codeOf = (s: SuggestResult, id: string) => s.leftOut.find((l) => l.recipeId === id)?.code
const daysBefore = (n: number, from = TODAY) => dayToDate(dayNumber(from)! - n)

describe('the worked example of the spec (section 4.4)', () => {
  it('gives the numbers of the table to two decimals', () => {
    const s = suggestMeals(example({ limit: 10 }))
    const row = (id: string) => {
      const { parts, score, stock } = s.ideas.find((i) => i.recipeId === id)!
      const shown = Object.entries(parts).filter(([, v]) => v !== 0).map(([k, v]) => `${k} ${v.toFixed(2)}`)
      return `${stock!.have} of ${stock!.total}: ${shown.join(', ')} = ${score.toFixed(2)}`
    }
    expect(s.error).toBeUndefined()
    expect(row('skillet')).toBe('7 of 9: stock 2.27, expiring 1.13, rested 1.00, liked 0.25 = 4.65')
    expect(row('omelet')).toBe('5 of 5: stock 3.00, expiring 0.63, rested 0.70, quick 0.30 = 4.63')
    expect(row('stew')).toBe('3 of 8: stock 0.93, rested 1.00, liked 1.00 = 2.93')
    expect(row('spaghetti')).toBe('6 of 8: stock 2.08, rested 0.57, liked 0.50, sameKind -1.00 = 2.15')
    expect(s.leftOut).toEqual([
      { recipeId: 'bake', code: 'repeat', reason: 'Made less than 7 days before' },
      { recipeId: 'shrimp', code: 'ingredient_excluded', reason: 'Possibly contains shellfish ("Shrimp stir fry")' },
      { recipeId: 'tacos', code: 'repeat', reason: 'Made less than 7 days before' },
    ])
  })

  it('shows skillet, omelet, stew at 11:00, and spaghetti instead of the stew from 14:00 on', () => {
    expect(ids(suggestMeals(EXAMPLE))).toEqual(['skillet', 'omelet', 'stew'])
    expect(ids(suggestMeals(example({ minuteOfDay: 13 * 60 + 59 })))).toEqual(['skillet', 'omelet', 'stew'])
    const late = suggestMeals(example({ minuteOfDay: 14 * 60, limit: 10 }))
    expect(ids(late)).toEqual(['skillet', 'omelet', 'spaghetti', 'stew'])
    expect(scores(late).stew).toBe('1.93')
  })

  it('without a usable pantry: stew 2.00, skillet 1.25, omelet 1.00', () => {
    const s = suggestMeals(example({ pantry: EXAMPLE.pantry.slice(0, 4) }))
    expect(s.pantryInUse).toBe(false)
    expect(ids(s)).toEqual(['stew', 'skillet', 'omelet'])
    expect(scores(s)).toEqual({ stew: '2.00', skillet: '1.25', omelet: '1.00' })
  })

  it('"What can I make?" with eggs, spinach and cheese: omelet 6.29, skillet 5.31', () => {
    const s = suggestMeals(example({ chosen: ['eggs', 'spinach', 'cheese'], closeMatch: allWords }))
    expect(scores(s)).toMatchObject({ omelet: '6.29', skillet: '5.31' })
    expect(ids(s).slice(0, 2)).toEqual(['omelet', 'skillet'])
    expect(s.ideas[0].closeMatches).toEqual([{ chosen: 'cheese', ingredient: 'cheddar cheese' }])
  })

  it('has the texts of section 4.5', () => {
    const s = suggestMeals(EXAMPLE)
    expect(text(s, 'skillet')).toBe('You have 7 of 9 ingredients. Use the spinach by tomorrow.')
    expect(text(s, 'omelet')).toBe('You have everything. Use the spinach by tomorrow.')
    expect(text(s, 'stew')).toBe('A favorite. Not made for 2 months.')
    expect(s.ideas.map((i) => i.toBuy)).toEqual(['To buy: chicken broth, lemon.', null, null])
    const fresh = suggestMeals(example({ pantry: EXAMPLE.pantry.map(({ name }) => ({ name })) }))
    expect(text(fresh, 'skillet')).toBe('You have 7 of 9 ingredients. Not made for a month.')
  })
})

/** Every word of the chosen name occurs in the ingredient: a stand-in for the close matches of PR 5. */
function allWords(chosen: string, ingredient: string): boolean {
  const have = ingredient.toLowerCase().split(' ')
  return chosen.toLowerCase().split(' ').every((w) => have.includes(w))
}

/** One plain recipe per id. No pantry, so only the parts under test give points. */
const dish = (id: string, tags: string[] = [], ingredients: string[] = [`1 lb ${id}`], more: Partial<VersionedRecipe> = {}) => r(id, `Dish ${id}`, tags, ingredients, more)
const run = (recipes: VersionedRecipe[], over: Partial<SuggestInput> = {}) => suggestMeals({ today: TODAY, recipes, pantry: [], constraints: {}, ...over })
const one = (recipe: VersionedRecipe, over: Partial<SuggestInput> = {}) => {
  const s = run([recipe], over)
  expect(s.error).toBeUndefined()
  return s.ideas[0]
}
const PANTRY = ['a1', 'a2', 'a3', 'a4', 'a5'].map((x) => ({ name: `thing ${x}` }))

describe('the parts of the score (section 4.3)', () => {
  it('rested: the days to the meal over 28, and 0.7 for a recipe that was never made', () => {
    const rested = (days: number, over: Partial<SuggestInput> = {}) => one(dish('beef'), { history: past({ beef: { lastDate: daysBefore(days) } }), ...over }).parts.rested
    expect([7, 14, 27, 28, 29, 300].map((d) => rested(d))).toEqual([0.25, 0.5, 0.964286, 1, 1, 1])
    expect(one(dish('beef')).parts.rested).toBe(0.7)
    expect(rested(13, { date: '2026-10-15' })).toBe(0.5)
  })

  it('liked: a heart gives 1, otherwise a quarter of 0.5 for each meal up to four', () => {
    const liked = (more: Partial<VersionedRecipe>, tags: string[], count: number) => one(dish('beef', tags, undefined, more), { history: past({ beef: { lastDate: daysBefore(30), count } }) }).parts.liked
    expect([0, 1, 3, 4, 9].map((n) => liked({}, [], n))).toEqual([0, 0.125, 0.375, 0.5, 0.5])
    expect(liked({ favorite: true }, [], 1)).toBe(1)
    expect(liked({}, ['Favorite'], 1)).toBe(1)
  })

  it('cuisine: a preferred cuisine as a tag, whatever the spelling', () => {
    expect(one(dish('beef', ['Middle Eastern']), { preferredCuisines: ['middle-eastern'] }).parts.cuisine).toBe(0.75)
    expect(one(dish('beef', ['Thai']), { preferredCuisines: ['middle-eastern'] }).parts.cuisine).toBe(0)
  })

  it('quick: Monday to Friday only, by the day of the meal', () => {
    const quick = (date: string) => one(dish('beef', ['Quick']), { date }).parts.quick
    expect(['2026-10-16', '2026-10-17', '2026-10-18', '2026-10-19'].map(quick)).toEqual([0.3, 0, 0, 0.3])
  })

  it('too late: a slow cooker recipe, for dinner, today, from 14:00', () => {
    const late = (over: Partial<SuggestInput>, tags = ['Slow cooker', 'Lunch', 'Dinner']) => one(dish('beef', tags), over).parts.tooLate
    expect(late({ minuteOfDay: 839 })).toBe(0)
    expect(late({ minuteOfDay: 840 })).toBe(-1)
    expect(late({ minuteOfDay: 1439 })).toBe(-1)
    expect(late({})).toBe(0)
    expect(late({ minuteOfDay: 840, date: '2026-10-15' })).toBe(0)
    expect(late({ minuteOfDay: 840, slot: 'lunch' })).toBe(0)
    expect(late({ minuteOfDay: 840 }, ['Dinner'])).toBe(0)
  })

  it('basic ingredients count a quarter, optional lines nothing, and both are counted in the text', () => {
    const idea = one(dish('x', [], ['1 lb beef', '1 cup water', '1 tsp salt', '2 tbsp canola oil', '1 lemon', 'thing a1, optional', 'thyme, optional']), { pantry: [...PANTRY, { name: 'beef' }], staples: ['Salt'] })
    // On hand: beef 1 + salt 0.25. Needed: beef, lemon, and three basics.
    expect(idea.parts.stock).toBeCloseTo((3 * 1.25) / 2.75, 5)
    expect(idea.stock).toEqual({ have: 3, total: 6 })
    expect(idea.missing).toEqual(['water', 'canola oil', 'lemon'])
  })

  it('a recipe of one ingredient can have it all, and one of none has no points', () => {
    expect(one(dish('x', [], ['1 lb beef']), { pantry: [...PANTRY, { name: 'beef' }] }).parts.stock).toBe(3)
    expect(one(dish('x', [], ['1 tsp salt']), { pantry: PANTRY, staples: ['salt'] }).parts.stock).toBe(3)
    expect(one(dish('x', [], ['!!!']), { pantry: PANTRY })).toMatchObject({ score: 0.7, parts: { stock: 0 } })
  })

  it('expiring: 1 - d / 6 for each item up to 5 days, half the sum, at most 1.5; an item counts once', () => {
    const expiring = (days: (number | null)[], lines = days.map((_, i) => `1 lb food${i}`)) =>
      one(dish('x', [], lines), { pantry: [...PANTRY, ...days.map((d, i) => ({ name: `food${i}`, expiresOn: d === null ? null : daysBefore(-d) }))] }).parts.expiring
    expect(expiring([0])).toBe(0.75)
    expect(expiring([3])).toBe(0.375)
    expect(expiring([5])).toBe(0.125)
    expect(expiring([6])).toBe(0)
    expect(expiring([null])).toBe(0)
    expect(expiring([-1])).toBe(0)
    expect(expiring([0, 0, 0, 0])).toBe(1.5)
    expect(expiring([0], ['1 lb food0', '2 cups food0'])).toBe(0.75)
  })

  it('an expired item is not on hand; a staple is, even when its pantry item has expired', () => {
    const butter = { name: 'butter', expiresOn: daysBefore(1) }
    expect(one(dish('x', [], ['1 tbsp butter']), { pantry: [...PANTRY, butter] }).stock).toEqual({ have: 0, total: 1 })
    expect(one(dish('x', [], ['1 tbsp butter']), { pantry: [...PANTRY, butter], staples: ['butter'] }).stock).toEqual({ have: 1, total: 1 })
  })

  it('a staple with a date still earns points for expiring', () => {
    expect(one(dish('x', [], ['1 tbsp butter']), { pantry: [...PANTRY, { name: 'butter', expiresOn: TODAY }], staples: ['butter'] }).parts.expiring).toBe(0.75)
  })

  it('the same main ingredient or kind as a meal of the day before, the same day or the day after', () => {
    const other = dish('other', ['Thai', 'Quick'], ['1 lb beef'])
    const like = (use: Partial<RecipeUse>, mine = dish('mine', ['Thai', 'Quick'], ['2 lb beef']), over: Partial<SuggestInput> = {}) => {
      const s = run([mine, other], { history: past({ other: use }), ...over })
      const { sameMain, sameKind } = s.ideas.find((i) => i.recipeId === 'mine')!.parts
      return [sameMain, sameKind]
    }
    expect(like({ lastDate: daysBefore(1) })).toEqual([-1.5, -1])
    expect(like({ lastDate: daysBefore(2) })).toEqual([0, 0])
    expect(like({ upcoming: [TODAY] })).toEqual([-1.5, -1])
    expect(like({ upcoming: [daysBefore(-1)] })).toEqual([-1.5, -1])
    expect(like({ upcoming: [daysBefore(-2)] })).toEqual([0, 0])
    expect(like({ lastDate: daysBefore(1) }, dish('mine', ['Quick', 'Dinner'], ['1 lb pork']))).toEqual([0, 0])
    expect(like({ lastDate: daysBefore(1) }, dish('mine', ['Thai'], ['1 lb pork']))).toEqual([0, -1])
    // A preferred cuisine is not a repeat, as in the planner. Neither is a heart.
    expect(like({ lastDate: daysBefore(1) }, dish('mine', ['Thai'], ['1 lb pork']), { preferredCuisines: ['Thai'] })).toEqual([0, 0])
    expect(run([dish('a', ['Favorite']), dish('b', ['Favorite'])]).ideas.map((i) => i.listPenalty)).toEqual([0, 0])
  })

  it('a meal of yesterday counts for variety even when the recipe itself is left out', () => {
    const s = run([dish('mine', [], ['1 lb shrimp paste noodles', '1 lb beef']), dish('beef', ['Thai'], ['1 lb beef', '1 lb shrimp']), dish('thai', ['Thai'])], {
      history: past({ beef: { lastDate: daysBefore(1) } }),
      constraints: { excludeIngredients: ['shrimp'] },
    })
    expect(s.ideas.find((i) => i.recipeId === 'thai')!.parts.sameKind).toBe(-1)
  })

  it('chosen: a point for each one used, half for a close match, over all chosen', () => {
    const chosen = (names: string[], closeMatch?: SuggestInput['closeMatch']) => run([dish('x', [], ['2 large eggs', '1 lb chicken thighs', 'parsley, optional'])], { chosen: names, closeMatch }).ideas[0]?.parts.chosen
    expect(chosen(['Eggs'])).toBe(2)
    expect(chosen(['Eggs', 'rice'])).toBe(1)
    expect(chosen(['eggs', 'Egg', ' '])).toBe(2)
    expect(chosen(['Eggs', 'egg', 'rice'])).toBe(1)
    expect(chosen(['eggs', '!!!'])).toBe(2)
    expect(chosen(['parsley'])).toBe(2)
    expect(chosen(['chicken'])).toBeUndefined()
    expect(chosen(['chicken'], allWords)).toBe(1)
    expect(run([dish('x', [], ['!!!'])], { chosen: ['eggs'], closeMatch: () => true }).empty).toBe('not_chosen')
    const close = (names: string[]) => run([dish('x', [], ['1 lb chicken thighs', '1 cup cheddar cheese'])], { chosen: names, closeMatch: allWords }).ideas[0].closeMatches.map((c) => c.chosen)
    expect(close([' chicken ', 'cheese'])).toEqual(['cheese', 'chicken'])
    expect(close(['cheese', 'chicken'])).toEqual(['cheese', 'chicken'])
  })
})

describe('lines that nobody can read, or buy', () => {
  const beef = { pantry: [...PANTRY, { name: 'beef' }] }
  it('never "You have everything.", and no full points for stock, while a line is unreadable', () => {
    const idea = one(dish('x', [], ['1 lb beef', '2 cups', '1 tbsp']), beef)
    expect([idea.stock, idea.unreadable, idea.parts.stock, idea.toBuy]).toEqual([{ have: 1, total: 1 }, 2, 1, null])
    expect(idea.sentences.map((s) => s.code)).toEqual(['never_made'])
    for (const line of ['!!!', '1 1/2 lb', '2 x 400g', '1 cup']) {
      const { unreadable, parts, sentences } = one(dish('x', [], ['1 lb beef', line]), beef)
      expect([unreadable, parts.stock, sentences.map((s) => s.code)], line).toEqual([1, 1.5, ['never_made']])
    }
    const whole = one(dish('x', [], ['For the sauce:', '1 lb beef', '']), beef)
    expect([whole.unreadable, whole.parts.stock, whole.sentences[0].text]).toEqual([0, 3, 'You have everything.'])
    // What is known to be missing is still named.
    const half = one(dish('x', [], ['1 lb beef', '1 lemon', '2 cups']), beef)
    expect([half.sentences[0].text, half.parts.stock, half.toBuy]).toEqual(['You have 1 of 2 ingredients.', 1, 'To buy: lemon.'])
  })

  it('"to taste" and "½" are counted as on the recipe screen, but are not to buy', () => {
    for (const line of ['to taste', '½', '1/2', '(see note)', 'as needed']) {
      const idea = one(dish('x', [], ['1 lb beef', line]), beef)
      expect([idea.stock, idea.missing, idea.toBuy, idea.parts.stock], line).toEqual([{ have: 1, total: 2 }, [], null, 1.5])
    }
    expect(one(dish('x', [], ['1 lb beef', '200 г курицы']), beef).missing).toEqual(['г курицы'])
  })

  it('"salt and pepper" is on hand when both are, and only then', () => {
    const line = (text: string, staples: string[], pantry: SuggestInput['pantry'] = []) => one(dish('x', [], [text]), { pantry: [...PANTRY, ...pantry], staples }).stock!.have
    for (const text of ['salt and pepper', 'Salt & pepper to taste', 'kosher salt and freshly ground black pepper']) {
      expect([line(text, ['salt', 'pepper']), line(text, ['Salt', 'black pepper']), line(text, ['salt'], [{ name: 'Black pepper' }])], text).toEqual([1, 1, 1])
      expect([line(text, ['salt']), line(text, ['black pepper']), line(text, ['salt'], [{ name: 'pepper', expiresOn: daysBefore(1) }])], text).toEqual([0, 0, 0])
    }
    expect([line('salt and pepper shrimp', ['salt', 'pepper']), line('pepper jack', ['salt', 'pepper'])]).toEqual([0, 0])
    expect(one(dish('x', [], ['salt and pepper']), { pantry: PANTRY, staples: ['salt', 'pepper'] })).toMatchObject({ missing: [], toBuy: null, parts: { stock: 3, expiring: 0 } })
  })
})

describe('the list', () => {
  it('three ideas are three different dinners: a recipe like one above it moves down', () => {
    const s = run([
      dish('a', ['Thai'], ['1 lb beef'], { favorite: true }), dish('b', ['Greek'], ['1 lb beef'], { favorite: true }),
      dish('c', ['Thai'], ['1 lb pork'], { favorite: true }), dish('d', [], ['1 lb cod']), dish('e', [], ['1 lb tofu']),
    ], { limit: 5 })
    // a: 1.7. d and e: 0.7. c loses 1.0 and has 0.7, b loses 1.5 and has 0.2.
    expect(s.ideas.map((i) => [i.recipeId, i.score, i.listPenalty])).toEqual([['a', 1.7, 0], ['c', 1.7, -1], ['d', 0.7, 0], ['e', 0.7, 0], ['b', 1.7, -1.5]])
  })

  it('a penalty counts for the best one so far and for the next one', () => {
    // After a, b has 1.7 - 1.5 = 0.2, and c, which comes later, has 0.7.
    const s = run([dish('a', [], ['1 lb beef'], { favorite: true }), dish('b', [], ['1 lb beef'], { favorite: true }), dish('c')])
    expect(ids(s)).toEqual(['a', 'c', 'b'])
    const t = run([dish('a', [], ['1 lb beef'], { favorite: true }), dish('b'), dish('c', [], ['1 lb beef'], { favorite: true })])
    expect(ids(t)).toEqual(['a', 'b', 'c'])
  })

  it('a tie is a tie, although 2.45 - 1.5 is not exactly 0.95 for a computer', () => {
    const liked = (id: string, title: string) => r(id, title, ['Thai'], ['1 lb beef'], { favorite: true })
    const go = (like: VersionedRecipe, plain: VersionedRecipe) => ids(run([liked('a', 'A'), like, plain], { preferredCuisines: ['Thai'], history: past({ [plain.id]: { count: 2 } }) }))
    expect(go(liked('c', 'Z'), r('b', 'M', [], ['1 lb cod']))).toEqual(['a', 'b', 'c'])
    expect(go(liked('b', 'Z'), r('c', 'M', [], ['1 lb cod']))).toEqual(['a', 'c', 'b'])
  })

  it('the wording does not depend on the order of tags or cuisines', () => {
    for (const mix of [(l: string[]) => l, (l: string[]) => [...l].reverse()]) {
      const s = run([dish('x', mix(['Thai', 'Greek'])), dish('y', mix(['Spicy', 'Old']))], { preferredCuisines: mix(['Thai', 'Greek']), constraints: { excludeTags: mix(['Spicy', 'Old']) } })
      expect([text(s, 'x'), s.leftOut[0].reason]).toEqual(['Not planned in the last year. You like Greek food.', 'Has the excluded tag "old"'])
    }
  })

  it('of three copies of one id the same one is kept, in every order', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((t) => ({ id: 'x', title: t, ingredients: [] }))
    for (const recipes of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) expect(run(recipes).ideas.map((i) => i.title)).toEqual(['a'])
    const { warnings } = planMeals({ recipes: [...'zyzy'].map((id) => ({ id, title: id, ingredients: [] })), pantry: [], startDate: TODAY, endDate: TODAY, slots: ['dinner'], householdSize: 1, seed: 1 })
    expect(warnings.filter((w) => w.code === 'duplicate_recipe_id').map((w) => w.recipeId)).toEqual(['y', 'z'])
  })

  it('equal scores go to the lower title, then the lower id', () => {
    const s = run([r('z', 'apple', [], ['1 lb a']), r('b', 'Banana', [], ['1 lb b']), r('a', 'banana', [], ['1 lb c']), r('0', 'Cherry', [], ['1 lb d'])])
    expect(ids(s)).toEqual(['z', 'a', 'b'])
  })

  it('has 3 ideas, or 10 for chosen ingredients, or what the caller asks for', () => {
    const many = Array.from({ length: 12 }, (_, i) => dish(`food${i}`, [], [`1 lb food${i}`, '2 eggs']))
    expect(run(many).ideas).toHaveLength(3)
    expect(run(many, { chosen: ['eggs'] }).ideas).toHaveLength(10)
    expect(run(many, { limit: 5 }).ideas).toHaveLength(5)
    expect(run(many, { limit: 0 }).ideas).toHaveLength(0)
  })
})

describe('what is removed (section 4.2)', () => {
  const others = [dish('o1'), dish('o2'), dish('o3')]
  const left = (recipe: VersionedRecipe, over: Partial<SuggestInput> = {}) => codeOf(run([recipe, ...others], { limit: 10, ...over }), recipe.id)

  it.each<[string, VersionedRecipe, NonNullable<SuggestInput['constraints']>, LeftOutRecipe['code']]>([
    ['an ingredient to leave out', dish('x', [], ['1 cup hummus']), { excludeIngredients: ['sesame'] }, 'ingredient_excluded'],
    ['an allergen in a heading', dish('x', [], ['For the peanut sauce:', '1 cup water']), { excludeIngredients: ['peanut'] }, 'ingredient_excluded'],
    ['a diet', dish('x', [], ['1 lb beef']), { dietaryRestrictions: ['vegan'] }, 'dietary_restriction'],
    ['a diet word', dish('x', ['Halal'], ['1 lb bacon']), { dietaryRestrictions: ['halal'] }, 'dietary_restriction'],
    ['an excluded tag', dish('x', ['Spicy']), { excludeTags: ['spicy'] }, 'tag_excluded'],
    ['a required tag', dish('x', []), { includeTags: ['vegetarian'] }, 'include_tags'],
    ['a recipe never to suggest', dish('x'), { excludeRecipeIds: ['x'] }, 'excluded_id'],
  ])('%s', (_name, recipe, constraints, code) => {
    expect(left(recipe, { constraints })).toBe(code)
    expect(left(recipe)).toBeUndefined()
  })

  it('a recipe that does not fit the meal', () => {
    expect(left(dish('x', ['Dessert']))).toBe('slot_fit')
    expect(left(dish('x', ['Breakfast']))).toBe('slot_fit')
    expect(left(dish('x', ['Breakfast']), { slot: 'breakfast' })).toBeUndefined()
    expect([left(dish('x'), { slot: 'lunch' }), left(dish('x', ['Dinner']), { slot: 'lunch' })]).toEqual([undefined, 'slot_fit'])
  })

  it('a recipe planned from today to 7 days after the meal', () => {
    const planned = (ahead: number, over: Partial<SuggestInput> = {}) => left(dish('x'), { history: past({ x: { upcoming: [daysBefore(-ahead)] } }), ...over })
    expect([-1, 0, 7, 8].map((d) => planned(d))).toEqual([undefined, 'planned', 'planned', undefined])
    // For a meal on Saturday, what is planned on Thursday counts too.
    expect(planned(1, { date: '2026-10-17' })).toBe('planned')
    expect(planned(10, { date: '2026-10-17' })).toBe('planned')
    // A longer no-repeat window looks as far ahead as it looks back.
    expect([13, 14].map((d) => planned(d, { constraints: { noRepeatDays: 14 } }))).toEqual(['planned', undefined])
    expect([7, 8].map((d) => planned(d, { constraints: { noRepeatDays: 0 } }))).toEqual(['planned', undefined])
  })

  it('the no-repeat window, which is the planner\'s: 7 days apart is allowed', () => {
    const made = (days: number, noRepeatDays?: number) => left(dish('x'), { history: past({ x: { lastDate: daysBefore(days) } }), constraints: { noRepeatDays } })
    expect([1, 6, 7].map((d) => made(d))).toEqual(['repeat', 'repeat', undefined])
    expect(made(1, 0)).toBeUndefined()
    expect([13, 14].map((d) => made(d, 14))).toEqual(['repeat', undefined])
    // 0 turns the rule off for the planner too, even twice on one day.
    const plan = planMeals({ recipes: [dish('x')], pantry: [], startDate: TODAY, endDate: TODAY, slots: ['lunch', 'dinner'], householdSize: 1, seed: 1, constraints: { noRepeatDays: 0 }, options: { allowRepeatFallback: false } })
    expect(plan.slots.map((x) => x.recipeId)).toEqual(['x', 'x'])
  })

  it('a dismissed recipe', () => {
    expect(left(dish('x'), { dismissedRecipeIds: ['x'] })).toBe('dismissed')
  })

  it('fewer than three left: the window gives way, longest ago first, after the others, and the text says so', () => {
    const history = past({ a: { lastDate: daysBefore(2) }, b: { lastDate: daysBefore(4) }, c: { lastDate: daysBefore(1) } })
    const recipes = [dish('a', ['Favorite']), dish('b'), dish('c', ['Favorite']), dish('d')]
    const s = run(recipes, { history })
    expect(ids(s)).toEqual(['d', 'b', 'a'])
    expect(s.relaxed).toBe(true)
    expect(s.ideas.map((i) => [i.relaxed, i.listPenalty])).toEqual([[false, 0], [true, 0], [true, 0]])
    expect(text(s, 'b')).toBe('Made 4 days ago.')
    expect(text(s, 'a')).toBe('A favorite. Made 2 days ago.')
    expect(codeOf(s, 'c')).toBe('repeat')
    const three = run([...recipes, dish('e'), dish('f')], { history, limit: 10 })
    expect(ids(three)).toEqual(['d', 'e', 'f'])
    expect(three.relaxed).toBe(false)
    expect(run(recipes, { history, limit: 1 }).relaxed).toBe(false)
  })

  it('made on the same day: the better score first, then the title', () => {
    const all = past(Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, { lastDate: daysBefore(3) }])))
    expect(ids(run([dish('a'), dish('b', ['Quick']), dish('c', ['Favorite']), dish('d')], { history: all }))).toEqual(['c', 'b', 'a'])
  })

  it('"What can I make?" ignores the window, and says when the recipe was made', () => {
    const s = run([dish('a', [], ['2 eggs']), dish('b')], { chosen: ['eggs'], history: past({ a: { lastDate: daysBefore(6) } }) })
    expect(ids(s)).toEqual(['a'])
    expect(text(s, 'a')).toBe('You have everything. Made 6 days ago.')
    expect([s.relaxed, codeOf(s, 'b')]).toEqual([false, 'not_chosen'])
  })
})

describe('empty and small cases (section 4.6)', () => {
  const nuts = [dish('n1', [], ['1 cup almonds']), dish('n2', [], ['1 cup walnuts'])]
  it('no recipes', () => {
    expect(run([])).toEqual({ ideas: [], leftOut: [], relaxed: false, empty: 'no_recipes', pantryInUse: false, warnings: [] })
  })
  it('1 to 3 recipes: all that are allowed, the ones not made lately first', () => {
    const s = run([dish('a'), dish('b'), nuts[0]], { history: past({ a: { lastDate: daysBefore(3) } }), constraints: { excludeIngredients: ['nut'] } })
    expect([ids(s), s.relaxed, s.empty]).toEqual([['b', 'a'], true, null])
  })
  it('the pantry is in use from 5 items that are neither staples nor expired', () => {
    const inUse = (pantry: SuggestInput['pantry'], staples: string[] = []) => run([dish('beef')], { pantry, staples }).pantryInUse
    expect(inUse(PANTRY)).toBe(true)
    expect(inUse(PANTRY.slice(1))).toBe(false)
    expect(inUse(PANTRY, ['Thing A1'])).toBe(false)
    expect(inUse([...PANTRY.slice(1), { name: 'old milk', expiresOn: daysBefore(1) }])).toBe(false)
    expect(inUse([...PANTRY.slice(1), { name: 'milk', expiresOn: TODAY }])).toBe(true)
  })
  it('a pantry that is not in use gives no points and no words', () => {
    const idea = one(dish('beef'), { pantry: [{ name: 'beef', expiresOn: TODAY }] })
    expect([idea.parts.stock, idea.parts.expiring, idea.stock, idea.missing, idea.toBuy]).toEqual([0, 0, null, [], null])
    expect(idea.sentences.map((s) => s.code)).toEqual(['never_made'])
  })
  it('everything is left out by the food settings', () => {
    expect(run(nuts, { constraints: { excludeIngredients: ['nut'] } }).empty).toBe('food_settings')
    expect(run([...nuts, dish('c')], { constraints: { excludeIngredients: ['nut'], excludeRecipeIds: ['c'] } }).empty).toBe('food_settings')
    expect(run(nuts, { constraints: { excludeRecipeIds: ['n1', 'n2'] } }).empty).toBe('none_left')
    expect(run([...nuts, dish('c', ['Dessert'])], { constraints: { excludeIngredients: ['nut'] } }).empty).toBe('none_left')
  })
  it('everything is dismissed, also when it was made this week', () => {
    const history = past({ n1: { lastDate: daysBefore(2) } })
    expect(run(nuts, { dismissedRecipeIds: ['n1', 'n2'], history }).empty).toBe('dismissed')
    expect(run(nuts, { dismissedRecipeIds: ['n2'], constraints: { excludeRecipeIds: ['n1'] } }).empty).toBe('dismissed')
  })
  it('no recipe uses the chosen ingredients', () => {
    expect(run(nuts, { chosen: ['eggs'] }).empty).toBe('not_chosen')
  })
  it('a recipe without readable ingredients can appear, without a stock sentence', () => {
    const idea = one(dish('a', [], ['For the sauce:', '!!!', '']), { pantry: PANTRY })
    expect([idea.stock, idea.toBuy, idea.sentences.map((s) => s.code)]).toEqual([null, null, ['never_made']])
  })
  it('dinner is planned or the category is hidden: no day to suggest for; today counts until 20:00', () => {
    const day = (minuteOfDay: number, planned: string[] = [], hidden = false) => suggestionDay({ today: '2026-10-31', minuteOfDay, planned, hidden })
    const today = { date: '2026-10-31', when: 'today' }
    const tomorrow = { date: '2026-11-01', when: 'tomorrow' }
    expect([day(0), day(20 * 60 - 1), day(20 * 60)]).toEqual([today, today, tomorrow])
    expect(day(600, ['2026-10-31'])).toEqual(tomorrow)
    expect(day(600, ['2026-11-01'])).toEqual(today)
    expect(day(20 * 60, ['2026-11-01'])).toBeNull()
    expect(day(600, ['2026-10-31', '2026-11-01'])).toBeNull()
    expect(day(600, [], true)).toBeNull()
    expect(suggestionDay({ today: 'x', minuteOfDay: 0, planned: [] })).toBeNull()
  })
})

describe('bad input gives an empty result with an error, never an exception', () => {
  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['a date that does not exist', { ...EXAMPLE, today: '2026-02-30' }],
    ['a meal date that does not exist', { ...EXAMPLE, date: 'Friday' }],
    ['a meal date before today', { ...EXAMPLE, date: '2026-10-13' }],
    ['no food settings', { ...EXAMPLE, constraints: undefined }],
    ['an unknown meal', { ...EXAMPLE, slot: 'brunch' }],
    ['tags that are no list', { ...EXAMPLE, constraints: { includeTags: 'vegetarian' } }],
    ['ingredients to leave out that are no list', { ...EXAMPLE, constraints: { excludeIngredients: 5 } }],
    ['a close match that throws', { ...EXAMPLE, chosen: ['x'], closeMatch: () => { throw new Error('no') } }],
  ])('%s', (_name, input) => {
    expect(suggestMeals(input as SuggestInput)).toEqual({ ideas: [], leftOut: [], relaxed: false, empty: 'error', pantryInUse: false, warnings: [], error: expect.stringMatching(/./) })
  })

  it('the error is the message, also of something thrown that is no Error', () => {
    const thrown = (what: unknown) => suggestMeals({ ...EXAMPLE, chosen: ['x'], closeMatch: () => { throw what } }).error
    expect([thrown(new Error('no')), thrown('text')]).toEqual(['no', 'text'])
    expect(suggestMeals({ ...EXAMPLE, constraints: null } as unknown as SuggestInput).error).toBe('constraints are missing')
  })

  it('numbers that are none give the default', () => {
    for (const bad of [NaN, Infinity, 'x' as unknown as number]) {
      expect(ids(suggestMeals(example({ limit: bad })))).toHaveLength(3)
      expect(codeOf(suggestMeals(example({ constraints: { noRepeatDays: bad } })), 'tacos')).toBe('repeat')
    }
  })

  it('one ingredient to leave out that is bare text and not a list still counts, for the planner too', () => {
    const recipes = [dish('nutty', [], ['1 cup peanut butter']), dish('beef')]
    const constraints = { excludeIngredients: 'peanut' as unknown as string[] }
    expect(run(recipes, { constraints }).leftOut.map((l) => [l.recipeId, l.reason])).toEqual([['nutty', 'Possibly contains peanut ("1 cup peanut butter")']])
    const plan = planMeals({ recipes, pantry: [], startDate: TODAY, endDate: TODAY, slots: ['dinner'], householdSize: 1, seed: 1, constraints })
    expect(plan.excluded.map((l) => l.recipeId)).toEqual(['nutty'])
  })

  it('a diet that is not known gives the warning of the planner, also from a kept cache', () => {
    const cache = createSuggestCache()
    const go = (dietaryRestrictions: unknown) => {
      const constraints = { dietaryRestrictions: dietaryRestrictions as string[] }
      const plan = planMeals({ recipes: [dish('tofu')], pantry: [], startDate: TODAY, endDate: TODAY, slots: ['dinner'], householdSize: 1, seed: 1, constraints })
      const { warnings } = suggestMeals({ today: TODAY, pantry: [], recipes: [dish('tofu')], constraints }, cache)
      expect(warnings).toEqual(plan.warnings)
      return warnings.map((w) => w.message)
    }
    expect(go([])).toEqual([])
    expect(go(['peanut allergy', 'vegan'])).toEqual(['Unknown dietary restriction "peanut allergy" ignored.'])
    expect(go(['vegan'])).toEqual([])
    expect(go(['fish allergy', 'vegan'])).toEqual(['Unknown dietary restriction "fish allergy" ignored.'])
    expect(go('nut-free')).toEqual(['constraints.dietaryRestrictions is not a list. It was read as one restriction.'])
    expect(go({ a: 1 })).toEqual(['constraints.dietaryRestrictions is not a list. It was ignored.'])
  })

  it('empty and odd food settings remove nothing, and the others still count', () => {
    expect(run([dish('egg'), dish('beef')], { constraints: { includeTags: [' '], excludeTags: [''], excludeIngredients: ['', null, 5, 'egg'] as string[] } }).leftOut.map((l) => l.recipeId)).toEqual(['egg'])
  })

  it('a recipe without a title and with odd lines is still checked for diets', () => {
    const bare = (line: string) => ({ id: 'x', tags: ['Halal'], ingredients: [null, 5, line] }) as unknown as VersionedRecipe
    for (const [diet, bad] of [['vegan', '1 cup milk'], ['halal', '4 slices bacon']]) {
      const s = (line: string) => run([bare(line)], { constraints: { dietaryRestrictions: [diet] } })
      expect([s(bad).leftOut.map((l) => l.code), ids(s('1 carrot')), s('1 carrot').error]).toEqual([['dietary_restriction'], ['x'], undefined])
    }
  })

  it('odd entries in the lists are passed over', () => {
    const odd = { ...EXAMPLE, recipes: [null, 5, { id: '' }, { id: 'bare' }, ...EXAMPLE.recipes], pantry: [null, { name: 5 }, { name: '' }, ...EXAMPLE.pantry], staples: [null, ...EXAMPLE.staples!], limit: 10 }
    const s = suggestMeals(odd as unknown as SuggestInput)
    expect(s.error).toBeUndefined()
    expect(scores(s)).toEqual({ ...scores(suggestMeals(example({ limit: 10 }))), bare: '0.70' })
    expect(suggestMeals({ ...EXAMPLE, recipes: null } as unknown as SuggestInput).empty).toBe('no_recipes')
  })
})

describe('the sentences (section 4.5)', () => {
  const FACTS: ReasonFacts = { today: dayNumber(TODAY)!, stock: null, expiring: null, favorite: false, lastMadeDay: dayNumber(TODAY)! - 10, insideWindow: false, timesMade: 0, cuisine: null }
  const say = (over: Partial<ReasonFacts>) => ideaSentences({ ...FACTS, ...over }).map((s) => s.text)

  it('rest, at its limits', () => {
    const rest = (days: number) => say({ lastMadeDay: FACTS.today - days })
    expect([13, 14, 27, 28, 59, 60, 300].map(rest)).toEqual([
      [], ['Not made for 2 weeks.'], ['Not made for 2 weeks.'], ['Not made for a month.'], ['Not made for a month.'], ['Not made for 2 months.'], ['Not made for 2 months.'],
    ])
    expect(say({ lastMadeDay: null })).toEqual(['Not planned in the last year.'])
  })

  it('stock: everything, from half on, and nothing below half', () => {
    const stock = (have: number, total: number) => say({ stock: { have, total, unreadable: 0 } })
    expect([stock(9, 9), stock(8, 9), stock(4, 8), stock(5, 9), stock(4, 9), stock(0, 0), stock(0, 1)]).toEqual([
      ['You have everything.'], ['You have 8 of 9 ingredients.'], ['You have 4 of 8 ingredients.'], ['You have 5 of 9 ingredients.'], [], [], [],
    ])
  })

  it('expiry: today, tomorrow, the weekday, and the date from a week on', () => {
    const use = (days: number, name = 'spinach') => say({ expiring: { name, day: FACTS.today + days } })[0]
    expect([0, 1, 2, 6, 7, 18].map((d) => use(d))).toEqual([
      'Use the spinach today.', 'Use the spinach by tomorrow.', 'Use the spinach by Friday.', 'Use the spinach by Tuesday.', 'Use the spinach by October 21.', 'Use the spinach by November 1.',
    ])
    expect(use(1, ' Chicken  Thighs')).toBe('Use the chicken thighs by tomorrow.')
    expect(use(1, 'BBQ sauce')).toBe('Use the BBQ sauce by tomorrow.')
  })

  it('only an item that expires within 3 days of the meal is named, and the first of several', () => {
    const said = (days: number[], over: Partial<SuggestInput> = {}) =>
      one(dish('x', ['Favorite'], days.map((_, i) => `1 lb food${i}`)), { pantry: [...PANTRY, ...days.map((d, i) => ({ name: `Food${i}`, expiresOn: daysBefore(-d) }))], ...over }).sentences[1].text
    expect(said([3])).toBe('Use the food0 by Saturday.')
    expect(said([4])).toBe('A favorite.')
    expect(said([3, 0, 1])).toBe('Use the food1 today.')
    expect(said([4], { date: '2026-10-15' })).toBe('Use the food0 by Sunday.')
  })

  it('a cuisine reads as people write it', () => {
    const like = (cuisine: string) => say({ cuisine })[0]
    expect(['bbq', 'soul-food', 'seafood', 'tex-mex', 'thai'].map(like)).toEqual(['You like BBQ food.', 'You like Soul Food.', 'You like Seafood.', 'You like Tex-Mex food.', 'You like Thai food.'])
  })

  it('never says "everything" while a line is unreadable', () => {
    expect([say({ stock: { have: 2, total: 2, unreadable: 1 } }), say({ stock: { have: 1, total: 2, unreadable: 1 } })]).toEqual([[], ['You have 1 of 2 ingredients.']])
  })

  it('favorite, often from 4 times, cuisine', () => {
    expect(say({ favorite: true, timesMade: 4, cuisine: 'mexican' })).toEqual(['A favorite.', 'You make this often.'])
    expect(say({ timesMade: 3, cuisine: 'middle-eastern' })).toEqual(['You like Middle Eastern food.'])
  })

  it('at most two, in the order of the spec', () => {
    const all: Partial<ReasonFacts> = { stock: { have: 1, total: 1, unreadable: 0 }, expiring: { name: 'milk', day: FACTS.today }, favorite: true, lastMadeDay: null, timesMade: 9, cuisine: 'thai' }
    expect(say(all)).toEqual(['You have everything.', 'Use the milk today.'])
    expect(say({ ...all, stock: null })).toEqual(['Use the milk today.', 'A favorite.'])
    expect(say({ ...all, stock: null, expiring: null })).toEqual(['A favorite.', 'Not planned in the last year.'])
    expect(say({ ...all, stock: null, expiring: null, favorite: false })).toEqual(['Not planned in the last year.', 'You make this often.'])
  })

  it('a recipe from inside the window always says when it was made', () => {
    const made = (days: number, over: Partial<ReasonFacts> = {}) => say({ insideWindow: true, lastMadeDay: FACTS.today - days, ...over })
    expect([made(0), made(1), made(2)]).toEqual([['Made today.'], ['Made yesterday.'], ['Made 2 days ago.']])
    expect(made(4, { stock: { have: 1, total: 1, unreadable: 0 }, expiring: { name: 'milk', day: FACTS.today }, favorite: true })).toEqual(['You have everything.', 'Made 4 days ago.'])
    expect(made(4, { stock: { have: 1, total: 1, unreadable: 0 }, expiring: { name: 'milk', day: FACTS.today } })).toEqual(['You have everything.', 'Made 4 days ago.'])
    expect(made(20)).toEqual(['Made 20 days ago.'])
  })

  it('names one to three things to buy, each once', () => {
    expect([[], ['Lemon'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd']].map(toBuyText)).toEqual([null, 'To buy: lemon.', 'To buy: a, b, c.', null])
    const idea = one(dish('x', [], ['1 lb beef', '2 lb beef, cubed', '1 lemon']), { pantry: PANTRY })
    expect([idea.stock, idea.toBuy]).toEqual([{ have: 0, total: 3 }, 'To buy: beef, lemon.'])
  })
})

// --- many households --------------------------------------------------------------------------------------------

/** The household as the suggestions see it: the past and the plan of the planner's constraints become the history. */
function suggestInput(n: number): SuggestInput {
  const { plan, today, staples } = household(n)
  const { recentlyEaten = [], alreadyPlanned = [], ...constraints } = plan.constraints!
  const rnd = lcg(n + 5)
  return {
    today,
    minuteOfDay: Math.floor(rnd() * 1440),
    recipes: plan.recipes.map((recipe, i) => ({ ...recipe, updatedAt: `v${i % 3}` })),
    pantry: plan.pantry,
    staples,
    constraints,
    preferredCuisines: plan.preferredCuisines,
    history: past(Object.fromEntries(plan.recipes.map(({ id }) => {
      const lastDate = recentlyEaten.find((e) => e.recipeId === id)?.date ?? null
      return [id, { lastDate, count: lastDate ? 1 + Math.floor(rnd() * 5) : 0, upcoming: alreadyPlanned.filter((p) => p.recipeId === id).map((p) => p.date) }]
    }))),
    dismissedRecipeIds: plan.recipes.filter(() => rnd() < 0.05).map((x) => x.id),
    chosen: rnd() < 0.25 ? ['eggs', 'rice', 'peanut', 'butter'].filter(() => rnd() < 0.6) : undefined,
    limit: rnd() < 0.3 ? 10 : undefined,
  }
}

const HOUSEHOLDS = Array.from({ length: 300 }, (_, n) => n)
const SOME = HOUSEHOLDS.slice(0, 100)
/** For a shared CI runner, which is about four times slower than a laptop. */
const SLOW = { timeout: 120_000 }

describe('generated households', () => {
  it('a recipe the planner leaves out is never suggested, not even when the window is relaxed', SLOW, () => {
    let relaxed = 0
    let removed = 0
    for (const n of HOUSEHOLDS) {
      const input = suggestInput(n)
      const { excluded } = planMeals(household(n).plan)
      const out = new Set(excluded.map((e) => e.recipeId))
      const tight: SuggestInput = { ...input, chosen: undefined, history: past(Object.fromEntries(input.recipes.map((x) => [x.id, { lastDate: daysBefore(1, input.today) }]))), constraints: { ...input.constraints, noRepeatDays: 7 } }
      for (const i of [input, tight, { ...tight, limit: 10 }]) {
        const s = suggestMeals(i)
        expect(s.error).toBeUndefined()
        expect(s.ideas.filter((x) => out.has(x.recipeId)), `household ${n}`).toEqual([])
        const codes = Object.fromEntries(s.leftOut.map((l) => [l.recipeId, l.code]))
        for (const e of excluded) expect(codes[e.recipeId], `household ${n}, ${e.recipeId}`).toBe(e.code)
        if (s.relaxed) relaxed++
      }
      removed += out.size
    }
    expect(relaxed).toBeGreaterThan(200)
    expect(removed).toBeGreaterThan(1000)
  })

  it('every recipe is an idea, left out with one reason, or below the limit', SLOW, () => {
    for (const n of SOME) {
      const input = { ...suggestInput(n), limit: 1000 }
      const s = suggestMeals(input)
      expect([...ids(s), ...s.leftOut.map((l) => l.recipeId)].sort()).toEqual([...new Set(input.recipes.map((x) => x.id))].sort())
      for (const i of s.ideas) expect(i.score).toBe(Math.round(i.score * 1e6) / 1e6)
      if (s.ideas.length > 0 || s.leftOut.length > 0) expect(s.empty === null).toBe(s.ideas.length > 0)
    }
  })

  it('the order of the input does not matter, and nothing in it is changed', SLOW, () => {
    for (const n of SOME) {
      const input = suggestInput(n)
      const all = () => JSON.stringify([input, [...input.history!]])
      const before = all()
      const rnd = lcg(n + 99)
      const mix = <T,>(list: readonly T[] | undefined) => list && shuffled(list, rnd)
      const c = input.constraints!
      const mixed: SuggestInput = {
        ...input,
        recipes: shuffled(input.recipes, rnd).map((x) => ({ ...x, tags: mix(x.tags) })),
        pantry: shuffled(input.pantry, rnd),
        staples: mix(input.staples),
        history: new Map(shuffled([...input.history!], rnd)),
        preferredCuisines: mix(input.preferredCuisines),
        dismissedRecipeIds: mix(input.dismissedRecipeIds),
        chosen: mix(input.chosen),
        constraints: { ...c, includeTags: mix(c.includeTags), excludeTags: mix(c.excludeTags), dietaryRestrictions: mix(c.dietaryRestrictions), excludeIngredients: mix(c.excludeIngredients) },
      }
      // Two copies of one id differ in the order of their tags, which decides the copy that is kept.
      const twice = new Set(input.recipes.map((x) => x.id)).size < input.recipes.length
      if (!twice) expect(suggestMeals(mixed), `household ${n}`).toEqual(suggestMeals(input))
      expect(all()).toBe(before)
    }
  })

  it('a kept cache changes no result, whichever household or settings came before', SLOW, () => {
    const cache = createSuggestCache()
    for (const n of SOME) {
      const input = suggestInput(n)
      const cold = suggestMeals(input)
      expect(suggestMeals(input, cache), `household ${n}, first`).toEqual(cold)
      expect(suggestMeals(input, cache), `household ${n}, again`).toEqual(cold)
      const other = { ...input, constraints: suggestInput(n + 1).constraints }
      expect(suggestMeals(other, cache), `household ${n}, other settings`).toEqual(suggestMeals(other))
    }
  })
})

describe('invisible characters hide nothing from the food rules', () => {
  const plan = (recipe: VersionedRecipe, constraints: SuggestInput['constraints']) =>
    planMeals({ recipes: [recipe], pantry: [], startDate: TODAY, endDate: TODAY, slots: ['dinner'], householdSize: 1, seed: 1, constraints }).excluded.map((e) => e.code)
  it.each<[string, VersionedRecipe, SuggestInput['constraints']]>([
    ['a zero-width space in an allergen', dish('x', [], ['1 cup pe\u200banuts']), { excludeIngredients: ['peanut'] }],
    ['a soft hyphen', dish('x', [], ['1 cup pea\u00adnuts']), { excludeIngredients: ['peanut'] }],
    ['a word joiner, for a term that is no group', dish('x', [], ['1 cup beans or mush\u2060rooms']), { excludeIngredients: ['mushroom'] }],
    ['a zero-width space that stands between two words', dish('x', [], ['1 cup wheat\u200bflour']), { excludeIngredients: ['gluten'] }],
    ['the title', { ...dish('x', [], ['1 egg']), title: 'Pe\u200banut stew' }, { excludeIngredients: ['peanut'] }],
    ['the title, for a term that is no group', { ...dish('x', [], ['1 egg']), title: 'Mush\u200broom stew' }, { excludeIngredients: ['mushroom'] }],
    ['a heading', dish('x', [], ['For the pe\u200banut sauce:', '1 egg']), { excludeIngredients: ['peanut'] }],
    ['the ingredient to leave out', dish('x', [], ['1 cup satay']), { excludeIngredients: ['pea\u200bnut'] }],
    ['a group of two words', dish('x', [], ['1 cup almonds']), { excludeIngredients: ['tree\u200bnut'] }],
    ['a diet', dish('x', [], ['1 lb be\u200bef']), { dietaryRestrictions: ['vegetarian'] }],
    ['the title, for a diet', { ...dish('x', [], ['1 egg']), title: 'Be\u200bef stew' }, { dietaryRestrictions: ['vegetarian'] }],
    ['a diet of words', dish('x', ['Halal'], ['4 slices ba\u200bcon']), { dietaryRestrictions: ['halal'] }],
  ])('%s', (_name, recipe, constraints) => {
    const codes = plan(recipe, constraints)
    expect(codes).toHaveLength(1)
    expect(run([recipe], { constraints }).leftOut.map((l) => l.code)).toEqual(codes)
  })

  it('and remove no recipe that is fine: a vegan title may name what it replaces', () => {
    expect(plan({ ...dish('x', [], ['1 cup to\u00adfu']), title: 'No-egg\u200b salad' }, { dietaryRestrictions: ['vegan'] })).toEqual([])
    expect(plan(dish('x', [], ['1 cup gluten\u200b-free flour']), { excludeIngredients: ['gluten'] })).toEqual([])
    expect(plan(dish('x', [], ['1 cup gluten-free flour']), { excludeIngredients: ['glu\u200bten'] })).toEqual([])
  })
})

describe('the parts of the planner that the suggestions share', () => {
  const plan = (recipes: VersionedRecipe[], over: Partial<PlanInput> = {}, days = 2) =>
    planMeals({ recipes, pantry: [], startDate: TODAY, endDate: daysBefore(1 - days), slots: ['dinner'], householdSize: 1, seed: 1, options: { weights: { jitter: 0, topPicks: 1 } }, ...over })

  it('the main ingredient is never an optional one', () => {
    const recipes = [dish('a', [], ['beef, optional', '1 lb pork']), dish('b', [], ['1 lb beef'])]
    expect(plan(recipes).slots[1].score!.mainRepeat).toBe(0)
    expect(run(recipes).ideas.map((i) => i.listPenalty)).toEqual([0, 0])
  })

  it('an item that expires on the last day of the horizon still counts', () => {
    const expiring = (days: number) => plan([dish('a', [], ['1 lb beef'])], { pantry: [{ name: 'beef', expiresOn: daysBefore(-days) }] }, 1).slots[0].score!.expiring
    expect([expiring(5) > 0, expiring(6)]).toEqual([true, 0])
  })

  it('an item with a date that cannot be read has not expired', () => {
    const pantry = [...PANTRY, { name: 'beef', expiresOn: 'soon' }]
    expect(plan([dish('a', [], ['1 lb beef'])], { pantry }, 1).slots[0].score).toMatchObject({ pantry: 3, expiring: 0 })
    expect(one(dish('a', [], ['1 lb beef']), { pantry }).parts).toMatchObject({ stock: 3, expiring: 0 })
  })

  it('a preferred cuisine and a required tag are no repeat', () => {
    const recipes = [dish('a', ['Thai']), dish('b', ['Thai'])]
    const second = (over: Partial<PlanInput>) => plan(recipes, over).slots[1].score!.tagRepeat
    expect([second({}), second({ preferredCuisines: ['Thai'] }), second({ constraints: { includeTags: ['thai'] } })]).toEqual([-1, 0, 0])
  })

  it('every line has the pantry items that `pantryCoversIngredient` gives it', () => {
    const words = ['ground', 'fresh', 'large', 'kosher', 'black', 'cumin', 'parsley', 'salt', 'pepper', 'egg', 'tomatoes', 'diced', 'chicken', 'breast', 'light', 'brown', 'sugar']
    const rnd = lcg(11)
    const name = () => Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => words[Math.floor(rnd() * words.length)]).join(' ')
    const pantry = Array.from({ length: 150 }, () => ({ name: name() }))
    const analyzer = createAnalyzer(pantry)
    let covered = 0
    for (let i = 0; i < 400; i++) {
      const line = `2 cups ${name()}, chopped`
      const found = analyzer.analyzeLine(line)!.coverers.map(analyzer.nameOf)
      expect(found.sort(), line).toEqual(pantry.map((p) => p.name).filter((p) => pantryCoversIngredient(p, line)).sort())
      if (found.length > 0) covered++
    }
    expect(covered).toBeGreaterThan(100)
    // Whole words only: both are "tomato" when matched, and "deseeded" holds the letters of "seeded".
    const covers = (pantryName: string, name: string) => keysCover(ingredientKeys(pantryName), ingredientKeys(name))
    expect([covers('seeded tomatoes', 'tomatoes'), covers('deseeded tomatoes', 'seeded tomatoes')]).toEqual([true, false])
  })
})

describe('no clock and no random number', () => {
  it('works when both throw', () => {
    const fail = () => { throw new Error('used') }
    const spies = [vi.spyOn(Math, 'random').mockImplementation(fail), vi.spyOn(Date, 'now').mockImplementation(fail)]
    const s = suggestMeals(EXAMPLE)
    spies.forEach((spy) => spy.mockRestore())
    expect(s.error).toBeUndefined()
    expect(s.ideas).toHaveLength(3)
  })
})

describe('the cache of the food rules', () => {
  const peanut = { excludeIngredients: ['peanut'] }
  const safe = dish('x', [], ['1 lb beef'], { updatedAt: '1' })
  const nutty = dish('x', [], ['1 cup peanuts'], { updatedAt: '2' })

  it('scans one recipe again when one recipe changes', () => {
    const cache = createSuggestCache()
    const recipes = [safe, dish('y', [], ['1 egg'], { updatedAt: '1' }), dish('z', [], ['1 cod'], { updatedAt: '1' })]
    run(recipes, { constraints: peanut })
    suggestMeals({ today: TODAY, pantry: [], recipes, constraints: peanut }, cache)
    const kept = new Map(cache.food.results)
    const s = suggestMeals({ today: TODAY, pantry: [], recipes: [nutty, recipes[1], recipes[2]], constraints: peanut }, cache)
    expect(codeOf(s, 'x')).toBe('ingredient_excluded')
    expect([...cache.food.results].filter(([id, v]) => kept.get(id) !== v).map(([id]) => id)).toEqual(['x'])
  })

  it('never uses a kept result for other text, other settings or a recipe that is back', () => {
    const cache = createSuggestCache()
    const go = (recipe: VersionedRecipe, constraints: SuggestInput['constraints']) => codeOf(suggestMeals({ today: TODAY, pantry: [], recipes: [recipe], constraints }, cache), 'x')
    expect(go(safe, peanut)).toBeUndefined()
    expect(go({ ...nutty, updatedAt: '1' }, peanut)).toBe('ingredient_excluded')
    expect(go({ ...safe, title: 'Peanut beef' }, peanut)).toBe('ingredient_excluded')
    expect(go(safe, peanut)).toBeUndefined()
    expect(go(safe, { excludeIngredients: ['beef'] })).toBe('ingredient_excluded')
    expect(go(safe, { dietaryRestrictions: ['vegetarian'] })).toBe('dietary_restriction')
    expect(go({ ...safe, tags: ['Spicy'] }, { excludeTags: ['spicy'] })).toBe('tag_excluded')
    expect(go(safe, { ...peanut, excludeRecipeIds: ['x'] })).toBe('excluded_id')
    expect(go(safe, peanut)).toBeUndefined()
  })

  it('scans again when the time of the last change is another one', () => {
    const cache = createSuggestCache()
    const kept = (updatedAt: string) => {
      suggestMeals({ today: TODAY, pantry: [], recipes: [{ ...safe, updatedAt }], constraints: {} }, cache)
      return cache.food.results.get('x')!
    }
    const first = kept('1')
    expect(kept('1')).toBe(first)
    expect(kept('2')).not.toBe(first)
  })

  it('starts the kept lines and names new above their limits, and gives the same result', () => {
    const cache = createSuggestCache()
    const first = suggestMeals(EXAMPLE, cache)
    const { lines, names } = cache
    for (let i = lines.size; i < MAX_KEPT_LINES; i++) lines.set(`old ${i}`, null)
    for (let i = names.size; i < MAX_KEPT_NAMES; i++) names.set(`old ${i}`, names.get('eggs')!)
    suggestMeals(EXAMPLE, cache)
    expect([cache.lines === lines, cache.names === names]).toEqual([true, true])
    lines.set('one more', null)
    names.set('one more', names.get('eggs')!)
    expect(suggestMeals(EXAMPLE, cache)).toEqual(first)
    expect([cache.lines.size < 100, cache.names.size < 100]).toEqual([true, true])
  })

  it('forgets recipes that are gone', () => {
    const cache = createSuggestCache()
    suggestMeals({ today: TODAY, pantry: [], recipes: [safe, dish('y')], constraints: {} }, cache)
    suggestMeals({ today: TODAY, pantry: [], recipes: [safe], constraints: {} }, cache)
    expect([...cache.food.results.keys()]).toEqual(['x'])
  })

  it('a calculation that is overtaken by one with other settings does not spoil its results', () => {
    const cache = createSuggestCache()
    const input = { today: TODAY, pantry: [], recipes: [nutty, dish('y'), dish('z')], constraints: {} }
    const slow = startSuggestMeals(input, cache)
    for (let i = 0; i < 3; i++) slow.step()
    expect(slow.result()).toBeNull()
    const s = suggestMeals({ ...input, constraints: peanut }, cache)
    while (slow.step());
    expect(codeOf(slow.result()!, 'x')).toBeUndefined()
    expect(codeOf(s, 'x')).toBe('ingredient_excluded')
    expect(suggestMeals({ ...input, constraints: peanut }, cache)).toEqual(s)
    expect(cache.food.results.get('x')!.problem?.code).toBe('ingredient_excluded')
  })
})

describe('in small pieces', () => {
  it('a job keeps the settings it was started with', () => {
    const input = { today: TODAY, pantry: [], recipes: [dish('x', [], ['1 cup peanuts'])], constraints: {} }
    const job = startSuggestMeals(input)
    job.step()
    expect(run(input.recipes, { constraints: { excludeIngredients: ['peanut'] } }).ideas).toEqual([])
    while (job.step());
    expect(ids(job.result()!)).toEqual(['x'])
  })

  it('gives the same result, and has a stop for every recipe and every second new line', () => {
    const input = suggestInput(1)
    const lines = new Set(input.recipes.flatMap((x) => x.ingredients)).size
    const job = startSuggestMeals(input)
    let steps = 0
    while (job.step()) {
      steps++
      expect(job.result()).toBeNull()
    }
    expect(job.result()).toEqual(suggestMeals(input))
    expect(job.step()).toBe(false)
    expect(job.result()).toEqual(suggestMeals(input))
    expect(steps).toBeGreaterThan(input.recipes.length + lines / 4)
  })

  it('one piece reads at most two new lines, four known ones, or 16 pantry names', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `1 lb food${i}`)
    const input = { today: TODAY, recipes: [dish('x', [], lines)], pantry: Array.from({ length: 80 }, (_, i) => ({ name: `item ${i}` })), constraints: {} }
    const cache = createSuggestCache()
    const go = (i: SuggestInput) => {
      const job = startSuggestMeals(i, cache)
      const most = [0, 0]
      let steps = 0
      for (let more = true; more; steps++) {
        const before = [cache.lines.size, cache.names.size]
        more = job.step()
        most[0] = Math.max(most[0], cache.lines.size - before[0])
        most[1] = Math.max(most[1], cache.names.size - before[1])
      }
      return { most, steps }
    }
    const cold = go(input)
    expect(cold.most).toEqual([2, 16])
    const warm = go(input)
    expect([cold.steps - warm.steps, warm.steps - go({ ...input, recipes: [dish('x', [], [])] }).steps]).toEqual([10, 10])
  })

  it('an allergen group is prepared in pieces too', () => {
    const steps = (excludeIngredients: string[]) => {
      const job = startSuggestMeals({ today: TODAY, recipes: [], pantry: [], constraints: { excludeIngredients } })
      let n = 0
      while (job.step()) n++
      return n
    }
    expect(steps(['gluten']) - steps(['beef'])).toBeGreaterThan(15)
  })
})

const hermes = findHermes()
if (!hermes) console.warn('[meal-suggest] SKIPPED: the Hermes tests need the `hermes` CLI of react-native, which it ships for macOS only.')
describe.skipIf(!hermes)('Hermes engine (the VM the Expo app runs)', () => {
  it('gives the same output as Node for the example and 60 households', () => {
    const hidden = example({ recipes: [dish('x', [], ['1 cup pe\u200banuts']), dish('y', [], ['1 cup pea\u00adnuts'])], constraints: { excludeIngredients: ['peanut'] } })
    expect(suggestMeals(hidden).empty).toBe('food_settings')
    const inputs = [EXAMPLE, hidden, ...SOME.slice(0, 60).map(suggestInput)]
    const json = JSON.stringify(inputs.map((i) => ({ ...i, history: [...i.history!] })))
    const lines = runBodyInHermes(hermes!, srcPath('meal-planner/index.ts'), `${json}.forEach(function (i) { i.history = new Map(i.history); print(JSON.stringify(__entry.suggestMeals(i))) })`)
    expect(lines).toEqual(inputs.map((i) => JSON.stringify(suggestMeals(i))))
  }, 120_000)
})
