import { describe, expect, it } from 'vitest'
import { ingredientStorageKey, suggestMeals, type Suggestion } from '@skylite/shared'
import {
  addChosen,
  dropGone,
  foodCheck,
  foundText,
  leftOutFoods,
  leftOutText,
  startsBelow,
  typedProblem,
  ideaGroups,
  ideaLines,
  ideaRules,
  isChosen,
  keepChosen,
  keptChosen,
  knownNameSteps,
  MAX_NAME_SUGGESTIONS,
  pantryInUse,
  pantryOffer,
  removeChosen,
  stillValid,
  suggestNames,
  typedNames,
  type KnownNames,
} from './chosen'

const TODAY = '2026-10-30'
const item = (name: string, expires_on: string | null = null, is_staple = false) => ({ name, expires_on, is_staple })

describe('what the pantry offers', () => {
  const pantry = [
    item('Rice'),
    item('Eggs', '2026-11-03'), // in 4 days
    item('Milk', '2026-11-02'), // in 3 days, over the end of the month
    item('Spinach', '2026-10-30'), // today
    item('Old yogurt', '2026-10-29'), // expired
    item('Butter', null, true), // marked as a staple
    item('Olive oil', '2026-10-31'), // a staple of the settings
    item('Apples'),
  ]

  it('chooses what expires within 3 days and offers the rest, soonest first, without staples and expired items', () => {
    expect(pantryOffer(pantry, ['olive oil'], TODAY)).toEqual({ soon: ['Spinach', 'Milk'], all: ['Spinach', 'Milk', 'Eggs', 'Apples', 'Rice'] })
  })

  it('counts as in use from 5 items that are neither staples nor expired, as the engine does', () => {
    for (const items of [pantry, pantry.slice(0, 6), pantry.slice(0, 5)]) {
      const engine = suggestMeals({
        recipes: [],
        pantry: items.map((p) => ({ name: p.name, expiresOn: p.expires_on })),
        staples: ['olive oil', ...items.filter((p) => p.is_staple).map((p) => p.name)],
        today: TODAY,
        constraints: {},
      })
      expect(pantryInUse(items, ['olive oil', 'Butter'], TODAY), items.map((p) => p.name).join()).toBe(engine.pantryInUse)
    }
    expect(pantryInUse(pantry, ['olive oil'], TODAY)).toBe(true)
    expect(pantryInUse(pantry.slice(0, 5), [], TODAY)).toBe(false)
  })
})

describe('a pantry of staples only', () => {
  it('is not in use, so that the screen opens with typing', () => {
    expect(pantryInUse(['salt', 'oil', 'flour', 'sugar', 'rice'].map((n) => item(n, null, true)), [], TODAY)).toBe(false)
  })
})

describe('a chip from the pantry', () => {
  const list = ['milk', 'eggs', 'rice', 'leeks']
  const fromPantry = new Set(['milk', 'eggs', 'rice'].map((n) => ingredientStorageKey(n)))

  it('goes when its item expires or is no longer there, and a typed one stays', () => {
    expect(dropGone(list, fromPantry, [item('milk', '2026-10-29'), item('Egg', TODAY)], TODAY)).toEqual(['eggs', 'leeks'])
  })

  it('leaves the list as it is while everything is there', () => {
    expect(dropGone(list, fromPantry, [item('milk'), item('eggs'), item('rice')], TODAY)).toBe(list)
  })
})

describe('what cannot be taken as typed', () => {
  const known: KnownNames = new Map(['eggs', 'spinach', 'macaroni and cheese', 'macaroni', 'cheese'].map((n) => [ingredientStorageKey(n), { name: n, uses: 1 }]))

  it('is two ingredients joined by "and" when both are known and the whole is not', () => {
    expect(typedNames('eggs and spinach', known)).toEqual(['eggs', 'spinach'])
    expect(typedNames('2 eggs & spinach', known)).toEqual(['eggs', 'spinach'])
    expect(typedNames('macaroni and cheese', known)).toEqual(['macaroni and cheese'])
    expect(typedNames('salt and vinegar', known)).toEqual(['salt and vinegar'])
    expect(typedNames('eggs and spinach')).toEqual(['eggs and spinach'])
  })

  it('is said for a picture alone and for a name over 200 characters', () => {
    expect(typedProblem('\u{1F95A}')).toBe('No food name in that. Type one, for example "eggs".')
    expect(typedProblem('x'.repeat(201))).toBe('That name is too long. Keep it to 200 characters or fewer.')
    for (const fine of ['', '  ', 'eggs,', 'eggs, \u{1F95A}', 'x'.repeat(200)]) expect(typedProblem(fine), fine).toBeNull()
  })
})

