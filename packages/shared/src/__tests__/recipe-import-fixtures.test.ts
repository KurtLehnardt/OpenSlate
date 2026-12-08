import { describe, it, expect } from 'vitest'
import { parseRecipeText, suggestTags, MAX_INPUT_CHARS, type CommonRecipeTag } from '../recipe-import'
import { RECIPE_FIXTURES } from './fixtures/recipe-text'
import { EXTRA_FIXTURES } from './fixtures/recipe-text-extra'
import { EXTRA_EXPECTED, BASE_EXPECTED_TAGS } from './fixtures/recipe-text-expected'

/** Issue 147: at least 20 realistic fixtures, each with a sensible title, ingredients, steps and tags. */

describe('fixture corpus', () => {
  it('has at least 20 fixtures and covers every kind of source', () => {
    expect(RECIPE_FIXTURES.length + EXTRA_FIXTURES.length).toBeGreaterThanOrEqual(20)
    const kinds = new Set(EXTRA_FIXTURES.map((f) => f.kind))
    for (const kind of ['blog', 'cookbook-ocr', 'card', 'note', 'web', 'non-english']) expect(kinds).toContain(kind)
    expect(EXTRA_FIXTURES.filter((f) => f.kind === 'non-english').length).toBeGreaterThanOrEqual(3)
  })

  it('has an expectation for every fixture', () => {
    for (const f of EXTRA_FIXTURES) expect(EXTRA_EXPECTED[f.name], f.name).toBeDefined()
    for (const f of RECIPE_FIXTURES) expect(BASE_EXPECTED_TAGS[f.name], f.name).toBeDefined()
  })
})

describe('extra fixtures', () => {
  for (const fx of EXTRA_FIXTURES) {
    const want = EXTRA_EXPECTED[fx.name]
    describe(fx.name, () => {
      const parsed = parseRecipeText(fx.text)
      it('finds title, ingredients and steps', () => {
        expect(parsed.title).toBe(want.title)
        expect(parsed.ingredients).toEqual(want.ingredients)
        expect(parsed.steps).toEqual(want.steps)
      })
      it('finds servings and times', () => {
        expect(parsed.servings).toBe(want.servings)
        expect(parsed.prepTime).toBe(want.prepTime)
        expect(parsed.cookTime).toBe(want.cookTime)
        expect(parsed.totalTime).toBe(want.totalTime)
      })
      it('suggests the expected tags', () => {
        expect(suggestTags(parsed)).toEqual(want.tags)
      })
    })
  }
})

describe('tags of the earlier fixtures', () => {
  for (const fx of RECIPE_FIXTURES) {
    it(fx.name, () => {
      expect(suggestTags(parseRecipeText(fx.text))).toEqual(BASE_EXPECTED_TAGS[fx.name])
    })
  }
})

describe('parsedIngredients', () => {
  it('has one entry per ingredient line and keeps the original line in raw', () => {
    for (const fx of [...RECIPE_FIXTURES, ...EXTRA_FIXTURES]) {
      const parsed = parseRecipeText(fx.text)
      expect(parsed.parsedIngredients.map((p) => p.raw), fx.name).toEqual(parsed.ingredients)
    }
  })

  it('splits quantity, unit and item with the shared parser', () => {
    const parsed = parseRecipeText('Pancakes\nIngredients\n1½ cups flour\n2 eggs\nsalt\nDirections\nMix and fry the batter in a hot pan.')
    expect(parsed.parsedIngredients).toMatchObject([
      { quantity: 1.5, unit: 'cup', item: 'flour' },
      { quantity: 2, unit: null, item: 'eggs' },
      { quantity: null, unit: null, item: 'salt' },
    ])
  })

  it('keeps a line that does not parse, as written', () => {
    const parsed = parseRecipeText('Soup\nIngredients\n???\nwater\nDirections\nBoil the water for ten minutes.')
    for (const p of parsed.parsedIngredients) expect(p.raw.length).toBeGreaterThan(0)
    expect(parsed.parsedIngredients.map((p) => p.raw)).toEqual(parsed.ingredients)
  })

  it('repairs OCR quantity misreads only when asked', () => {
    const text = 'Toast\nIngredients\nl cup milk\n1O oz bread\nDirections\nSoak the bread in the milk and fry it until golden.'
    expect(parseRecipeText(text, { ocr: true }).parsedIngredients).toMatchObject([
      { quantity: 1, unit: 'cup', item: 'milk' },
      { quantity: 10, unit: 'oz', item: 'bread' },
    ])
  })
})

