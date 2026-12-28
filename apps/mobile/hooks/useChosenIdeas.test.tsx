// @vitest-environment jsdom
/**
 * What useChosenIdeas shows while a list is worked out again, and what it gives the engine. The
 * engine is the real one; the queries are stand-ins. The screen is integration/journeys/recipe-ideas-make.
 */
import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSuggestCache } from '@skylite/shared'
import { mount } from '../components/testing/mount'
import type { AskedIdeas } from './useChosenIdeas'

const h = vi.hoisted(() => ({
  settings: {} as object,
  recipes: [] as object[],
  pantry: [] as object[],
  history: { meals: [] as object[], series: [] as object[] },
  ideas: { enabled: true, never: [] as string[], dismissed: {} as Record<string, string> },
  jobs: 0,
  broken: false,
}))
vi.mock('@skylite/shared', async (original) => {
  const shared = await original<typeof import('@skylite/shared')>()
  return {
    ...shared,
    startSuggestMeals: (...args: Parameters<typeof shared.startSuggestMeals>) => {
      h.jobs++
      if (h.broken) throw new Error('no engine')
      return shared.startSuggestMeals(...args)
    },
  }
})
vi.mock('../contexts/HouseholdContext', () => ({ useHousehold: () => ({ household: { id: 'h1', settings: h.settings } }) }))
vi.mock('./queries/useRecipesQuery', () => ({ useRecipesQuery: () => ({ data: h.recipes, isError: false }) }))
vi.mock('./queries/usePantryQuery', () => ({ usePantryQuery: () => ({ data: h.pantry, isError: false }) }))
vi.mock('./queries/useMealHistoryQuery', () => ({ useMealHistoryQuery: () => ({ data: h.history, isError: false }) }))
vi.mock('./useIdeaSettings', () => ({ useIdeaSettingsQuery: () => ({ data: h.ideas, isError: false }) }))
vi.mock('../lib/calendar-trace', () => ({ calTrace: () => undefined }))
// Only the pure reading of what was put aside is used of the store; its database side reaches the Keychain.
vi.mock('../lib/db/kv', () => ({}))
vi.mock('./useHouseholdToday', () => ({ useHouseholdToday: () => '2026-10-14' }))
const { useChosenIdeas } = await import('./useChosenIdeas')

const recipe = (id: string, title: string, items: unknown[]) => ({
  id, title, updated_at: '1', tags: [], ingredients: items.map((item) => (typeof item === 'string' ? { item, quantity: '', unit: '' } : item)),
})

const cache = createSuggestCache()
let asked: AskedIdeas | null = null
let found: ReturnType<typeof useChosenIdeas>
function Probe() {
  found = useChosenIdeas(asked, cache)
  return null
}
const titles = () => found.ideas?.map((i) => i.title) ?? null
/** Run the history timer and every piece: React starts the pieces only after the history's timer. */
const finish = () => {
  do act(() => void vi.runAllTimers())
  while (vi.getTimerCount() > 0)
}

beforeEach(() => {
  vi.useFakeTimers()
  h.settings = {}
  h.recipes = [recipe('a', 'Omelet', ['2 eggs', '1 cup spinach']), recipe('b', 'Fried rice', ['2 eggs', '1 cup rice'])]
  h.pantry = []
  h.history = { meals: [], series: [] }
  h.ideas = { enabled: true, never: [], dismissed: {} }
  h.jobs = 0
  h.broken = false
  asked = { chosen: ['eggs'], minute: 600 }
})
afterEach(() => vi.useRealTimers())

describe('while the list is worked out again', () => {
  it('shows nothing of a list made under other food settings', () => {
    const view = mount(createElement(Probe))
    finish()
    expect(titles()).toEqual(['Fried rice', 'Omelet'])

    h.settings = { meal_plan: { exclude_ingredients: ['spinach'] } }
    view.rerender(createElement(Probe))
    expect([titles(), found.working]).toEqual([null, true])
    finish()
    expect(titles()).toEqual(['Fried rice'])
  })

  it('leaves out at once a recipe that was put aside', () => {
    const view = mount(createElement(Probe))
    finish()

    h.ideas = { ...h.ideas, never: ['a'] }
    view.rerender(createElement(Probe))
    expect([titles(), found.working]).toEqual([['Fried rice'], true])
    finish()
    expect([titles(), found.hasPutAside]).toEqual([['Fried rice'], true])
  })

  it('leaves out a recipe that changed', () => {
    const view = mount(createElement(Probe))
    finish()

    h.recipes = [recipe('a', 'Omelet', ['2 eggs', '200 g shrimp']), h.recipes[1]]
    view.rerender(createElement(Probe))
    expect([titles(), found.working]).toEqual([['Fried rice'], true])
    finish()
    expect(titles()).toEqual(['Fried rice', 'Omelet'])
  })
})

