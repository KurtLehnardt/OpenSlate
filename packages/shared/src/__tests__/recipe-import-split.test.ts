import { describe, expect, it } from 'vitest'
import { MAX_SPLIT_CHARS, parseRecipeText, splitRecipeAsText, splitRecipeText } from '../recipe-import'
import { SPLIT_FIXTURES } from './fixtures/recipe-split'
import { SEVERAL_TEXTS } from './fixtures/recipe-split-several'
import { BLOG_TEXTS, OFFERED_TEXTS, SINGLE_TEXTS } from './fixtures/recipe-split-single'
import { RECIPE_FIXTURES } from './fixtures/recipe-text'
import { EXTRA_FIXTURES } from './fixtures/recipe-text-extra'
import { perfBudget, timeMedian } from './perf-budget'

const fixture = (name: string) => {
  const f = SPLIT_FIXTURES.find((x) => x.name.includes(name))
  if (!f) throw new Error(`no fixture ${name}`)
  return f.text
}
const titles = (text: string) => splitRecipeText(text)?.recipes.map((r) => r.title) ?? null
const recipe = (title: string, mark = '') =>
  `${mark}${title}\n\nIngredients\n2 cups flour\n1 egg\n\nMethod\n1. Mix it all and bake for 20 minutes.\n`

/** The letters and digits of a text, line by line, without the lines that only separate. */
const contentLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, '').replace(/^(?:recipe|title)\s*:\s*/i, '').trim().toLowerCase())
    .filter((l) => /[\p{L}\d]/u.test(l))
    .sort()

