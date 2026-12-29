/**
 * A stored ingredient entry that cannot be read (#528) never makes a recipe count as safe: text that is found in it goes
 * to the food rules, and a recipe with such an entry is offered with a warning in every place that offers recipes.
 */
import { createCloseMatch, createParseCache, createSuggestCache, suggestMeals } from '@skylite/shared'
import { describe, expect, it } from 'vitest'
import { recipeDietProblem } from '../meal-plan/diet-check'
import { toPlannerRecipe } from '../meal-plan/apply'
import { buildRows, initialOptions, initialState, planWeek, reviewReducer, slotKey, type ReviewData } from '../meal-plan/review'
import { canChoose, choicesOf, chooserInput, otherIdeasInput, swapIdeas } from '../meal-plan/swap'
import { ideaGroups, ideaLines } from './chosen'
import { chosenSteps } from './chosen-steps'
import { checkRecipe, hasFoodRules, storedFoodRules } from './food-check'
import { ingredientsFromForm, ingredientsToForm } from '../recipe-form'
import { foodSettings, ideaSteps, ingredientsKnownIn, suitableIdeas, type IdeaRecipe } from './suggestions'
import { notKnownText } from './words'

const TODAY = '2026-12-06'
const START = '2026-12-07'
const THURSDAY = '2026-12-10'
const NUT_FREE = { meal_preferences: { dietary_restrictions: ['nut-free'] } }
const NO_PEANUT = { meal_plan: { exclude_ingredients: ['peanut'] } }
const RICE = { item: 'rice', quantity: '1', unit: 'cup' }

