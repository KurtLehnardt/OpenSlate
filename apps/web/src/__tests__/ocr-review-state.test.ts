import { describe, it, expect } from 'vitest'
import {
  availableTags,
  buildSaveFields,
  canSave,
  initReviewState,
  isTagSelected,
  isDietSuggestion,
  buildCreateRecipeFormData,
  IMPORT_SOURCE,
  reviewReducer,
  MAX_TAG_LENGTH,
  type ReviewState,
} from '@/lib/ocr/review-state'

const TEXT = `Chicken Alfredo
Serves 4
Prep Time: 10 minutes
Cook Time: 20 minutes
Ingredients
12 oz fettuccine
2 chicken breasts
1 cup heavy cream
1/2 cup parmesan
Directions
Boil the pasta.
Cook the chicken and toss everything together.`

function fresh(): ReviewState {
  return initReviewState(TEXT)
}

describe('initReviewState', () => {
  it('parses the text into editable fields and suggests tags', () => {
    const s = fresh()
    expect(s.title).toBe('Chicken Alfredo')
    expect(s.ingredients).toHaveLength(4)
    expect(s.steps).toHaveLength(2)
    expect(s.servings).toBe('4')
    expect(s.prepTime).toBe('10 minutes')
    expect(s.cookTime).toBe('20 minutes')
    expect(s.rawText).toBe(TEXT)
    expect(s.edited).toBe(false)
    expect(s.selectedTags).toContain('Dinner')
  })

  it('always leaves one empty row so the lists can be typed into', () => {
    const s = initReviewState('???')
    expect(s.ingredients).toEqual([''])
    expect(s.steps).toEqual([''])
    expect(canSave(s)).toBe(false)
    expect(s.warnings.length).toBeGreaterThan(0)
  })
})

describe('reviewReducer', () => {
  it('editing the raw text alone changes nothing else until re-parse', () => {
    const s = fresh()
    const next = reviewReducer(s, { type: 'rawTextChanged', text: 'Soup\n1 cup water\nBoil.' })
    expect(next.title).toBe('Chicken Alfredo')
    expect(next.rawText).toContain('Soup')
    const parsed = reviewReducer(next, { type: 'reparse' })
    expect(parsed.title).toBe('Soup')
    expect(parsed.edited).toBe(false)
  })

  it('edits to fields mark the state edited, and re-parse replaces them', () => {
    let s = fresh()
    s = reviewReducer(s, { type: 'setTitle', value: 'My Alfredo' })
    s = reviewReducer(s, { type: 'setIngredient', index: 0, value: '8 oz penne' })
    expect(s.edited).toBe(true)
    expect(s.ingredients[0]).toBe('8 oz penne')
    s = reviewReducer(s, { type: 'reparse' })
    expect(s.title).toBe('Chicken Alfredo')
    expect(s.ingredients[0]).toBe('12 oz fettuccine')
  })

  it('adds and removes ingredients and steps, never leaving a list empty', () => {
    let s = fresh()
    s = reviewReducer(s, { type: 'addIngredient' })
    expect(s.ingredients).toHaveLength(5)
    s = reviewReducer(s, { type: 'removeIngredient', index: 4 })
    expect(s.ingredients).toHaveLength(4)
    for (let i = 0; i < 4; i++) s = reviewReducer(s, { type: 'removeIngredient', index: 0 })
    expect(s.ingredients).toEqual([''])
    s = reviewReducer(s, { type: 'addStep' })
    s = reviewReducer(s, { type: 'setStep', index: 2, value: 'Serve.' })
    expect(s.steps[2]).toBe('Serve.')
    s = reviewReducer(s, { type: 'removeStep', index: 2 })
    expect(s.steps).toHaveLength(2)
  })

  it('toggles suggested tags on and off, case-insensitively', () => {
    let s = fresh()
    expect(isTagSelected(s, 'Dinner')).toBe(true)
    s = reviewReducer(s, { type: 'toggleTag', tag: 'dinner' })
    expect(isTagSelected(s, 'Dinner')).toBe(false)
    s = reviewReducer(s, { type: 'toggleTag', tag: 'Dinner' })
    expect(isTagSelected(s, 'Dinner')).toBe(true)
  })

  it('adds a new tag as a selected chip', () => {
    let s = fresh()
    s = reviewReducer(s, { type: 'addTag', tag: '  Date night ' })
    expect(isTagSelected(s, 'Date night')).toBe(true)
    expect(availableTags(s)).toContain('Date night')
    expect(s.addedTags).toEqual(['Date night'])
  })

  it('adding an existing common tag selects that chip instead of duplicating it', () => {
    let s = reviewReducer(fresh(), { type: 'toggleTag', tag: 'Dinner' })
    expect(isTagSelected(s, 'Dinner')).toBe(false)
    s = reviewReducer(s, { type: 'addTag', tag: 'dinner' })
    expect(isTagSelected(s, 'Dinner')).toBe(true)
    expect(s.addedTags).toEqual([])
    expect(availableTags(s).filter((t) => t.toLowerCase() === 'dinner')).toHaveLength(1)
  })

  it('ignores blank tags, strips commas and caps the length', () => {
    let s = fresh()
    const before = s.selectedTags
    s = reviewReducer(s, { type: 'addTag', tag: '   ' })
    expect(s.selectedTags).toEqual(before)
    s = reviewReducer(s, { type: 'addTag', tag: 'a,b' })
    expect(isTagSelected(s, 'a b')).toBe(true)
    s = reviewReducer(s, { type: 'addTag', tag: 'x'.repeat(100) })
    expect(s.selectedTags.every((t) => t.length <= MAX_TAG_LENGTH)).toBe(true)
  })

  it('keeps a tag added twice selected only once', () => {
    let s = fresh()
    s = reviewReducer(s, { type: 'addTag', tag: 'Party' })
    s = reviewReducer(s, { type: 'addTag', tag: 'party' })
    expect(s.selectedTags.filter((t) => t.toLowerCase() === 'party')).toHaveLength(1)
  })
})