describe('non-English text', () => {
  for (const fx of EXTRA_FIXTURES.filter((f) => f.kind === 'non-english')) {
    it(`${fx.name}: gives a title and does not claim a diet`, () => {
      const parsed = parseRecipeText(fx.text)
      expect(parsed.title.length).toBeGreaterThan(0)
      expect(parsed.ingredients.length).toBeGreaterThan(0)
      expect(parsed.steps.length).toBeGreaterThan(0)
      const tags = suggestTags(parsed)
      expect(tags).not.toContain('Vegetarian')
      expect(tags).not.toContain('Vegan')
    })
  }

  it('does not throw on mixed scripts, emoji, lone surrogates and control characters', () => {
    const inputs = [
      '🍕 Pizza 🍕\n\nIngredients\n1 cup flour 🌾\nDirections\nBake. 🔥',
      'Pizza \uD83D\nIngredients\n\uDE00 2 eggs',
      'a\u0000b\u0001c\nIngredients\n1 cup d‮e',
      '‮شوربة‬\n1 cup عدس',
      'ＩＮＧＲＥＤＩＥＮＴＳ\n１ カップ 小麦粉',
    ]
    for (const text of inputs) expect(() => suggestTags(parseRecipeText(text))).not.toThrow()
  })
})

describe('never throws', () => {
  it('survives input that is not a string', () => {
    for (const bad of [undefined, null, 42, {}, [], true, Symbol('x'), () => 1]) {
      const parsed = parseRecipeText(bad as unknown as string)
      expect(parsed.ingredients).toEqual([])
      expect(parsed.parsedIngredients).toEqual([])
      expect(parsed.steps).toEqual([])
    }
  })

  it('suggestTags survives a malformed recipe', () => {
    const bad = [
      undefined,
      null,
      {},
      { title: 5, ingredients: 'flour', steps: { a: 1 }, keywords: 7 },
      { ingredients: [null, undefined, 3, {}, { item: 4 }, ['x']], steps: [null, 1], keywords: [{}] },
      { title: 'x', prepTime: {}, cookTime: [], totalTime: Symbol('x') },
    ]
    for (const r of bad) expect(() => suggestTags(r as never)).not.toThrow()
    expect(suggestTags(null as never)).toEqual([])
  })
})

/** Every tag outcome must be one of the common tags, whatever the recipe says. */
const COMMON: readonly CommonRecipeTag[] = [
  'Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert', 'Quick', 'Vegetarian', 'Vegan', 'Gluten-free', 'Kid-friendly',
  'Healthy', 'Comfort food', 'Slow cooker', 'Grill',
]

describe('Vegetarian and Vegan are never suggested for meat, fish, dairy or egg', () => {
  const claims = ['Vegan', 'Vegetarian', 'Vegan and vegetarian']
  const meat = ['1 lb chicken breast', '2 slices bacon', '1 lb ground beef', '8 oz pork sausage', '1 tbsp chicken stock', '2 lamb chops']
  const fish = ['1 can tuna', '12 mussels', '8 scampi', '2 tbsp fish sauce', '1 tin anchovies', '200 g smoked salmon', '1 tbsp worcestershire sauce', '8 oz surimi']
  const dairy = ['1 cup milk', '2 tbsp butter', '1/2 cup parmesan', '8 oz halloumi', '1 cup yogurt', '1/2 cup mascarpone', '1 tbsp ghee']
  const egg = ['2 eggs', '1/4 cup mayonnaise', '2 tbsp aioli', '1 egg white']

  const make = (claim: string, line: string) => ({
    title: `${claim} Dinner Bowl`,
    ingredients: ['1 cup rice', '1 onion, chopped', line, '1 tsp salt'],
    steps: ['Cook the rice.', 'Stir everything together.'],
  })

  for (const claim of claims) {
    for (const line of [...meat, ...fish]) {
      it(`${claim} claim with "${line}" gets neither tag`, () => {
        const tags = suggestTags(make(claim, line))
        expect(tags).not.toContain('Vegetarian')
        expect(tags).not.toContain('Vegan')
      })
    }
    for (const line of [...dairy, ...egg]) {
      it(`${claim} claim with "${line}" is never Vegan`, () => {
        expect(suggestTags(make(claim, line))).not.toContain('Vegan')
      })
    }
  }

  it('a meat or fish word in the steps only is enough', () => {
    const tags = suggestTags({ title: 'Vegetarian Soup', ingredients: ['1 onion', '2 carrots', '4 cups water'], steps: ['Add the chicken and simmer.'] })
    expect(tags).not.toContain('Vegetarian')
  })

  it('a plain recipe with no meat, fish, dairy or egg can be Vegan when it says so', () => {
    const tags = suggestTags({
      title: 'Vegan Lentil Soup',
      ingredients: ['1 cup lentils', '1 onion', '2 carrots', '4 cups vegetable broth', '1 cup coconut milk', '1 tbsp almond butter'],
      steps: ['Simmer everything for 30 minutes.'],
    })
    expect(tags).toContain('Vegan')
    expect(tags).toContain('Vegetarian')
  })

  it('never guesses a diet from missing words', () => {
    const tags = suggestTags({ title: 'Garden Salad', ingredients: ['1 head lettuce', '2 tomatoes', '1 cucumber'], steps: ['Toss.'] })
    expect(tags).not.toContain('Vegetarian')
    expect(tags).not.toContain('Vegan')
  })

  it('only returns common tags', () => {
    for (const claim of claims) for (const line of [...meat, ...fish, ...dairy, ...egg]) {
      for (const t of suggestTags(make(claim, line))) expect(COMMON).toContain(t)
    }
  })
})