const recipe = (id: string, ingredients: unknown): IdeaRecipe => ({
  id, title: `Dish ${id}`, ingredients: ingredients as IdeaRecipe['ingredients'], tags: [], image_url: null, updated_at: '2026-01-01T00:00:00.000Z',
})
const finish = <T,>(steps: Generator<undefined, T>): T => {
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/** What each place says of the one recipe: null when it does not offer it, else its warning ('' for none). */
const PLACES: Record<string, (ingredients: unknown, settings: unknown) => string | null> = {
  'the suggestions'(ingredients, settings) {
    const sources = {
      today: TODAY, minute: 0, date: TODAY, recipes: [recipe('a', ingredients)], pantry: [], history: { meals: [], series: [] },
      food: foodSettings(settings), never: [], dismissed: [],
    }
    const [idea] = suitableIdeas({ sources, result: finish(ideaSteps(sources, createSuggestCache())) }, sources)
    return idea ? (notKnownText(idea, hasFoodRules(storedFoodRules(settings))) ?? '') : null
  },
  'What can I make?'(ingredients, settings) {
    const { value } = finish(
      chosenSteps(
        {
          chosen: ['rice'], minute: 600, today: TODAY, recipes: [recipe('a', ingredients)], pantry: [], history: { meals: [], series: [] },
          food: foodSettings(settings), never: [], dismissed: [],
        },
        { ideas: createSuggestCache(), check: createSuggestCache(), closeMatch: createCloseMatch() },
      ),
    )
    const [idea] = value.ideas
    if (!idea) return null
    const said = ideaLines(idea).find((l) => l === 'Not every line could be read.') ?? ''
    if (said !== '') expect(ideaGroups([idea])[0].key).not.toBe('ready')
    return said
  },
  'Plan my week'(ingredients, settings) {
    const data = weekData([recipe('a', ingredients)], settings)
    const state = initialState(initialOptions(START))
    const row = buildRows(reviewReducer(state, { type: 'planned', plan: planWeek(state, data) }), data).find((r) => r.status === 'proposal')
    return row ? (row.reasons.find((r) => r === 'Ingredients not known.') ?? '') : null
  },
  Swap(ingredients, settings) {
    const soup = recipe('soup', [{ item: 'carrots', quantity: '2', unit: '' }])
    const state = initialState(initialOptions(START))
    const week = planWeek(state, weekData([soup], settings))
    const key = slotKey(THURSDAY, 'dinner')
    const planned = reviewReducer(state, { type: 'planned', plan: { ...week, slots: week.slots.filter((s) => s.date === THURSDAY) } })
    const data = weekData([soup, recipe('a', ingredients)], settings)
    const input = otherIdeasInput(planned, key, data, 600)!
    const [idea] = swapIdeas(suggestMeals(input), input, planned, data)
    const offered = idea !== undefined
    expect(choicesOf(suggestMeals(chooserInput(planned, key, data)!)).recipes.map((r) => r.recipeId)).toEqual(offered ? ['a'] : [])
    expect(canChoose(planned, key, 'a', data)).toBe(offered)
    return offered ? (idea.notKnown ?? '') : null
  },
}

/** The data of the Plan my week sheet, as useMealPlanReview makes it from the rows. */
function weekData(rows: IdeaRecipe[], settings: unknown): ReviewData {
  const food = storedFoodRules(settings)
  return {
    recipes: rows.map(toPlannerRecipe), ingredientsKnown: ingredientsKnownIn(rows), food, dietaryRestrictions: food.dietaryRestrictions,
    pantry: [], staples: [], existing: new Map(), history: new Map(), householdSize: 2, parseCache: createParseCache(),
    ideaCache: { list: createSuggestCache(), row: createSuggestCache() }, today: TODAY,
  }
}

const WITH_TEXT: [string, unknown][] = [
  ['no item', { name: 'peanut butter', quantity: '2', unit: 'tbsp' }],
  ['an empty item', { item: '', note: 'peanut butter' }],
  ['a numeric item', { item: 7, quantity: '2 tbsp peanut butter' }],
  ['a nested item', { item: { food: { name: 'peanut butter' } }, quantity: '1', unit: '' }],
  ['a list for an item', { item: ['rice', 'peanut butter'] }],
  ['a list in place of the entry', ['peanut butter']],
  ['an item and a text beside it', { item: 'sauce', quantity: '1', unit: 'cup', note: 'peanut butter' }],
  ['an amount that is not text', { item: 'sauce', quantity: { text: '1 cup peanut butter' }, unit: '' }],
  // "Peanut" and "free range eggs" are two texts. Joined they would read as "peanut free".
  ['texts that are not one sentence', { item: ['peanut', 'free range eggs'] }],
  ['a food for a unit', { item: 'free range eggs', quantity: '1', unit: 'peanut' }],
  ['a food in the quantity', { item: 'free range eggs', quantity: '2 peanut', unit: '' }],
  ['plain text', '2 tbsp peanut butter'],
]
const WITHOUT_TEXT: [string, unknown][] = [
  ['nothing in it', {}],
  ['an empty item', { item: '', quantity: '', unit: '' }],
  ['a blank item', { item: ' \n ', quantity: '', unit: '' }],
  ['an amount without an item', { item: '', quantity: '2', unit: 'cups' }],
  ['a numeric item', { item: 7, quantity: '', unit: '' }],
  ['an empty nested item', { item: { name: null }, quantity: '', unit: '' }],
  ['null', null],
  ['a number', 7],
  ['blank text', ' '],
  // The food is the name of a field, which is not read as text.
  ['an object beside the item', { item: 'sauce', allergens: { peanut: true } }],
  ['a number beside the item', { item: 'sauce', contains: { peanuts: 1 } }],
  ['a yes beside the item', { item: 'sauce', 'peanut butter': true }],
  ['an object for an amount', { item: 'sauce', quantity: { peanut: 2 }, unit: 'cups' }],
  // A copied recipe has [?] for each word that the service could not read. The word can be a food.
  ['a word that could not be read', { item: '2 tbsp [?] butter', quantity: '', unit: '' }],
  ['a food that could not be read', { item: '1 cup chopped [?]', quantity: '', unit: '' }],
  ['nothing but an unread word', { item: '[?]', quantity: '', unit: '' }],
  ['an unread word in the unit', { item: 'butter', quantity: '2', unit: '[?]' }],
  ['an unread word beside the item', { item: 'sauce', quantity: '', unit: '', note: 'with [?]' }],
  ['an unread word in plain text', '2 tbsp [?] butter'],
  ['an unread heading', { item: 'For the [?] sauce:', quantity: '', unit: '' }],
]
const WARNING: Record<string, string> = { 'What can I make?': 'Not every line could be read.' }

describe.each(Object.entries(PLACES))('%s', (place, says) => {
  const warning = WARNING[place] ?? 'Ingredients not known.'

  it.each(WITH_TEXT)('checks the text of an entry with %s', (_what, entry) => {
    expect(says([RICE, entry], NUT_FREE)).toBeNull()
    expect(says([RICE, entry], NO_PEANUT)).toBeNull()
    expect(says([RICE, entry], { meal_preferences: { dietary_restrictions: ['vegetarian'] } })).not.toBeNull()
  })

  it.each(WITHOUT_TEXT)('warns of an entry with %s', (_what, entry) => {
    expect(says([RICE, entry], NUT_FREE)).toBe(warning)
    expect(says([RICE, entry], NO_PEANUT)).toBe(warning)
  })

  it('warns also when the text that was found is allowed: nobody knows what else the entry says', () => {
    expect(says([RICE, { name: 'carrots' }], NUT_FREE)).toBe(warning)
  })

  it('says nothing of a recipe that can be read', () => {
    for (const settings of [{}, NUT_FREE, NO_PEANUT]) expect(says([RICE, { item: 'carrots', quantity: '2', unit: '' }, '1 onion'], settings)).toBe('')
  })

  it('offers every recipe to a family without food rules', () => {
    for (const [, entry] of [...WITH_TEXT, ...WITHOUT_TEXT]) expect(says([RICE, entry], {})).not.toBeNull()
  })

  if (place !== 'What can I make?') {
    it('has no warning for a family without food rules', () => {
      for (const [, entry] of [...WITH_TEXT, ...WITHOUT_TEXT]) expect(says([RICE, entry], {})).toBe('')
    })

    it.each([['an object', { 0: { item: 'peanut butter' } }], ['a text', 'rice\npeanut butter']])('reads %s in place of the list', (_what, ingredients) => {
      expect(says(ingredients, NUT_FREE)).toBeNull()
      expect(says(ingredients, { meal_plan: { exclude_ingredients: ['beef'] } })).toBe(warning)
      expect(says(ingredients, {})).toBe('')
    })
  }
})

describe('an entry whose line is changed in the form', () => {
  /** The recipe is opened in the form, the line is changed, and it is saved. */
  const edited = (entry: unknown, from: string, to: string) => {
    const { text, kept } = ingredientsToForm([RICE, entry])
    expect(text).toContain(from)
    return ingredientsFromForm(text.replace(from, to), kept)
  }
  const EDITS: [string, unknown, string, string][] = [
    ['a text beside the item', { item: 'flour', quantity: '2', unit: 'cups', note: 'may contain nuts' }, '2 cups', '3 cups'],
  ]

  it.each(EDITS)('is still held against the food rules: %s', (_what, entry, from, to) => {
    for (const ingredients of [[RICE, entry], edited(entry, from, to)]) {
      for (const [place, says] of Object.entries(PLACES)) expect(says(ingredients, NUT_FREE), place).toBeNull()
      expect(recipeDietProblem(recipe('a', ingredients), NUT_FREE)).toContain('Possibly contains')
      expect(checkRecipe(toPlannerRecipe(recipe('a', ingredients)), 'dinner', TODAY, storedFoodRules(NUT_FREE)).refused).toBe('unsuitable')
    }
  })
})

describe('a line with a word that could not be read', () => {
  const stored = [RICE, { item: '2 tbsp [?] butter', quantity: '', unit: '' }]
  const saved = (change: (text: string) => string) => {
    const { text, kept } = ingredientsToForm(stored)
    return ingredientsFromForm(change(text), kept)
  }
  const warnings = (ingredients: unknown) => [...Object.values(PLACES).map((says) => says(ingredients, NUT_FREE)), recipeDietProblem(recipe('a', ingredients), NUT_FREE)]

  it('is stored as it is, and shown in the form without other words', () => {
    expect(ingredientsToForm(stored)).toEqual({ text: '1 cup rice\n2 tbsp [?] butter', kept: [] })
    expect(saved((t) => t)[1]).toEqual(stored[1])
    expect(warnings(saved((t) => t))).not.toContain('')
  })

  it('has no warning any more once a person has written the word', () => {
    expect(warnings(saved((t) => t.replace('[?]', 'unsalted')))).toEqual(['', '', '', '', null])
  })

  it('is refused when the word that a person writes breaks a rule', () => {
    const [peanut, byHand] = [warnings(saved((t) => t.replace('[?]', 'peanut'))).slice(0, -1), warnings(saved((t) => t.replace('[?]', 'peanut'))).at(-1)]
    expect(peanut).toEqual([null, null, null, null])
    expect(byHand).toContain('peanut')
  })
})

describe('an entry whose line stays as it is in the form', () => {
  it.each(WITH_TEXT)('is still held against the food rules: %s', (_what, entry) => {
    const { text, kept } = ingredientsToForm([RICE, entry])
    for (const [place, says] of Object.entries(PLACES)) expect(says(ingredientsFromForm(text, kept), NUT_FREE), place).toBeNull()
  })
})

describe('the last check before a dish is written', () => {
  it.each(WITH_TEXT)('refuses an entry with %s', (_what, entry) => {
    expect(checkRecipe(toPlannerRecipe(recipe('a', [RICE, entry])), 'dinner', TODAY, storedFoodRules(NUT_FREE)).refused).toBe('unsuitable')
  })
})

describe('a recipe picked by hand', () => {
  const problem = (ingredients: unknown, settings: unknown) => recipeDietProblem(recipe('a', ingredients), settings)

  it('is asked about when its text breaks a rule, and when an entry cannot be read', () => {
    for (const [, entry] of WITH_TEXT) expect(problem([RICE, entry], NUT_FREE)).toContain('peanut')
    for (const [, entry] of WITHOUT_TEXT) expect(problem([RICE, entry], NUT_FREE)).toBe('Not every line could be read')
  })

  it('is not asked about when it can be read, or without food rules', () => {
    expect(problem([RICE], NUT_FREE)).toBeNull()
    for (const [, entry] of [...WITH_TEXT, ...WITHOUT_TEXT]) expect(problem([RICE, entry], {})).toBeNull()
  })
})