describe('canSave and buildSaveFields', () => {
  it('needs a title and at least one non-blank ingredient', () => {
    let s = fresh()
    expect(canSave(s)).toBe(true)
    s = reviewReducer(s, { type: 'setTitle', value: '   ' })
    expect(canSave(s)).toBe(false)
    s = reviewReducer(s, { type: 'setTitle', value: 'Ok' })
    for (let i = 0; i < 4; i++) s = reviewReducer(s, { type: 'removeIngredient', index: 0 })
    expect(canSave(s)).toBe(false)
  })

  it('builds the fields the create-recipe action takes', () => {
    const fields = buildSaveFields(fresh())
    expect(fields.title).toBe('Chicken Alfredo')
    expect(fields.description).toBe('Serves 4 · Prep 10 minutes · Cook 20 minutes')
    expect(fields.ingredients[0]).toEqual({ quantity: '12', unit: 'oz', item: 'fettuccine' })
    for (const ing of fields.ingredients) {
      expect(typeof ing.item).toBe('string')
      expect(typeof ing.quantity).toBe('string')
      expect(typeof ing.unit).toBe('string')
    }
    expect(fields.instructions).toEqual(['Boil the pasta.', 'Cook the chicken and toss everything together.'])
    expect(fields.tags).toEqual(fresh().selectedTags)
  })

  it('drops blank rows and an empty description', () => {
    let s = initReviewState('Toast\nIngredients\n2 slices bread\nDirections\nToast it.')
    s = reviewReducer(s, { type: 'addIngredient' })
    s = reviewReducer(s, { type: 'addStep' })
    const fields = buildSaveFields(s)
    expect(fields.ingredients).toHaveLength(1)
    expect(fields.instructions).toHaveLength(1)
    expect(fields.description).toBe('')
  })

  it('cancelling is simply not building: the reducer has no side effects', () => {
    const s = fresh()
    const copy = JSON.parse(JSON.stringify(s))
    reviewReducer(s, { type: 'setTitle', value: 'x' })
    expect(s).toEqual(copy)
  })
})

describe('dietary tags are off by default', () => {
  const VEGAN = `Vegan Chickpea Curry
Ingredients
1 can chickpeas
1 can coconut milk
2 tbsp curry paste
Directions
Simmer everything for 20 minutes.`

  it('suggests Vegan and Vegetarian but does not select them', () => {
    const s = initReviewState(VEGAN)
    expect(s.dietSuggestions).toEqual(expect.arrayContaining(['Vegetarian', 'Vegan']))
    expect(isTagSelected(s, 'Vegan')).toBe(false)
    expect(isTagSelected(s, 'Vegetarian')).toBe(false)
    expect(isDietSuggestion(s, 'vegan')).toBe(true)
    expect(buildSaveFields(s).tags).not.toContain('Vegan')
    expect(buildSaveFields(s).tags).not.toContain('Vegetarian')
  })

  it('the user can turn a suggested dietary tag on', () => {
    let s = initReviewState(VEGAN)
    s = reviewReducer(s, { type: 'toggleTag', tag: 'Vegan' })
    expect(isTagSelected(s, 'Vegan')).toBe(true)
    expect(buildSaveFields(s).tags).toContain('Vegan')
  })

  it('never selects dietary tags for a recipe with no claim', () => {
    const s = fresh()
    expect(s.dietSuggestions).toEqual([])
    for (const t of ['Vegetarian', 'Vegan', 'Gluten-free']) expect(isTagSelected(s, t)).toBe(false)
  })

  it('text over 100 KB gives no diet suggestions, even when the visible part claims Vegan', () => {
    const long = `${VEGAN}\n${'Stir it well and keep stirring.\n'.repeat(5000)}Then add the anchovies.`
    expect(long.length).toBeGreaterThan(100_000)
    const s = initReviewState(long)
    expect(s.warnings.join(' ')).toContain('very long')
    expect(s.dietSuggestions).toEqual([])
    for (const t of ['Vegetarian', 'Vegan', 'Gluten-free']) expect(isTagSelected(s, t)).toBe(false)
  })

  it('a recipe with more than 300 ingredient lines gives no diet suggestions', () => {
    const s = initReviewState(`Vegan Soup\nIngredients\n${'1 cup water\n'.repeat(350)}Directions\nSimmer everything for 20 minutes.`)
    expect(s.dietSuggestions).toEqual([])
  })

  it('non dietary suggestions are still pre-selected', () => {
    expect(isTagSelected(initReviewState(VEGAN), 'Dinner')).toBe(true)
  })
})

describe('saved source', () => {
  it('the create-recipe form data uses an allowed source value', () => {
    const fd = buildCreateRecipeFormData('h1', buildSaveFields(fresh()))
    expect(fd.get('source')).toBe('imported')
    expect(IMPORT_SOURCE).toBe('imported')
    expect(fd.get('householdId')).toBe('h1')
    expect(JSON.parse(String(fd.get('ingredients')))[0]).toEqual({ quantity: '12', unit: 'oz', item: 'fettuccine' })
  })
})