describe('splitRecipeText: files', () => {
  it('has at least 15 files', () => {
    expect(SPLIT_FIXTURES.length).toBeGreaterThanOrEqual(15)
  })

  for (const f of SPLIT_FIXTURES) {
    it(`${f.titles ? `${f.titles.length} recipes` : 'one recipe'}: ${f.name}`, () => {
      const split = splitRecipeText(f.text)
      expect(split?.recipes.map((r) => r.title) ?? null).toEqual(f.titles)
      for (const words of f.other ?? []) expect(split!.other).toContain(words)
      if (split && !f.other) expect(split.other.replace(/^#.*$/gm, '').trim()).toBe('')
    })
  }

  for (const f of SPLIT_FIXTURES.filter((x) => x.titles)) {
    it(`loses no line: ${f.name}`, () => {
      const split = splitRecipeText(f.text)!
      const out = [split.other, ...split.recipes.flatMap((r) => [r.title, r.body])].join('\n')
      expect(contentLines(out)).toEqual(contentLines(f.text))
    })

    it(`every recipe reads with its own ingredients and steps: ${f.name}`, () => {
      for (const r of splitRecipeText(f.text)!.recipes) {
        const parsed = parseRecipeText(splitRecipeAsText(r))
        expect(parsed.title).toBe(r.title)
        expect(parsed.ingredients.length).toBeGreaterThanOrEqual(2)
        expect(parsed.steps.length).toBeGreaterThanOrEqual(1)
      }
    })
  }

  it('leaves every single recipe of the parser fixtures alone', () => {
    for (const f of [...RECIPE_FIXTURES, ...EXTRA_FIXTURES]) expect([f.name, titles(f.text)]).toEqual([f.name, null])
  })
})

describe('splitRecipeText: more files', () => {
  it.each(Object.entries(SINGLE_TEXTS))('one recipe: %s', (_, text) => expect(titles(text)).toBeNull())
  it.each(Object.entries(BLOG_TEXTS))('one recipe from a blog: %s', (_, text) => expect(titles(text)).toBeNull())
  it.each(Object.entries(OFFERED_TEXTS))('one recipe that only looks like several: %s', (_, text) => expect(splitRecipeText(text)?.certain).toBe(false))
  it.each(Object.entries(SEVERAL_TEXTS))('several recipes: %s', (_, [count, text]) => {
    const split = splitRecipeText(text)!
    expect(split.recipes).toHaveLength(count)
    const out = [split.other, ...split.recipes.flatMap((r) => [r.title, r.body])].join('\n').toLowerCase()
    for (const word of text.toLowerCase().replace(/^(?:recipe #?\d+:|#+ \d+\.)/gm, '').match(/[\p{L}\d]+/gu) ?? []) expect(out).toContain(word)
  })
})

describe('splitRecipeText: what goes where', () => {
  it('gives each recipe its own lines', () => {
    const [pancakes, soup] = splitRecipeText(fixture('sections one level lower'))!.recipes.map((r) => parseRecipeText(splitRecipeAsText(r)))
    expect(pancakes.ingredients).toEqual(['2 cups flour', '2 eggs'])
    expect(pancakes.servings).toBe('4')
    expect(pancakes.steps).toHaveLength(2)
    expect(soup.ingredients).toEqual(['1 lb carrots, sliced', '1 onion, chopped', '4 cups broth'])
    expect(soup.prepTime).toBe('10 minutes')
    expect(soup.steps).toHaveLength(3)
  })

  it('keeps a piece of a dish with the recipe before it when others follow', () => {
    const text = `${recipe('Pancakes', '# ')}\n# For the topping\n1 cup berries\nWarm the berries in a small pan.\n\n${recipe('Waffles', '# ')}`
    const split = splitRecipeText(text)!
    expect(split.recipes.map((r) => r.title)).toEqual(['Pancakes', 'Waffles'])
    expect(split.recipes[0].body).toContain('For the topping')
    expect(split.recipes[0].body).toContain('1 cup berries')
  })

  it('keeps tips below a separator with the recipe above it', () => {
    const text = `${recipe('Pancakes')}\n***\nTips\nUse old eggs.\n***\n${recipe('Waffles')}`
    const split = splitRecipeText(text)!
    expect(split.recipes.map((r) => r.title)).toEqual(['Pancakes', 'Waffles'])
    expect(split.recipes[0].body).toContain('Use old eggs.')
  })

  it('lists a recipe that has only ingredients when the others are whole', () => {
    const text = `${recipe('Pancakes', '# ')}\n# Spice mix\nIngredients\n1 tbsp paprika\n1 tsp salt\n\n${recipe('Waffles', '# ')}`
    expect(titles(text)).toEqual(['Pancakes', 'Spice mix', 'Waffles'])
  })

  it('lists a sauce as a recipe when at least two other dishes are there', () => {
    expect(titles([recipe('Pancakes', '# '), recipe('Tomato sauce', '# '), recipe('Waffles', '# ')].join('\n'))).toEqual(['Pancakes', 'Tomato sauce', 'Waffles'])
    expect(titles([recipe('Pancakes', '# '), recipe('Tomato sauce', '# ')].join('\n'))).toBeNull()
  })

  it('does not take the name of the collection as the first title', () => {
    const split = splitRecipeText(`Family recipes\n\n${recipe('Pancakes')}\n***\n${recipe('Waffles')}`)!
    expect(split.recipes.map((r) => r.title)).toEqual(['Pancakes', 'Waffles'])
    expect(split.other).toBe('Family recipes')
    expect(titles(`Family recipes\n\n${recipe('Pancakes')}\n${recipe('Waffles')}`)).toEqual(['Pancakes', 'Waffles'])
  })

  it('shows an introduction as text outside the recipes', () => {
    const intro = 'My grandmother wrote all of these down in the winter of that year.'
    for (const text of [
      `${intro}\n\n${recipe('Pancakes', '# ')}\n${recipe('Waffles', '# ')}`,
      `# Old recipes\n${intro}\n\n${recipe('Pancakes', '## ')}\n${recipe('Waffles', '## ')}`,
      `${intro}\n---\n${recipe('Pancakes')}\n---\n${recipe('Waffles')}`,
      `${intro}\n\n${recipe('Pancakes')}\n${recipe('Waffles')}`,
      `${intro}\n\n${recipe('Recipe: Pancakes')}\n${recipe('Recipe: Waffles')}`,
    ]) {
      const split = splitRecipeText(text)
      expect(split?.recipes.map((r) => r.title)).toEqual(['Pancakes', 'Waffles'])
      expect(split?.other).toContain(intro)
    }
  })

  it('reads numbered, linked and bold headings as names', () => {
    expect(titles([recipe('1. Pancakes', '## '), recipe('[Waffles](#waffles)', '## '), recipe('**Crepes**', '## ')].join('\n'))).toEqual(['Pancakes', 'Waffles', 'Crepes'])
    expect(titles([recipe('Recipe 1: Pancakes'), recipe('Recipe 2: Waffles')].join('\n'))).toEqual(['Pancakes', 'Waffles'])
  })

  it('goes on to the next sign when only one recipe has a heading', () => {
    expect(titles(`${recipe('Pancakes', '# ')}\n***\n${recipe('Waffles')}`)).toEqual(['Pancakes', 'Waffles'])
  })

  it('reads a name between two separators, without section headings', () => {
    const plain = (title: string) => `***\n${title}\n***\n2 cups flour\n1 egg\nMix it all and bake for 20 minutes.\n`
    expect(titles(`${plain('Pancakes')}${plain('Waffles')}`)).toEqual(['Pancakes', 'Waffles'])
  })

  it('reads underlined names, without section headings', () => {
    const plain = (title: string, line: string) => `${title}\n${line}\n2 cups flour\n1 egg\n\nMix it all and bake for 20 minutes.\n\n`
    expect(titles(plain('Pancakes', '===') + plain('Waffles', '==='))).toEqual(['Pancakes', 'Waffles'])
    expect(titles(plain('Pancakes', '---') + plain('Waffles', '---'))).toEqual(['Pancakes', 'Waffles'])
  })

  it('reads every kind of line end, and gives back plain ones', () => {
    const text = `${recipe('Pancakes', '# ')}\n${recipe('Waffles', '# ')}`
    for (const end of ['\r\n', '\r']) expect(splitRecipeText(text.replace(/\n/g, end))).toEqual(splitRecipeText(text))
  })

  it('does not list a label without a recipe', () => {
    const split = splitRecipeText(`Title: Family recipes\n\n${recipe('Recipe: Pancakes')}\n${recipe('Recipe: Waffles')}`)
    expect(split?.recipes.map((r) => r.title) ?? []).not.toContain('Family recipes')
  })

  it('keeps a second list without a name with the recipe above it', () => {
    const more = 'Something Green\n\nMethod\n1. Mix it all and bake for 20 minutes.\n\nIngredients\n1 lemon\n2 tbsp sugar\n'
    expect(titles(`Pancakes\n\nIngredients\n2 cups flour\n1 egg\n\n${more}\n${recipe('Waffles')}`)).toEqual(['Pancakes', 'Waffles'])
  })

  it('tells short and similar names apart', () => {
    expect(titles([recipe('Egg Pie'), recipe('Ham Pie'), recipe('Ham Pie 2')].join('\n'))).toEqual(['Egg Pie', 'Ham Pie', 'Ham Pie 2'])
  })

  it('keeps a title after the last separator as text outside the recipes', () => {
    const split = splitRecipeText(`${recipe('Pancakes')}\n***\n${recipe('Waffles')}\n***\nBean Stew\n`)!
    expect(split.recipes.map((r) => r.title)).toEqual(['Pancakes', 'Waffles'])
    expect(split.other).toBe('Bean Stew')
  })
})

describe('splitRecipeText: certain', () => {
  const certain = (text: string) => splitRecipeText(text)?.certain ?? null
  const NAMES = ['Pancakes', 'Waffles', 'Crepes']
  const three = (mark: string, between = '\n') => NAMES.map((n) => recipe(n, mark)).join(between)
  const change = (text: string, title: string, make: (recipe: string) => string) => text.replace(recipe(title, '# '), make(recipe(title, '# ')))

  it('for three recipes under headings of one level, between separators or with labels', () => {
    expect(certain(three('# '))).toBe(true)
    expect(certain(three('## '))).toBe(true)
    expect(certain(three('', '\n---\n'))).toBe(true)
    expect(certain(three('Recipe: '))).toBe(true)
  })

  it('for two recipes only when the text numbers them: two can be a dish and its side', () => {
    expect(certain(`${recipe('Recipe 1: Pancakes')}\n${recipe('Recipe 2: Waffles')}`)).toBe(true)
    expect(certain(`${recipe('Recipe: Pancakes')}\n${recipe('Recipe: Waffles')}`)).toBe(false)
    expect(certain(`${recipe('Pancakes', '# ')}\n${recipe('Waffles', '# ')}`)).toBe(false)
    expect(certain(`${recipe('Pancakes')}\n---\n${recipe('Waffles')}`)).toBe(false)
  })

  it('not for titles without a mark', () => {
    expect(certain(three(''))).toBe(false)
  })

  it('not when a title or an introduction stands above the recipes', () => {
    expect(certain(`# Sunday lunch\n\n${three('## ')}`)).toBe(false)
    expect(certain(`# Sunday lunch\n\nFor the whole family.\n\n${three('# ')}`)).toBe(false)
    expect(certain(`We make this every week.\n\n${three('# ')}`)).toBe(false)
    expect(certain(`We make this every week.\n---\n${three('', '\n---\n')}`)).toBe(false)
    expect(certain(`We make this every week.\n\n${three('Recipe: ')}`)).toBe(false)
  })

  it('not when only the first recipe has text above its ingredients', () => {
    const tell = (r: string) => r.replace('\n\n', '\n\nWe make this every week.\n\n')
    expect(certain(change(three('# '), 'Pancakes', tell))).toBe(false)
    expect(certain(change(three('# '), 'Waffles', tell))).toBe(true)
    expect(certain(NAMES.map((n) => tell(recipe(n, '# '))).join('\n'))).toBe(true)
    expect(certain(change(three('# '), 'Pancakes', (r) => r.replace('\n\n', '\n\nServes 4\nPrep time: 10 minutes\n\n')))).toBe(true)
  })

  it('not when a part has no list, no amounts, no steps or two lists of its own', () => {
    const fourth = (body: string) => certain(`${three('# ')}\n# Dumplings\n\n${body}`)
    expect(fourth('Ingredients\n2 cups flour\n1 egg\n\nMethod\nMix it all.\n')).toBe(true)
    expect(fourth('2 cups flour\n1 egg\n\nMethod\nMix it all.\n')).toBe(false)
    expect(fourth('Ingredients\nflour\nmilk\n\nMethod\nMix it all.\n')).toBe(false)
    expect(fourth('Ingredients\n2 cups flour\n1 egg\n')).toBe(false)
    expect(fourth('Ingredients\n2 cups flour\n\nIngredients\n1 egg\n\nMethod\nMix it all.\n')).toBe(false)
  })

  it('not when a stretch between separators or a heading of the same level is no recipe', () => {
    expect(certain(`${recipe('Pancakes')}\n---\nTips\nUse old eggs.\n---\n${recipe('Waffles')}\n---\n${recipe('Crepes')}`)).toBe(false)
    expect(certain(`${three('# ')}\n# For the topping\n1 cup berries\nWarm the berries in a pan.\n`)).toBe(false)
  })

  it('not when one recipe names another', () => {
    const curd = `${recipe('Lemon Curd', '# ')}\n${three('# ')}`
    expect(certain(curd)).toBe(true)
    expect(certain(change(curd, 'Waffles', (r) => r.replace('1 egg', '1 egg\n1 cup lemon curd')))).toBe(false)
  })

  it('never for a text that is one recipe', () => {
    for (const [name, text] of Object.entries({ ...SINGLE_TEXTS, ...BLOG_TEXTS, ...OFFERED_TEXTS })) expect([name, certain(text) === true]).toEqual([name, false])
  })
})

describe('splitRecipeText: doubt gives one recipe', () => {
  it('for a dish with a heading above parts that are not whole recipes', () => {
    expect(titles(`# Sunday roast\n\n${recipe('Chicken with herbs', '## ')}\n${recipe('Potatoes', '## ')}\n## Plating\n1. Put it all on a warm dish and serve it.\n`)).toBeNull()
  })

  it('when most parts are no whole recipes', () => {
    const list = (title: string) => `# ${title}\nIngredients\n1 tbsp paprika\n1 tsp salt\n\n`
    const two = `${recipe('Pancakes', '# ')}\n${recipe('Waffles', '# ')}\n`
    expect(titles(two + list('Monday') + list('Tuesday'))).toEqual(['Pancakes', 'Waffles', 'Monday', 'Tuesday'])
    expect(titles(two + list('Monday') + list('Tuesday') + list('Friday'))).toBeNull()
  })

  it('for a dish with its own ingredients, or with a named piece, among the parts', () => {
    const parts = `${recipe('Chicken with herbs', '## ')}\n${recipe('Potatoes', '## ')}`
    expect(titles(`# Sunday roast\n2 cups gravy\n1 tbsp butter\n\n${parts}`)).toBeNull()
    expect(titles(`# Sunday roast\n\n${parts}\n${recipe('For the gravy', '## ')}`)).toBeNull()
  })

  it('for a list without steps between titles that have no heading', () => {
    expect(titles(`${recipe('Pancakes')}\nSpice Mix\n\nIngredients\n1 tbsp paprika\n1 tsp salt\n\n${recipe('Waffles')}`)).toBeNull()
  })

  it('for a dish with its servings above the parts', () => {
    const parts = `${recipe('Chicken with herbs', '## ')}\n${recipe('Potatoes', '## ')}`
    expect(titles(`# Sunday roast\n\n${parts}`)).toEqual(['Chicken with herbs', 'Potatoes'])
    expect(titles(`# Sunday roast\nServes 6\n\n${parts}`)).toBeNull()
  })

  it('for a dish named in a plain line above headings of its parts', () => {
    const parts = `${recipe('Meatballs', '## ')}\n${recipe('Pasta with butter', '## ')}`
    expect(titles(`Meatball pasta\n\n${parts}`)).toBeNull()
    expect(titles(`Notes from Anna, written down in the summer.\n\n${parts}`)).toEqual(['Meatballs', 'Pasta with butter'])
  })

  it('for ingredients above the first heading', () => {
    expect(titles(`2 cups flour\n1 egg\n\n${recipe('Pancakes', '# ')}\n${recipe('Waffles', '# ')}`)).toBeNull()
  })

  it('for a method above the first heading, label or title', () => {
    const lost = 'Method\n1. Heat the oven.\n\n'
    expect(titles(`${lost}${recipe('Pancakes', '# ')}\n${recipe('Waffles', '# ')}`)).toBeNull()
    expect(titles(`${lost}${recipe('Recipe: Pancakes')}\n${recipe('Recipe: Waffles')}`)).toBeNull()
    expect(titles(`${lost}---\n${recipe('Pancakes')}\n---\n${recipe('Waffles')}`)).toBeNull()
  })

  it('for a dish whose ingredients and steps are grouped, also when its name could be a collection', () => {
    const grouped = (title: string) =>
      `# ${title}\n## Ingredients\n### Eggs\n4 eggs\n1 tbsp milk\n### Salsa\n2 tomatoes\n1 onion\n## Method\n### Eggs\n1. Scramble the eggs in a hot pan.\n### Salsa\n1. Chop it all and mix it well.\n`
    expect(titles(grouped('Breakfast burritos'))).toBeNull()
    expect(titles(grouped('Burritos'))).toBeNull()
    expect(titles(`${grouped('Breakfast burritos')}\n${grouped('Tacos')}`)).toEqual(['Breakfast burritos', 'Tacos'])
    // The method is not grouped: it belongs to the whole dish and not to the salsa above it.
    const half = (title: string) =>
      `# ${title}\n## Ingredients\n### Eggs\n4 eggs\n1 tbsp milk\n### Salsa\n2 tomatoes\n1 onion\n## Method\n1. Scramble the eggs in a hot pan.\n`
    expect(titles(`${half('Breakfast burritos')}\n${recipe('Tacos', '# ')}`)).toEqual(['Breakfast burritos', 'Tacos'])
    const split = splitRecipeText(`# Dinner\n${recipe('Pancakes', '### ')}\n${recipe('Waffles', '### ')}\n## Tips\nUse old eggs.\n`)
    expect(split === null || contentLines([split.other, ...split.recipes.map((r) => r.body)].join('\n')).includes('use old eggs.')).toBe(true)
  })

  it('for two Ingredients headings under one title', () => {
    expect(titles('Stew\n\nIngredients\n1 lb beef\n\nMethod\n1. Brown the beef in a wide pan.\n\nIngredients\n2 carrots\n\nMethod\n1. Add the carrots and wait.\n')).toBeNull()
  })

  it('for a step in front of a second Ingredients heading', () => {
    expect(titles('Stew\n\nIngredients\n1 lb beef\n\nMethod\nBrown the beef.\n\nserve with bread\n\nIngredients\n2 carrots\n\nMethod\nAdd the carrots and wait.\n')).toBeNull()
  })

  it('for two whole recipes of the same dish', () => {
    expect(titles([recipe('Pancakes', '# '), recipe('Pancakes', '# ')].join('\n'))).toBeNull()
    expect(titles([recipe('Pho'), recipe('Pho')].join('\n'))).toBeNull()
  })

  it('for a step of two words in front of a second Ingredients heading', () => {
    expect(titles('Beef Stew\n\nIngredients\n1 lb beef\n1 onion\n\nMethod\nBrown the beef in a wide pan.\n\nStir again\n\nIngredients\n2 carrots\n1 leek\n\nMethod\nAdd the carrots and wait.\n')).toBeNull()
  })

  it('for a short step in front of a second Ingredients heading', () => {
    expect(titles('Beef Stew\n\nIngredients\n1 lb beef\n1 onion\n\nMethod\nBrown the beef in a wide pan.\n\nServe warm\n\nIngredients\n2 carrots\n1 leek\n\nMethod\nAdd the carrots and wait.\n')).toBeNull()
  })

  it('for empty, very long and wrong input', () => {
    expect(splitRecipeText('')).toBeNull()
    expect(splitRecipeText(undefined as unknown as string)).toBeNull()
    const two = `${recipe('Pancakes', '# ')}\n${recipe('Waffles', '# ')}`
    expect(splitRecipeText(two + ' '.repeat(MAX_SPLIT_CHARS - two.length))).not.toBeNull()
    expect(splitRecipeText(two + ' '.repeat(MAX_SPLIT_CHARS - two.length + 1))).toBeNull()
  })
})

describe('splitRecipeText: time', () => {
  const fill = (unit: string) => unit.repeat(Math.ceil(MAX_SPLIT_CHARS / unit.length)).slice(0, MAX_SPLIT_CHARS)
  const shapes: Record<string, string> = {
    'many recipes': fill(`${recipe('Pancakes', '# ')}\n`),
    'only headings': fill('# a\n## b\n'),
    'deep headings': fill('# a\n## b\n### c\n#### d\n##### e\n###### f\n'),
    'only separators': fill('---\n***\n===\n'),
    'only Ingredients headings': fill('Ingredients\n\nCake\n\n'),
    'short titles': fill('Cake\n\n'),
    'one long line of dashes': fill('- '),
    'one long line of brackets': fill('['),
    'labels': fill('Recipe: a\n'),
    'letters': fill('a'),
    'recipes with different names': Array.from({ length: 3000 }, (_, i) => recipe(`Soup ${i}`, '# ')).join('\n').slice(0, MAX_SPLIT_CHARS),
    'open brackets in names': fill('# Cake ((((((((\n1 egg\n2 cups milk\nMix it all well.\n'),
  }
  for (const [name, text] of Object.entries(shapes)) {
    it(`reads 256 KB quickly: ${name}`, () => {
      expect(timeMedian(() => splitRecipeText(text), 3)).toBeLessThan(perfBudget(400))
    })
  }
})
