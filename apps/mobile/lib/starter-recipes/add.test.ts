import { describe, expect, it, vi } from 'vitest'
import { addStarterRecipes, starterInput } from './add'
import { STARTER_RECIPES } from './data'

const three = STARTER_RECIPES.slice(0, 3)
const none = async () => []

describe('starterInput', () => {
  it('stores the lines the way the recipe form does, with the chip spelling of the tags', () => {
    const [pancakes] = STARTER_RECIPES
    const input = starterInput(pancakes, ['breakfast', 'Vegetarian'])
    expect(input).toMatchObject({ title: 'Fluffy pancakes', source: 'manual', source_url: null, tags: ['breakfast', 'Vegetarian', 'Kid-friendly'] })
    expect(input.ingredients[0]).toEqual({ item: '2 cups all-purpose wheat flour', quantity: '', unit: '' })
    expect(input.instructions).toEqual([...pancakes.instructions])
    expect(input).not.toHaveProperty('image_url')
  })
})

describe('addStarterRecipes', () => {
  it('adds only the ones whose title is not there', async () => {
    const save = vi.fn(async () => {})
    const result = await addStarterRecipes(three, async () => [`  ${three[1].title.toUpperCase()} `], save)
    expect(result).toEqual({ added: 2, total: 2, error: null })
    expect(save.mock.calls.map((c) => (c as unknown as [{ title: string }])[0].title)).toEqual([three[0].title, three[2].title])
  })

  it('says how far it came when a save fails, and adds only the rest the next time', async () => {
    const titles: string[] = []
    const failing = new Error('disk full')
    let fail = true
    const save = async (recipe: { title: string }) => {
      if (fail && titles.length === 1) throw failing
      titles.push(recipe.title)
    }
    expect(await addStarterRecipes(three, async () => titles, save)).toEqual({ added: 1, total: 3, error: failing })
    fail = false
    expect(await addStarterRecipes(three, async () => titles, save)).toEqual({ added: 2, total: 2, error: null })
    expect(titles).toEqual(three.map((r) => r.title))
  })

  it('adds nothing when the titles cannot be read', async () => {
    const save = vi.fn()
    const result = await addStarterRecipes(three, async () => Promise.reject(new Error('closed')), save)
    expect(result).toMatchObject({ added: 0, total: 3 })
    expect(result!.error).toBeInstanceOf(Error)
    expect(save).not.toHaveBeenCalled()
  })

  it('a second call while one runs does nothing, and a later one works again', async () => {
    const save = vi.fn(async () => {})
    const first = addStarterRecipes(three, none, save)
    expect(await addStarterRecipes(three, none, save)).toBeNull()
    expect(await first).toMatchObject({ added: 3 })
    expect(save).toHaveBeenCalledTimes(3)
    expect(await addStarterRecipes(three, none, save)).toMatchObject({ added: 3 })
  })
})