describe('adversarial input at the 100 KB cap', () => {
  const BUDGET_MS = 100
  const best = (fn: () => void, runs = 3) => {
    let min = Infinity
    for (let i = 0; i < runs; i++) {
      const t = performance.now()
      fn()
      min = Math.min(min, performance.now() - t)
    }
    return min
  }
  const KB100 = 100_000
  const fill = (unit: string, prefix = '') => (prefix + unit.repeat(Math.ceil(KB100 / unit.length))).slice(0, KB100)
  const capped = (s: string) => s.slice(0, KB100)

  const shapes: Array<[string, string]> = [
    ['100 KB of one letter', fill('a')],
    ['100 KB of "@."', fill('@.')],
    ['100 KB of "@." then a word', `${fill('@.').slice(0, KB100 - 2)} x`],
    ['100 KB of pipes', fill('|')],
    ['100 KB of digits', fill('1')],
    ['100 KB of "1 " (quantity-like)', fill('1 ')],
    ['100 KB of "1/" slashes', fill('1/')],
    ['100 KB of open parentheses', fill('(')],
    ['100 KB of "1 cup flour, " on one line', fill('1 cup flour, ')],
    ['100 KB of equals then x', `${'='.repeat(KB100 - 1)}x`],
    ['100 KB of heading punctuation', fill('Ingredients=-~ ', '')],
    ['100 KB of whitespace then text', `${' '.repeat(KB100 - 1)}x`],
    ['100 KB of tabs between letters', fill('a\t')],
    ['100 KB of hyphen line breaks', fill('ab-\ncd\n')],
    ['100 KB of blank lines', '\n'.repeat(KB100)],
    ['100 KB of short lines', fill('x\n')],
    ['100 KB of "Step " labels', fill('Step ')],
    ['100 KB of numbered markers', fill('1. ')],
    ['100 KB of unicode fractions', fill('½')],
    ['100 KB of Japanese', fill('材料\n水')],
    ['100 KB of emoji', fill('🍕')],
    ['100 KB of 3000 ingredient lines under a heading', capped(`Soup\nIngredients\n${fill('1 1/2 cups all-purpose flour, sifted\n')}`)],
    ['100 KB of ingredient lines then steps', `Soup\nIngredients\n${fill('1 cup water\n').slice(0, 50_000)}Directions\n${fill('Stir the pot well and keep stirring.\n').slice(0, 49_000)}`],
    ['100 KB of 1. 2 cups flour lines', fill('1. 2 cups flour\n')],
    ['100 KB with no headings', fill('2 eggs\nBeat them well and cook slowly.\n')],
    ['100 KB of time labels', fill('Prep: 1 min ')],
    ['100 KB of serving labels', fill('Serves 9 ')],
    ['100 KB of running heads', fill('THE KITCHEN          142\n')],
    ['100 KB of bold markers', fill('**a** ')],
  ]

  for (const [name, text] of shapes) {
    it(`${name} parses and tags in under ${BUDGET_MS} ms`, () => {
      expect(text.length).toBeLessThanOrEqual(KB100)
      const ms = best(() => {
        const parsed = parseRecipeText(text)
        suggestTags(parsed)
      })
      expect(ms).toBeLessThan(BUDGET_MS)
    })
  }

  it('suggestTags alone is linear on huge lists and long lines', () => {
    const line = 'chicken and rice with cheese '.repeat(4000)
    const lines = Array.from({ length: 20_000 }, () => 'x 1 cup flour')
    const ms = best(() => suggestTags({ title: line, ingredients: [line, ...lines], steps: [line, ...lines], keywords: [line] }))
    expect(ms).toBeLessThan(BUDGET_MS)
  })

  it('caps the input at 100 KB with a warning and still returns a recipe', () => {
    expect(MAX_INPUT_CHARS).toBe(100_000)
    const parsed = parseRecipeText(`Soup\nIngredients\n1 cup water\nDirections\n${'Stir it well.\n'.repeat(20_000)}`)
    expect(parsed.title).toBe('Soup')
    expect(parsed.warnings.join(' ')).toContain('very long')
    expect(parsed.steps.length).toBeGreaterThan(0)
  })

  it('does not warn about length at exactly the cap', () => {
    const base = 'Soup\nIngredients\n1 cup water\nDirections\n'
    const text = base + 'x'.repeat(KB100 - base.length)
    expect(text.length).toBe(KB100)
    expect(parseRecipeText(text).warnings.join(' ')).not.toContain('very long')
  })

  it('keeps lists bounded', () => {
    const many = `Soup\nIngredients\n${'1 cup water\n'.repeat(5000)}Directions\n${'Stir it all up now.\n'.repeat(3000)}`
    const parsed = parseRecipeText(many)
    expect(parsed.ingredients.length).toBeLessThanOrEqual(300)
    expect(parsed.steps.length).toBeLessThanOrEqual(300)
    expect(parsed.parsedIngredients.length).toBe(parsed.ingredients.length)
  })
})
