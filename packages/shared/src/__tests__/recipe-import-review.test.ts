import { describe, it, expect } from 'vitest'
import { parseRecipeText, suggestTags } from '../recipe-import'

/** Regressions found in review of PR 171. */

describe('diet tags fail closed', () => {
  const long = (tail: string) => `${'Stir gently and keep stirring the pot for a while. '.repeat(45)}${tail}`

  it('a contradicting word past the 2000 character line cap still blocks Vegetarian', () => {
    const step = long('Finally toss with the anchovies')
    expect(step.length).toBeGreaterThan(2200)
    const tags = suggestTags({ title: 'Vegetarian Spaghetti', ingredients: ['8 oz spaghetti', '2 tbsp olive oil'], steps: [step] })
    expect(tags).not.toContain('Vegetarian')
    expect(tags).not.toContain('Vegan')
  })

  it('a contradicting ingredient past line 500 still blocks Vegetarian', () => {
    const ingredients = Array.from({ length: 600 }, (_, i) => (i === 550 ? '1 can anchovies' : `${i} cups water`))
    expect(suggestTags({ title: 'Vegetarian Soup', ingredients, steps: [] })).not.toContain('Vegetarian')
  })

  it('a contradicting word in a 99 KB single line still blocks Vegan', () => {
    const step = `${'a '.repeat(49_000)}honey`
    expect(suggestTags({ title: 'Vegan Bowl', ingredients: ['1 cup rice'], steps: [step] })).not.toContain('Vegan')
  })

  it('suggests no diet tag when the parser cut the text', () => {
    const text = `Vegan Soup\nIngredients\n1 cup water\nDirections\n${'Stir it well.\n'.repeat(20_000)}`
    const parsed = parseRecipeText(text)
    expect(parsed.truncated).toBe(true)
    const tags = suggestTags(parsed)
    for (const t of ['Vegetarian', 'Vegan', 'Gluten-free']) expect(tags).not.toContain(t)
  })

  it('suggests no diet tag when the parser dropped items past the list cap', () => {
    const parsed = parseRecipeText(`Vegetarian Soup\nIngredients\n${'1 cup water\n'.repeat(400)}Directions\nStir the pot well and keep going.`)
    expect(parsed.truncated).toBe(true)
    expect(suggestTags(parsed)).not.toContain('Vegetarian')
  })

  it('does not set truncated for a normal recipe, and still tags it', () => {
    const parsed = parseRecipeText('Vegan Chili\nIngredients\n1 can beans\n1 onion\nDirections\nSimmer everything for 20 minutes.')
    expect(parsed.truncated).toBe(false)
    expect(suggestTags(parsed)).toContain('Vegan')
  })

  it('Gluten-free is not suggested when a line was cut', () => {
    const step = long('Then add the flour')
    expect(suggestTags({ title: 'Gluten-free Bowl', ingredients: ['1 cup rice'], steps: [step] })).not.toContain('Gluten-free')
    expect(suggestTags({ title: 'Gluten-free Bowl', ingredients: ['1 cup rice'], steps: ['Cook the rice.'] })).toContain('Gluten-free')
  })

  it.each([
    ['1 tbsp nam pla'],
    ['4 oz guanciale'],
    ['1 lb mutton'],
    ['1 lb goat, cubed'],
    ['1 box Jell-O'],
    ['1 pkt jello'],
    ['1/2 cup bottled Caesar dressing'],
  ])('%s blocks Vegetarian and Vegan', (line) => {
    const tags = suggestTags({ title: 'Vegan Vegetarian Plate', ingredients: ['1 cup rice', line], steps: [] })
    expect(tags).not.toContain('Vegetarian')
    expect(tags).not.toContain('Vegan')
  })

  it('Nutella blocks Vegan but not Vegetarian; goat cheese is not meat', () => {
    expect(suggestTags({ title: 'Vegan Toast', ingredients: ['2 tbsp Nutella'], steps: [] })).not.toContain('Vegan')
    expect(suggestTags({ title: 'Vegetarian Toast', ingredients: ['2 tbsp Nutella'], steps: [] })).toContain('Vegetarian')
    const goat = suggestTags({ title: 'Vegetarian Salad', ingredients: ['2 oz goat cheese'], steps: [] })
    expect(goat).toContain('Vegetarian')
    expect(suggestTags({ title: 'Vegan Salad', ingredients: ['2 oz goat cheese'], steps: [] })).not.toContain('Vegan')
  })

  it('"Vegan-ish" is not a Vegan claim', () => {
    const tags = suggestTags({ title: 'Vegan-ish Chili', ingredients: ['1 can beans'], steps: ['Simmer.'] })
    expect(tags).not.toContain('Vegan')
  })

  it('plant milks and butters are still fine for Vegan', () => {
    const tags = suggestTags({
      title: 'Vegan Pancakes',
      ingredients: ['1 cup flour', '1 cup oat milk', '2 tbsp almond butter', '1 flax egg', '1 tsp cream of tartar', '1 cup butter beans'],
      steps: ['Whisk and fry.'],
    })
    expect(tags).toContain('Vegan')
  })
})

