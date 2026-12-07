import { describe, expect, it } from 'vitest'
import { activeTagSelection, filterRecipes, recipeTagOptions } from './recipe-filter'

const recipes = [
  { id: '1', title: 'Chicken Pasta', description: 'Creamy weeknight dinner', tags: ['Dinner', 'Pasta'] },
  { id: '2', title: 'Pancakes', description: '', tags: ['breakfast', 'Sweet'] },
  { id: '3', title: 'Garden Salad', description: 'Light lunch with PASTA shells', tags: ['lunch', 'dinner'] },
  { id: '4', title: 'Plain Toast', description: null, tags: null },
]

const ids = (list: Array<{ id: string }>) => list.map((r) => r.id)

describe('recipeTagOptions', () => {
  it('returns distinct tags, deduped case-insensitively (first spelling wins), alphabetical', () => {
    expect(recipeTagOptions(recipes)).toEqual(['breakfast', 'Dinner', 'lunch', 'Pasta', 'Sweet'])
  })

  it('ignores blank, missing and null tags', () => {
    expect(recipeTagOptions([{ tags: null }, { tags: [' ', ''] }, {}])).toEqual([])
  })
})

describe('filterRecipes', () => {
  it('returns every recipe, in order, for blank search and no tags', () => {
    expect(ids(filterRecipes(recipes, '', []))).toEqual(['1', '2', '3', '4'])
    expect(ids(filterRecipes(recipes, '   ', []))).toEqual(['1', '2', '3', '4'])
  })

  it('searches title, description and tags case-insensitively', () => {
    expect(ids(filterRecipes(recipes, 'PANCAKE', []))).toEqual(['2'])
    expect(ids(filterRecipes(recipes, 'creamy', []))).toEqual(['1'])
    expect(ids(filterRecipes(recipes, 'pasta', []))).toEqual(['1', '3'])
    expect(ids(filterRecipes(recipes, 'sweet', []))).toEqual(['2'])
  })

  it('requires every search word to match', () => {
    expect(ids(filterRecipes(recipes, 'chicken dinner', []))).toEqual(['1'])
    expect(ids(filterRecipes(recipes, 'chicken salad', []))).toEqual([])
  })

  it('filters by selected tags case-insensitively, requiring all of them', () => {
    expect(ids(filterRecipes(recipes, '', ['dinner']))).toEqual(['1', '3'])
    expect(ids(filterRecipes(recipes, '', ['DINNER', 'pasta']))).toEqual(['1'])
    expect(ids(filterRecipes(recipes, '', ['dinner', 'sweet']))).toEqual([])
  })

  it('combines search and tags', () => {
    expect(ids(filterRecipes(recipes, 'pasta', ['lunch']))).toEqual(['3'])
  })

  it('handles recipes without tags or description', () => {
    expect(ids(filterRecipes(recipes, 'toast', []))).toEqual(['4'])
    expect(ids(filterRecipes(recipes, '', ['dinner'])).includes('4')).toBe(false)
  })

  it('does not mutate the input', () => {
    const copy = JSON.parse(JSON.stringify(recipes))
    filterRecipes(recipes, 'x', ['dinner'])
    expect(recipes).toEqual(copy)
  })
})

describe('filterRecipes ingredients and accents', () => {
  const list = [
    { id: 'a', title: 'Tacos', description: '', tags: [], ingredients: [{ item: 'Jalapeño', quantity: '1', unit: '' }] },
    { id: 'b', title: 'Soup', description: '', tags: [], ingredients: JSON.stringify([{ item: 'chicken stock' }]) },
    { id: 'c', title: 'Cafe Cake', description: 'Crème brûlée style', tags: ['Dessert'], ingredients: 'not json' },
    { id: 'd', title: 'Bare', description: '', tags: [], ingredients: null },
  ]

  it('matches ingredient text, from an array or a JSON string', () => {
    expect(ids(filterRecipes(list, 'chicken', []))).toEqual(['b'])
    expect(ids(filterRecipes(list, 'JALAPEÑO', []))).toEqual(['a'])
  })

  it('ignores accents on both sides', () => {
    expect(ids(filterRecipes(list, 'jalapeno', []))).toEqual(['a'])
    expect(ids(filterRecipes(list, 'creme brulee', []))).toEqual(['c'])
    expect(ids(filterRecipes(list, 'crème', []))).toEqual(['c'])
  })

  it('tolerates malformed ingredients', () => {
    expect(ids(filterRecipes(list, 'bare', []))).toEqual(['d'])
  })
})

describe('activeTagSelection', () => {
  it('drops selected tags that no longer exist, case-insensitively', () => {
    expect(activeTagSelection(['pasta', 'Sweet'], ['Pasta'])).toEqual(['pasta'])
    expect(activeTagSelection(['Gone'], ['Pasta'])).toEqual([])
  })

  it('returns the same array when nothing was dropped', () => {
    const sel = ['Pasta']
    expect(activeTagSelection(sel, ['pasta', 'Sweet'])).toBe(sel)
  })
})
