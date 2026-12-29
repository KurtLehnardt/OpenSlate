import { describe, expect, it } from 'vitest'
import { COMMON_RECIPE_TAGS, DIETARY_TAGS, type ParsedRecipeText } from '@skylite/shared'
import { DEFAULT_RECIPE_TAGS } from '../chips'
import { draftFromCopy, draftFromParsed, draftFromText, formHasContent, stillUnparsed } from './review'

const LASAGNA = `Easy Chicken Pasta
Serves 4
Prep: 10 mins | Cook: 20 mins

Ingredients
- 1 lb chicken breast
- 12 oz penne pasta
- 2 cups marinara sauce
- salt

Instructions
1. Boil the pasta.
2. Cook the chicken in a pan.
3. Stir in the sauce and serve.
`

function parsed(over: Partial<ParsedRecipeText>): ParsedRecipeText {
  return {
    title: 'T',
    ingredients: [],
    parsedIngredients: [],
    steps: [],
    warnings: [],
    truncated: false,
    ...over,
  }
}

describe('draftFromText', () => {
  it('fills title, raw ingredient lines and steps for the normal form', () => {
    const d = draftFromText(LASAGNA)
    expect(d.title).toBe('Easy Chicken Pasta')
    expect(d.ingredients.split('\n')).toEqual([
      '1 lb chicken breast',
      '12 oz penne pasta',
      '2 cups marinara sauce',
      'salt',
    ])
    expect(d.instructions.split('\n')).toHaveLength(3)
    expect(d.instructions).toContain('Boil the pasta')
    expect(d.empty).toBe(false)
    expect(d.truncated).toBe(false)
  })

  it('puts servings and times in the description', () => {
    const d = draftFromText(LASAGNA)
    expect(d.description).toMatch(/Servings: 4/)
    expect(d.description).toMatch(/Prep: /)
    expect(d.description).toMatch(/Cook: /)
  })

  it('pre-selects suggested tags that the form offers as chips', () => {
    const d = draftFromText(LASAGNA)
    expect(d.tags).toContain('Dinner')
    for (const t of d.tags) {
      expect(COMMON_RECIPE_TAGS).toContain(t)
      expect(DEFAULT_RECIPE_TAGS).toContain(t)
    }
  })

  it('reports empty text as empty without throwing', () => {
    expect(draftFromText('').empty).toBe(true)
    expect(draftFromText('   \n  ').empty).toBe(true)
    // @ts-expect-error not a string
    expect(draftFromText(null).empty).toBe(true)
  })
})

describe('draftFromParsed', () => {
  it('lists ingredient lines the parser could not split', () => {
    const d = draftFromParsed(
      parsed({
        ingredients: ['2 cups flour', '1 lb and 4 oz'],
        parsedIngredients: [
          { item: 'flour', raw: '2 cups flour' } as never,
          { item: '', raw: '1 lb and 4 oz' } as never,
        ],
      })
    )
    expect(d.unparsedLines).toEqual(['1 lb and 4 oz'])
    // the unparsed line is still in the editable text
    expect(d.ingredients).toBe('2 cups flour\n1 lb and 4 oz')
  })

  it('carries truncated and suppresses diet tags', () => {
    const base = {
      title: 'Vegan Chili',
      ingredients: ['1 can beans', '1 onion', '2 tbsp chili powder'],
      steps: ['Simmer.'],
    }
    const full = draftFromParsed(parsed({ ...base, truncated: false }))
    const cut = draftFromParsed(parsed({ ...base, truncated: true }))
    expect(full.tags).toContain('Vegan')
    expect(cut.truncated).toBe(true)
    for (const diet of ['Vegan', 'Vegetarian', 'Gluten-free']) expect(cut.tags).not.toContain(diet)
  })

  it('leaves the description empty when there is no metadata', () => {
    expect(draftFromParsed(parsed({})).description).toBe('')
  })
})

describe('stillUnparsed', () => {
  it('drops lines the user has fixed or removed', () => {
    const lines = ['1 lb and 4 oz', 'zest of ??']
    expect(stillUnparsed(lines, '2 cups flour\n1 lb and 4 oz\nzest of ??')).toEqual(lines)
    expect(stillUnparsed(lines, '2 cups flour\n1 lb butter\n  zest of ??  ')).toEqual(['zest of ??'])
    expect(stillUnparsed(lines, '')).toEqual([])
  })
})

describe('formHasContent', () => {
  const empty = { title: '', description: '', ingredients: '', instructions: '', tags: [] as string[] }
  it('is false for a blank form', () => {
    expect(formHasContent(empty)).toBe(false)
    expect(formHasContent({ ...empty, title: '  ' })).toBe(false)
  })
  it('counts every field, description and tags included', () => {
    expect(formHasContent({ ...empty, title: 'A' })).toBe(true)
    expect(formHasContent({ ...empty, description: 'Serves 4' })).toBe(true)
    expect(formHasContent({ ...empty, ingredients: 'salt' })).toBe(true)
    expect(formHasContent({ ...empty, instructions: 'Stir' })).toBe(true)
    expect(formHasContent({ ...empty, tags: ['Dinner'] })).toBe(true)
  })
  it('counts a source link, but not a blank one', () => {
    expect(formHasContent({ ...empty, sourceUrl: 'https://a.example.com/' })).toBe(true)
    expect(formHasContent({ ...empty, sourceUrl: '  ' })).toBe(false)
  })
  it('a pasted text draft has no source link', () => {
    expect(draftFromText('Toast\n\nIngredients\n1 slice bread\n\nSteps\nToast it.').sourceUrl).toBeUndefined()
  })
})

describe('draftFromCopy', () => {
  const COPY = { title: 'Vegan plum salad', description: 'Serves 4', ingredients: ['500 g plums', '2 tbsp oil', '1 onion'], steps: ['Mix it.', 'Serve it.'] }

  it('fills the form as an import, says who read it, and is not a recipe that an AI wrote', () => {
    const draft = draftFromCopy(COPY, 'Claude')
    expect(draft).toMatchObject({ title: 'Vegan plum salad', description: 'Serves 4', ingredients: '500 g plums\n2 tbsp oil\n1 onion', instructions: 'Mix it.\nServe it.', unparsedLines: [], truncated: false, empty: false })
    expect(draft.notices).toEqual(['Read by Claude. It can make mistakes, so check every line against the original, above all the amounts.'])
    expect(draft).not.toHaveProperty('generated')
    // The tags that any import with this text gets.
    expect(draft.tags).toEqual(draftFromText('Vegan plum salad\nIngredients\n500 g plums\n2 tbsp oil\n1 onion\nMethod\n1. Mix it.\n2. Serve it.').tags)
    expect(draft.tags).toContain('Vegan')
  })

  it('lists the lines with a word that could not be read, and then suggests no diet', () => {
    const draft = draftFromCopy({ ...COPY, ingredients: ['500 g plums', '2 tbsp [?]'] }, 'Claude')
    expect(draft.unparsedLines).toEqual(['2 tbsp [?]'])
    expect(draft.notices).toHaveLength(2)
    for (const diet of DIETARY_TAGS) expect(draft.tags).not.toContain(diet)
    expect(draft.truncated).toBe(false)
  })

  it('is empty without a title, ingredients and steps', () => {
    expect(draftFromCopy({ title: '', description: 'A page', ingredients: [], steps: [] }, 'Claude').empty).toBe(true)
  })
})
