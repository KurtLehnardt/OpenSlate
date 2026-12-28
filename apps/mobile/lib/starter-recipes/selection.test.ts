import { describe, expect, it } from 'vitest'
import { STARTER_RECIPES } from './data'
import {
  UNCHECKED,
  UNREADABLE_SETTINGS,
  addLabel,
  isSelected,
  readFood,
  selectedRecipes,
  starterItems,
  titleKey,
  toggle,
  type Choices,
} from './selection'

const leaveOut = (...exclude_ingredients: string[]) => ({ meal_plan: { exclude_ingredients } })
const items = (settings: unknown = {}, titles: string[] = []) => starterItems(STARTER_RECIPES, titles, readFood(settings))
const selected = (settings: unknown = {}, titles: string[] = [], choices: Choices = {}) =>
  selectedRecipes(items(settings, titles), choices).map((r) => r.title)
const item = (title: string, settings: unknown = {}, titles: string[] = []) => items(settings, titles).find((i) => i.recipe.title === title)!
const all = STARTER_RECIPES.map((r) => r.title)

describe('selection', () => {
  it('selects everything at first', () => {
    expect(selected()).toEqual(all)
    expect(items().every((i) => i.warning === null && !i.added)).toBe(true)
  })

  it('marks a title that is there already, ignoring case and space around it, and never selects it', () => {
    expect(titleKey('  Turkey CHILI ')).toBe('turkey chili')
    const have = ['  TURKEY chili ', 'pancakes']
    expect(item('Turkey chili', {}, have).added).toBe(true)
    // The family's own "pancakes" is another recipe than "Fluffy pancakes".
    expect(selected({}, have)).toEqual(all.filter((t) => t !== 'Turkey chili'))
    const taken = item('Turkey chili', {}, have)
    expect(toggle(taken, {})).toEqual({})
    expect(isSelected(taken, { 'Turkey chili': { checked: true, seen: taken.seen } })).toBe(false)
    expect(selected({}, all)).toEqual([])
  })

  it('unticks and ticks again', () => {
    const chili = item('Turkey chili')
    const off = toggle(chili, {})
    expect(selected({}, [], off)).toEqual(all.filter((t) => t !== 'Turkey chili'))
    expect(selected({}, [], toggle(chili, off))).toEqual(all)
  })

  it('counts', () => {
    expect([0, 1, 16].map(addLabel)).toEqual(['Add recipes', 'Add 1 recipe', 'Add 16 recipes'])
  })
})

describe('food settings', () => {
  it.each([
    ['nuts', leaveOut('nut'), ['Overnight oats']],
    [
      'milk',
      leaveOut('milk'),
      ['Fluffy pancakes', 'German pancakes', 'Dinner rolls', 'Overnight oats', 'Veggie egg cups', 'Beef pasta bake', 'Chicken burrito bowls', 'Greek chicken bowls', 'Baked salmon with green beans', 'Spinach soufflé'],
    ],
    [
      'meat and fish',
      { meal_preferences: { dietary_restrictions: ['vegetarian'] } },
      ['Roast beef with vegetables', 'Beef and broccoli with rice', 'Beef pasta bake', 'Sheet-pan chicken with vegetables', 'Chicken burrito bowls', 'Turkey chili', 'Greek chicken bowls', 'Baked salmon with green beans'],
    ],
  ])('a household that leaves out %s: those are marked with the reason and not selected', (_name, settings, refused) => {
    const marked = items(settings).filter((i) => i.warning !== null)
    expect(marked.map((i) => i.recipe.title)).toEqual(refused)
    for (const i of marked) expect(i.warning).toMatch(/^Against your food settings: (Possibly contains|Not vegetarian)/)
    expect(selected(settings)).toEqual(all.filter((t) => !refused.includes(t)))
  })

  it('a marked recipe can be ticked by hand', () => {
    const oats = item('Overnight oats', leaveOut('nut'))
    expect(selected(leaveOut('nut'), [], toggle(oats, {}))).toEqual(all)
  })

  it('a setting that arrives later unticks a recipe that was ticked before it', () => {
    const before = item('Overnight oats')
    const ticked = toggle(before, toggle(before, {}))
    expect(isSelected(before, ticked)).toBe(true)
    expect(isSelected(item('Overnight oats', leaveOut('nut')), ticked)).toBe(false)
  })

  it('selects nothing when the settings cannot be read, and says why', () => {
    for (const settings of [undefined, null, 'x', [], { meal_plan: 'none' }, { meal_plan: { exclude_ingredients: 'nuts' } }, { meal_plan: { diet: [1] } }, { meal_preferences: [] }]) {
      expect(readFood(settings).problem, JSON.stringify(settings)).toBe(UNREADABLE_SETTINGS)
      // Not through selected(): its default would stand in for undefined.
      expect(selectedRecipes(starterItems(STARTER_RECIPES, [], readFood(settings)), {}), JSON.stringify(settings)).toEqual([])
    }
    // A person can still tick one by hand.
    const unread = starterItems(STARTER_RECIPES, [], readFood(null))
    expect(selectedRecipes(unread, toggle(unread[0], {}))).toEqual([STARTER_RECIPES[0]])
  })

  it('selects nothing when a diet is not understood, and names it', () => {
    const settings = { meal_preferences: { dietary_restrictions: ['low-fodmap'] } }
    expect(readFood(settings).problem).toBe('Unknown dietary restriction "low-fodmap" ignored.')
    expect(selected(settings)).toEqual([])
  })

  it('does not select a recipe that could not be checked', () => {
    const rules = {
      get excludeIngredients(): never {
        throw new Error('unreadable')
      },
    }
    const [first] = starterItems(STARTER_RECIPES, [], { rules, problem: null })
    expect(first).toMatchObject({ warning: UNCHECKED, preselected: false })
  })
})
