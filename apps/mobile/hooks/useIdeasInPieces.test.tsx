// @vitest-environment jsdom
/** The ideas of Swap, worked out in pieces: a result belongs to its input, and is not shown for another one. */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSuggestCache, type SuggestInput, type SuggestResult } from '@skylite/shared'
import { mount } from '../components/testing/mount'

vi.mock('../lib/logger', () => ({ logError: () => {} }))
const { useIdeasInPieces } = await import('./useIdeasInPieces')

const cache = createSuggestCache()
let shown: SuggestResult | null = null
function Ideas({ input }: { input: SuggestInput | null }) {
  shown = useIdeasInPieces(input, cache)
  return null
}
const input = (excludeIngredients: string[]): SuggestInput => ({
  recipes: [
    { id: 'satay', title: 'Satay', ingredients: ['1 cup peanut butter'] },
    { id: 'soup', title: 'Soup', ingredients: ['4 cups stock'] },
  ],
  pantry: [],
  today: '2026-12-01',
  constraints: { excludeIngredients },
})
const ids = () => shown?.ideas.map((i) => i.recipeId).sort() ?? null

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('useIdeasInPieces', () => {
  it('shows nothing until the result for exactly this input is there', () => {
    const { act, rerender, unmount } = mount(createElement(Ideas, { input: input([]) }))
    expect(ids()).toBeNull()
    act(() => void vi.runAllTimers())
    expect(ids()).toEqual(['satay', 'soup'])

    // Peanuts are left out now: the old result is gone in the same drawing, before the new one is there.
    rerender(createElement(Ideas, { input: input(['peanut']) }))
    expect(ids()).toBeNull()
    act(() => void vi.runAllTimers())
    expect(ids()).toEqual(['soup'])

    rerender(createElement(Ideas, { input: null }))
    expect(ids()).toBeNull()
    unmount()
  })
})
