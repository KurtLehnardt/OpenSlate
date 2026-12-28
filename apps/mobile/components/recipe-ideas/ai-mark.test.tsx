// @vitest-environment jsdom
/** The mark on both kinds of recipe rows, for the eye and for VoiceOver, and on no other recipe. */
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import type { Recipe } from '@skylite/shared'
import { mount } from '../testing/mount'

vi.mock('react-native', async () => (await import('../testing/rn-dom-mock')).reactNativeMock)
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
vi.mock('expo-router', () => ({ useRouter: () => ({ push: () => undefined }) }))
vi.mock('../recipes/RecipeImage', () => ({ RecipeImage: () => null }))
vi.mock('../recipes/FavoriteButton', () => ({ FavoriteButton: () => null }))
vi.mock('../../theme', () => ({
  MIN_TAP_TARGET: 44,
  spacing: { xs: 4, md: 12, lg: 16 },
  useAppTheme: () => ({ accent: 'a', colors: new Proxy({}, { get: (_t, k) => String(k) }) }),
}))

const { RecipeCard } = await import('../meals/RecipeCard')
const { RecipeManagerRow } = await import('../meals/RecipeManagerRow')

const recipe = (source: string) => ({ id: 'r1', title: 'Green soup', description: null, tags: [], image_url: null, source }) as unknown as Recipe
const nothing = () => undefined
const rows = {
  card: (source: string) => createElement(RecipeCard, { recipe: recipe(source) }),
  picker: (source: string) => createElement(RecipeCard, { recipe: recipe(source), onSelect: nothing }),
  manager: (source: string) => createElement(RecipeManagerRow, { recipe: recipe(source), onOpen: nothing, onToggleFavorite: nothing, onEdit: nothing, onDelete: nothing }),
}
const labels = { card: 'Recipe: Green soup', picker: 'Select recipe: Green soup', manager: 'Open recipe: Green soup' }

describe.each(['card', 'picker', 'manager'] as const)('the %s row', (kind) => {
  it('shows and says that an AI wrote the recipe', () => {
    const view = mount(rows[kind]('ai_generated'))
    expect(view.host.textContent).toContain('Written by AI')
    expect(view.host.querySelector(`[aria-label="${labels[kind]}. Written by AI"]`)).not.toBeNull()
    view.unmount()
  })

  it.each(['manual', 'imported'])('says nothing for a recipe that is %s', (source) => {
    const view = mount(rows[kind](source))
    expect(view.host.textContent).not.toContain('AI')
    expect(view.host.querySelector(`[aria-label="${labels[kind]}"]`)).not.toBeNull()
    view.unmount()
  })
})