describe('a chosen food that the food settings leave out', () => {
  const left = (chosen: string[], constraints: Parameters<typeof foodCheck>[1]) => leftOutFoods(chosen, suggestMeals(foodCheck(chosen, constraints, TODAY)))

  it('is found among the foods to leave out and the diets, and nowhere else', () => {
    expect(left(['eggs', 'shrimp'], { excludeIngredients: ['shellfish'] })).toEqual(['shrimp'])
    expect(left(['chicken thighs', 'rice', 'shrimp'], { dietaryRestrictions: ['vegetarian'] })).toEqual(['chicken thighs', 'shrimp'])
    // A rule about tags says nothing about a food.
    expect(left(['eggs'], { includeTags: ['quick'], excludeTags: ['fried'] })).toEqual([])
    // A diet that asks every recipe for its tag still names only the food that breaks it.
    expect(left(['eggs', 'bacon'], { dietaryRestrictions: ['halal'] })).toEqual(['bacon'])
  })

  it('is said in one sentence', () => {
    expect(leftOutText(['shrimp'])).toBe('Shrimp is left out by your food settings.')
    expect(leftOutText(['shrimp', 'crab', 'eggs'])).toBe('Shrimp, crab and eggs are left out by your food settings.')
  })
})

describe('a list below the screen', () => {
  it('is scrolled to when fewer than two rows of it would show', () => {
    const view = { offset: 100, height: 500 }
    expect([startsBelow(504, view, 48), startsBelow(505, view, 48), startsBelow(900, { offset: 0, height: 0 }, 48)]).toEqual([false, true, false])
  })

  it('is said with its length', () => {
    expect([foundText(0), foundText(1), foundText(3)]).toEqual(['No recipes to list.', '1 recipe listed below.', '3 recipes listed below.'])
  })
})

describe('the chips', () => {
  it('hold each ingredient once, however it is written', () => {
    const list = addChosen(['Eggs'], ['egg', 'Spinach ', 'spinach', '  ', 'Green onions', 'scallions'])
    expect(list).toEqual(['Eggs', 'Spinach', 'Green onions'])
    expect(isChosen(list, 'EGG')).toBe(true)
    expect(removeChosen(list, 'egg')).toEqual(['Spinach', 'Green onions'])
  })

  it('stay the same list when nothing new is added, so a shown result is not thrown away', () => {
    const list = ['eggs']
    expect(addChosen(list, ['egg'])).toBe(list)
  })

  it('take typed text without the amounts, comma by comma', () => {
    expect(typedNames(' eggs, 2 cups of spinach;  cheddar   cheese,, ')).toEqual(['eggs', 'spinach', 'cheddar cheese'])
    expect(typedNames('diced tomatoes')).toEqual(['diced tomatoes'])
    expect(typedNames(' , !')).toEqual([])
  })
})

describe('the names that typing suggests', () => {
  const known: KnownNames = new Map()
  const steps = knownNameSteps(['Cheddar cheese', 'Chicken thighs'], ['2 eggs', '1 cup cheese', 'For the sauce:', '200 g cheese', '1 chili', 'cream cheese'], known)
  let count = 0
  while (!steps.next().done) count++

  it('are read one line at a time, without headings', () => {
    expect(count).toBe(6)
    expect([...known.values()].map((k) => k.name)).not.toContain('for the sauce')
  })

  it('start a word with what was typed, the ones that start with it and are used most first', () => {
    expect(suggestNames(known, 'che', [])).toEqual(['cheese', 'Cheddar cheese', 'cream cheese'])
    expect(suggestNames(known, 'eggs, chi', [])).toEqual(['Chicken thighs', 'chili'])
    expect(suggestNames(known, 'che', ['cheese'])).toEqual(['Cheddar cheese', 'cream cheese'])
    expect(suggestNames(known, '  ', [])).toEqual([])
    expect(suggestNames(known, 'hees', [])).toEqual([])
  })

  it('are a few at most', () => {
    const many: KnownNames = new Map(Array.from({ length: 20 }, (_, i) => [`pea ${i}`, { name: `pea ${i}`, uses: 1 }]))
    expect(suggestNames(many, 'pea', [])).toHaveLength(MAX_NAME_SUGGESTIONS)
  })
})

