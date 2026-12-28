/** `keepPrevious` keeps the chores on screen while they are read again, but never those of another household. */
import { describe, expect, it, vi } from 'vitest'

type Kept = (previous: string, query: { queryKey: unknown[] }) => string | undefined
const state = vi.hoisted(() => ({ household: 'h1' }))
vi.mock('../../contexts/HouseholdContext', () => ({
  useHousehold: () => ({ household: { id: state.household }, timezone: 'UTC' }),
}))
vi.mock('../../lib/db/client', () => ({ getRepos: async () => ({}) }))
// The hook only hands its options to react-query: they are what is under test.
vi.mock('@tanstack/react-query', () => ({ useQuery: (options: unknown) => options }))
const { useTasksQuery } = await import('./useTasksQuery')

const kept = () => (useTasksQuery({ keepPrevious: true }) as unknown as { placeholderData: Kept }).placeholderData

describe('useTasksQuery with keepPrevious', () => {
  const before = { queryKey: ['tasks', 'h1', 'Europe/Berlin'] }

  it('keeps the chores while another time zone is read', () => {
    state.household = 'h1'
    expect(kept()('chores', before)).toBe('chores')
  })

  it('does not keep those of another household', () => {
    state.household = 'h2'
    expect(kept()('chores', before)).toBeUndefined()
  })
})