describe('what goes to the engine', () => {
  const listed = () => {
    mount(createElement(Probe))
    finish()
    return found
  }

  it('counts the staples of the meal settings as on hand', () => {
    h.settings = { meal_plan: { staples: ['rice'] } }
    expect(listed().ideas?.find((i) => i.title === 'Fried rice')?.stock).toEqual({ have: 2, total: 2 })
  })

  it('leaves out "Never suggest" and "Not tonight", and says so', () => {
    h.ideas = { enabled: true, never: ['a'], dismissed: { b: '2026-10-14' } }
    expect([listed().ideas, found.empty, found.hasPutAside]).toEqual([[], 'dismissed', true])
  })

  it('lists a recipe that was put aside until yesterday', () => {
    h.ideas = { enabled: true, never: [], dismissed: { b: '2026-10-13' } }
    expect([listed().ideas?.map((i) => i.title), found.hasPutAside]).toEqual([['Fried rice', 'Omelet'], false])
  })

  it('lists recipes although "Suggest meals" is off', () => {
    h.ideas = { enabled: false, never: [], dismissed: {} }
    expect(listed().ideas?.map((i) => i.title)).toEqual(['Fried rice', 'Omelet'])
  })

  it('leaves out a recipe that is planned, and says so', () => {
    h.history = {
      meals: [{ id: 'm', date: '2026-10-15', meal_type: 'dinner', title: 'Omelet', recipe_id: 'a', extra_dishes: [] }],
      series: [],
    }
    expect([listed().ideas?.map((i) => i.title), found.hasPlanned]).toEqual([['Fried rice'], true])
  })

  it('counts an ingredient entry that cannot be read as an unreadable line', () => {
    h.recipes = [recipe('a', 'Omelet', ['2 eggs', { name: 'spinach' }])]
    expect(listed().ideas?.map((i) => [i.unreadable, i.stock, i.sentences.map((s) => s.text).join(' ')])).toEqual([
      [1, { have: 1, total: 1 }, expect.not.stringContaining('everything')],
    ])
  })

  it('names a chosen food that the food settings leave out', () => {
    h.settings = { meal_plan: { exclude_ingredients: ['shellfish'] } }
    asked = { chosen: ['eggs', 'shrimp'], minute: 600 }
    expect(listed().leftOutFoods).toEqual(['shrimp'])
  })

  it('says that it failed when the engine does', () => {
    h.broken = true
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect([listed().empty, found.ideas, found.working]).toEqual(['error', [], false])
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
  })
})

it('stops working when the screen is left', () => {
  const view = mount(createElement(Probe))
  // The first piece waits for its turn.
  expect([vi.getTimerCount(), h.jobs]).toEqual([1, 0])
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

describe('"You said you don\'t have"', () => {
  it('counts against the pantry, and neither replaces nor loosens an allergy', () => {
    h.settings = { meal_plan: { exclude_ingredients: ['shellfish'] } }
    h.recipes = [...h.recipes, recipe('c', 'Shrimp eggs', ['2 eggs', '200 g shrimp']), recipe('d', 'Milk eggs', ['2 eggs', '1 cup milk'])]
    h.pantry = [{ name: 'Milk', expires_on: null, is_staple: false }]
    const toBuy = () => found.ideas?.find((i) => i.title === 'Milk eggs')?.missing
    const view = mount(createElement(Probe))
    finish()
    expect(titles()).not.toContain('Shrimp eggs')
    expect(toBuy()).toEqual([])

    asked = { chosen: ['eggs'], missing: ['shrimp', 'milk'], minute: 600 }
    view.rerender(createElement(Probe))
    finish()
    // The recipe with milk is still listed: somebody may buy it. Without the food setting, so would the shrimp be.
    expect(toBuy()).toEqual(['milk'])
    expect(titles()).not.toContain('Shrimp eggs')
    h.settings = {}
    view.rerender(createElement(Probe))
    finish()
    expect(titles()).toContain('Shrimp eggs')
  })
})
