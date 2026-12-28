// @vitest-environment jsdom
/**
 * When the calculation behind "Suggested for tonight" stops: the work runs in pieces (lib/recipe-ideas/pieces.ts), and
 * none may run for a screen that is not in front or is gone. What it finds is in lib/recipe-ideas/suggestions.test.ts,
 * the whole way in integration/journeys/suggested-for-tonight.test.tsx.
 */
import { createElement, useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '../components/testing/mount'

const state = vi.hoisted(() => ({ runs: [] as { stopped: boolean }[], blur: [] as (() => void)[], recipes: [] as object[] }))

vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) } }))
vi.mock('expo-router', () => ({
  // In front from the start; `blur` runs what expo-router runs when another screen comes.
  useFocusEffect: (effect: () => () => void) =>
    useEffect(() => {
      const clean = effect()
      state.blur.push(clean)
      return clean
    }, [effect]),
}))
vi.mock('expo-secure-store', () => ({}))
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }))
vi.mock('../contexts/HouseholdContext', () => {
  const value = { household: { id: 'h', settings: {} }, timezone: 'UTC' }
  return { useHousehold: () => value }
})
vi.mock('../lib/db/client', () => ({ getRepos: async () => ({}) }))
vi.mock('../lib/recipe-ideas/plan-idea', () => ({}))
vi.mock('../lib/recipe-ideas/pieces', () => ({
  runInPieces: () => {
    const run = { stopped: false }
    state.runs.push(run)
    return () => void (run.stopped = true)
  },
}))
vi.mock('./useIdeaSettings', () => {
  const settings = { enabled: true, never: [], dismissed: {} }
  return { useIdeaSettings: () => settings }
})
const read = (data: unknown) => ({ data, isFetching: false, error: null })
const nothing = vi.hoisted(() => ({ rows: [] as object[], history: { meals: [], series: [] } }))
vi.mock('./queries/useMealHistoryQuery', () => ({ useMealHistoryQuery: () => read(nothing.history) }))
vi.mock('./queries/useMealSeriesQuery', () => ({ useMealSeriesQuery: () => read(nothing.rows) }))
vi.mock('./queries/useMealsQuery', () => ({ useMealsQuery: () => read(nothing.rows) }))
vi.mock('./queries/usePantryQuery', () => ({ usePantryQuery: () => read(nothing.rows) }))
vi.mock('./queries/useRecipesQuery', () => ({ useRecipesQuery: () => read(state.recipes) }))

const { useSuggestions } = await import('./useSuggestions')
const Screen = ({ active = true }: { active?: boolean }) => {
  useSuggestions(active)
  return null
}
const stopped = () => state.runs.map((r) => r.stopped)

beforeEach(() => {
  Object.assign(state, { runs: [], blur: [], recipes: [{ id: 'r', title: 'Soup', ingredients: [], tags: [] }] })
})

describe('a calculation that is running', () => {
  it('stops when another screen comes in front', () => {
    const { act } = mount(createElement(Screen))
    expect(stopped()).toEqual([false])
    act(() => state.blur.at(-1)!())
    expect(stopped()).toEqual([true])
  })

  it('stops when another week is shown', () => {
    const { rerender } = mount(createElement(Screen))
    rerender(createElement(Screen, { active: false }))
    expect(stopped()).toEqual([true])
  })

  it('stops when the screen is taken away', () => {
    const { unmount } = mount(createElement(Screen))
    unmount()
    expect(stopped()).toEqual([true])
  })

  it('goes on through a drawing that changes nothing, and starts again for other recipes', () => {
    const { rerender } = mount(createElement(Screen))
    rerender(createElement(Screen))
    expect(stopped()).toEqual([false])
    state.recipes = [...state.recipes]
    rerender(createElement(Screen))
    expect(stopped()).toEqual([true, false])
  })
})
