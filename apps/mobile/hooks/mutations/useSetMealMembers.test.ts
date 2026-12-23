/**
 * useSetMealMembers (meal planner depth P5, issue #309): the meal sheet's
 * "For" chips save through meals.setMembers, and a meal that is gone (removed
 * here or on another device) is refused with a message the sheet shows.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  setMembers: [] as [string, readonly string[]][],
  result: null as unknown,
  invalidated: [] as unknown[],
}))

vi.mock('@tanstack/react-query', () => ({
  // The options object stands in for the mutation, so its functions can be called directly.
  useMutation: (options: unknown) => options,
  useQueryClient: () => ({ invalidateQueries: async (filter: unknown) => void state.invalidated.push(filter) }),
}))
vi.mock('../../lib/db/client', () => ({
  getDb: async () => null,
  getRepos: async () => ({
    meals: {
      setMembers: async (id: string, ids: readonly string[]) => {
        state.setMembers.push([id, ids])
        return state.result
      },
    },
  }),
}))
vi.mock('../../contexts/HouseholdContext', () => ({ useHousehold: () => ({ household: { id: 'h1' } }) }))
vi.mock('../../lib/recipe-image-files', () => ({ trashRecipeImageValueIfUnused: async () => undefined }))

const { useSetMealMembers } = await import('./useMealMutations')

type Options = {
  mutationFn: (input: { mealId: string; memberIds: readonly string[] }) => Promise<unknown>
  onSettled: () => Promise<void>
}
const hook = () => useSetMealMembers() as unknown as Options

beforeEach(() => {
  state.setMembers = []
  state.result = null
  state.invalidated = []
})

describe('useSetMealMembers', () => {
  it('saves the members through meals.setMembers and resolves the meal', async () => {
    state.result = { id: 'm1', member_ids: ['bo'] }
    await expect(hook().mutationFn({ mealId: 'm1', memberIds: ['bo'] })).resolves.toEqual({ id: 'm1', member_ids: ['bo'] })
    expect(state.setMembers).toEqual([['m1', ['bo']]])
  })

  it('throws a message fit to show when the meal is gone', async () => {
    await expect(hook().mutationFn({ mealId: 'gone', memberIds: [] })).rejects.toThrow('This meal is no longer planned.')
  })

  it("refreshes the household's meals once settled", async () => {
    await hook().onSettled()
    expect(state.invalidated).toEqual([{ queryKey: ['meals', 'h1'] }])
  })
})