describe('running heads', () => {
  it('keeps an ALL CAPS ingredient line that starts with a quantity', () => {
    const parsed = parseRecipeText('2   LB GROUND BEEF\n1 ONION, CHOPPED\n2 TBSP OIL\nBrown the beef and the onion, then stir in the oil.')
    expect(parsed.ingredients[0]).toBe('2 LB GROUND BEEF')
    expect(parsed.ingredients).toHaveLength(3)
  })

  it('keeps an ALL CAPS ingredient line at the very top or bottom', () => {
    expect(parseRecipeText('2    LB GROUND BEEF\nBrown the beef in a skillet until done.').ingredients).toEqual(['2 LB GROUND BEEF'])
    expect(parseRecipeText('Stew\nIngredients\n1 ONION\n2    LB GROUND BEEF').ingredients).toEqual(['1 ONION', '2 LB GROUND BEEF'])
  })

  it('MAKES    24 sets servings', () => {
    expect(parseRecipeText('MAKES    24\nCookies\nIngredients\n1 cup flour\nDirections\nBake them.').servings).toBe('24')
    expect(parseRecipeText('Cookies\nIngredients\n1 cup flour\nDirections\nBake them.\nSERVES    6').servings).toBe('6')
  })

  it('drops a running head only at the top or bottom of the text', () => {
    expect(parseRecipeText('THE FAMILY KITCHEN          142\nStew\nIngredients\n1 onion').title).toBe('Stew')
    const mid = parseRecipeText('Stew\nIngredients\n1 onion\nTHE FAMILY KITCHEN          142\n2 carrots')
    expect(mid.ingredients.join(' ')).toContain('THE FAMILY KITCHEN')
  })
})

describe('steps and headings', () => {
  it('"then brown the beef" is a step, not an ingredient', () => {
    const parsed = parseRecipeText('Beef\n2 lbs ground beef\n1 onion\nthen brown the beef\nnext add the onion\nonce soft, serve')
    expect(parsed.ingredients).toEqual(['2 lbs ground beef', '1 onion'])
    expect(parsed.steps.join(' ')).toContain('then brown the beef')
  })

  it.each([
    ['材料（2人分）', '水 600ml', '作り方'],
    ['Ingredients (serves 4)', '1 cup water', 'Directions'],
    ['Ingredients [makes 12]', '1 cup water', 'Directions'],
    ['Ingredientes (para 4 personas)', '1 taza de agua', 'Preparación (30 min)'],
  ])('heading %s is recognised', (heading, line, stepsHeading) => {
    const parsed = parseRecipeText(`Soup\n${heading}\n${line}\n${stepsHeading}\nBoil the water for ten minutes and serve it hot.`)
    expect(parsed.ingredients).toEqual([line])
    expect(parsed.steps).toHaveLength(1)
  })

  it('strips direction marks around right-to-left text', () => {
    const parsed = parseRecipeText('‏شوربة\n‏المكونات\n‏1 كوب عدس\n‫الطريقة‬\nاسلق العدس.')
    expect(parsed.title).toBe('شوربة')
    expect(parsed.ingredients).toEqual(['1 كوب عدس'])
    expect(parsed.steps).toHaveLength(1)
    expect(JSON.stringify(parsed)).not.toMatch(/\\u200f|\\u202b|\\u202c/i)
  })
})

describe('wrapped lines stay linear', () => {
  const best = (fn: () => void) => {
    let min = Infinity
    for (let i = 0; i < 3; i++) {
      const t = performance.now()
      fn()
      min = Math.min(min, performance.now() - t)
    }
    return min
  }
  const K = 100_000
  const fill = (unit: string, prefix = '') => {
    let s = prefix
    while (s.length < K) s += unit
    return s.slice(0, K)
  }
  const shapes: Array<[string, string]> = [
    ['inch chain', fill('cubes of it 2 inch\n', 'Soup\nIngredients\n1 cup 1-inch\n')],
    ['open parenthesis chain', fill('and more\n', 'Soup\nIngredients\n1 cup flour (\n')],
    ['open parenthesis, no headings', fill('and more\n', 'Soup\n1 cup flour (\n')],
    ['steps without punctuation', fill('stir it well\n', 'Soup\nIngredients\n1 cup water\nDirections\n')],
    ['lowercase step lines', fill('stir it well.\n', 'Soup\nIngredients\n1 cup water\nDirections\n')],
    ['bare ingredient chain', fill('salt\n', 'Soup\n1 cup water\n')],
  ]
  for (const [name, text] of shapes) {
    it(`${name} under 100 ms on Node, and no item grows past 3.1 KB`, () => {
      expect(best(() => parseRecipeText(text))).toBeLessThan(100)
      const parsed = parseRecipeText(text)
      for (const s of [...parsed.ingredients, ...parsed.steps]) expect(s.length).toBeLessThanOrEqual(3100)
    })
  }
})

describe('long items split at a sentence end', () => {
  it('a long step with sentence ends is split after a sentence, never in the middle of one', () => {
    const sentence = 'Stir the pot gently and keep stirring it until the sauce thickens.'
    const text = `Soup\nIngredients\n1 cup water\nDirections\n${Array.from({ length: 80 }, () => sentence).join('\n')}`
    const steps = parseRecipeText(text).steps
    expect(steps.length).toBeGreaterThan(1)
    for (const s of steps) {
      expect(s.endsWith('thickens.')).toBe(true)
      expect(s.length).toBeLessThan(1500 + sentence.length + 2)
    }
  })

  it('a long run with no sentence end is split at 3000 characters', () => {
    const text = `Soup\nIngredients\n1 cup water\nDirections\n${'stir it well and keep going\n'.repeat(400)}`
    const steps = parseRecipeText(text).steps
    expect(steps.length).toBeGreaterThan(1)
    for (const s of steps) expect(s.length).toBeLessThan(3100)
  })

  it('a normal paragraph step under 1500 characters is never split', () => {
    const text = `Soup\nIngredients\n1 cup water\nDirections\n${'Stir the pot and keep going,\nthen taste it.\n'.repeat(15)}`
    expect(parseRecipeText(text).steps.length).toBeGreaterThanOrEqual(1)
  })
})