describe('the ideas', () => {
  const idea = (recipeId: string, missing: string[], more: Partial<Suggestion> = {}) =>
    ({ recipeId, missing, unreadable: 0, sentences: [], toBuy: null, closeMatches: [], ...more }) as unknown as Suggestion

  it('are grouped by what there is to buy, and an unreadable line is never ready', () => {
    const groups = ideaGroups([
      idea('a', ['1', '2', '3', '4']),
      idea('b', []),
      idea('c', ['1']),
      idea('d', ['1', '2', '3']),
      idea('e', [], { unreadable: 1 }),
      idea('f', []),
    ])
    expect(groups.map((g) => [g.title, g.ideas.map((i) => i.recipeId)])).toEqual([
      ['Ready to cook', ['b', 'f']],
      ['1 to 3 things to buy', ['c', 'd', 'e']],
      ['More to buy', ['a']],
    ])
    expect(ideaGroups([idea('b', [])]).map((g) => g.title)).toEqual(['Ready to cook'])
  })

  it('are not ready while a line is not on hand, also with nothing to buy for it', () => {
    // "salt to taste" is not on hand, and nobody can buy "to taste".
    const short = idea('a', [], { stock: { have: 1, total: 2 } })
    expect(ideaGroups([short, idea('b', [], { stock: { have: 2, total: 2 } })]).map((g) => [g.title, g.ideas.map((i) => i.recipeId)])).toEqual([
      ['Ready to cook', ['b']],
      ['1 to 3 things to buy', ['a']],
    ])
    expect(ideaLines(short)).toEqual(['Check the ingredients: not every line could be read.'])
  })

  it('say what a close match needs, only while it is still to buy', () => {
    const shown = idea('a', ['Chicken thighs'], {
      sentences: [{ code: 'made', text: 'Made 6 days ago.' }],
      toBuy: 'To buy: chicken thighs.',
      closeMatches: [
        { chosen: 'Chicken', ingredient: 'Chicken thighs' },
        { chosen: 'cheese', ingredient: 'cheddar cheese' }, // in the pantry: not to buy
      ],
    })
    expect(ideaLines(shown)).toEqual(['Made 6 days ago.', 'To buy: chicken thighs.', 'Needs chicken thighs. You said chicken.'])
    expect(ideaLines(idea('b', [], { unreadable: 1 }))).toEqual(['Check the ingredients: not every line could be read.'])
  })

  it('that are on screen stay only as long as they are true, until the new list is there', () => {
    const [a, b] = [{ id: 'a' }, { id: 'b' }]
    const asked = { chosen: ['eggs'] }
    const made = { asked, rulesKey: 'shellfish', recipes: [a, b] }
    const list = [idea('a', []), idea('b', [])]
    const kept = (now: Partial<typeof made>) => stillValid(list, made, { ...made, ...now })?.map((i) => i.recipeId) ?? null

    expect(kept({ recipes: [a, b, { id: 'c' }] })).toEqual(['a', 'b'])
    expect(kept({ rulesKey: 'shellfish, eggs' })).toBeNull()
    expect(kept({ asked: { chosen: ['eggs'] } })).toBeNull()
    expect(kept({ recipes: [a, { id: 'b' }] })).toEqual(['a']) // edited
    expect(kept({ recipes: [b] })).toEqual(['b']) // deleted
  })

  it("take the household's food settings", () => {
    expect(
      ideaRules({
        meal_plan: { diet: ['Vegetarian'], exclude_tags: ['fried'], exclude_ingredients: ['Peanut'], no_repeat_days: 10, staples: ['salt'] },
        meal_preferences: { dietary_restrictions: ['dairy-free'], cuisines: ['italian'] },
      }),
    ).toEqual({
      constraints: { includeTags: ['vegetarian'], excludeTags: ['fried'], excludeIngredients: ['peanut'], dietaryRestrictions: ['dairy-free'], noRepeatDays: 10 },
      cuisines: ['italian'],
      staples: ['salt'],
    })
  })

  it('pass on a diet that is not known, so that the engine says that nothing is enforced for it', () => {
    for (const stored of [['dairy-free', 'no-sugar'], 'no-sugar']) {
      const { constraints } = ideaRules({ meal_preferences: { dietary_restrictions: stored } })
      const result = suggestMeals({ recipes: [], pantry: [], today: TODAY, constraints })
      expect(result.warnings.map((w) => w.message).join(' ')).toContain('no-sugar')
    }
  })

  it('are remembered in memory for the recipe screen', () => {
    const list = ['eggs']
    keepChosen(list)
    list.push('rice')
    expect(keptChosen()).toEqual(['eggs'])
  })
})
