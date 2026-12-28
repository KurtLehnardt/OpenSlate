import { describe, expect, it } from 'vitest'
import { appendPageText, joinRecipePages, parseRecipeText } from '../recipe-import'

/** The way the app does it: the cleaned pages one below the other, then the recipe parser. */
const join = (...pages: string[]) => joinRecipePages(pages).pages.reduce((all, p) => appendPageText(all, p), '')
const read = (...pages: string[]) => parseRecipeText(join(...pages), { ocr: true })

const LEFT = 'Tomato soup\n\nIngredients\n2 lb tomatoes\n1 onion, chopped\n1 tsp salt'
const RIGHT = 'Method\n1. Soften the onion in a wide pan.\n2. Add the tomatoes and simmer for 20 minutes.'

describe('joinRecipePages', () => {
  it('leaves one page as it is', () => {
    expect(joinRecipePages(['THE FAMILY KITCHEN 142\n\nSoup'])).toEqual({ pages: ['THE FAMILY KITCHEN 142\n\nSoup'], dropped: [] })
    expect(joinRecipePages([])).toEqual({ pages: [], dropped: [] })
  })

  it('reads two pages as one recipe, in the order of the pages', () => {
    const r = read(LEFT, RIGHT)
    expect(r.title).toBe('Tomato soup')
    expect(r.ingredients).toEqual(['2 lb tomatoes', '1 onion, chopped', '1 tsp salt'])
    expect(r.steps).toEqual(['Soften the onion in a wide pan.', 'Add the tomatoes and simmer for 20 minutes.'])
    expect(joinRecipePages([LEFT, RIGHT])).toEqual({ pages: [LEFT, RIGHT], dropped: [] })
  })

  it('leaves out a running head with its page number', () => {
    const { pages, dropped } = joinRecipePages([`142 THE FAMILY KITCHEN\n${LEFT}`, `THE FAMILY KITCHEN 143\n${RIGHT}`])
    expect(pages).toEqual([LEFT, RIGHT])
    expect(dropped).toEqual(['142 THE FAMILY KITCHEN', 'THE FAMILY KITCHEN 143'])
  })

  it('leaves out page numbers at the foot, alone or marked', () => {
    expect(joinRecipePages([`${LEFT}\n\n58`, `${RIGHT}\n\n59`]).pages).toEqual([LEFT, RIGHT])
    expect(joinRecipePages([`${LEFT}\n- 58 -`, `${RIGHT}\nPage 59`]).pages).toEqual([LEFT, RIGHT])
    expect(joinRecipePages([`${LEFT}\n58`, `${RIGHT}\nSoups 59`]).pages).toEqual([LEFT, RIGHT])
  })

  it('counts pages: the third page is two numbers after the first, or four for photos of double pages', () => {
    const third = '3. Blend it and serve it hot.\n4. Freeze what is left in small boxes.'
    expect(joinRecipePages([`${LEFT}\n58`, RIGHT, `${third}\n60`]).pages).toEqual([LEFT, RIGHT, third])
    expect(joinRecipePages([`${LEFT}\n58`, RIGHT, `${third}\n62`]).pages).toEqual([LEFT, RIGHT, third])
    expect(joinRecipePages([`${LEFT}\n58`, RIGHT, `${third}\n61`]).dropped).toEqual([])
  })

  it('keeps numbers that do not follow each other, or that are small', () => {
    expect(joinRecipePages([`${LEFT}\n180`, `${RIGHT}\n200`]).dropped).toEqual([])
    expect(joinRecipePages([`${LEFT}\n1`, `${RIGHT}\n2`]).dropped).toEqual([])
    expect(joinRecipePages([`${LEFT}\n59`, `${RIGHT}\n58`]).dropped).toEqual([])
  })

  it('keeps ingredients that look like a numbered head', () => {
    const a = '12 eggs\n1 cup milk\nsalt\npepper'
    const b = '13 eggs\n2 cups flour\nsugar\nbutter'
    expect(joinRecipePages([a, b])).toEqual({ pages: [a, b], dropped: [] })
  })

  it('leaves out a head without a number on the later pages only', () => {
    const { pages, dropped } = joinRecipePages([`Winter Soups\n${LEFT}`, `WINTER SOUPS\n${RIGHT}`])
    expect(pages).toEqual([`Winter Soups\n${LEFT}`, RIGHT])
    expect(dropped).toEqual(['WINTER SOUPS'])
  })

  it('leaves out a foot without a number on every page', () => {
    expect(joinRecipePages([`${LEFT}\nSoups for the Winter`, `${RIGHT}\nSoups for the Winter`]).pages).toEqual([LEFT, RIGHT])
  })

  it('keeps a repeated line that is food, a heading, a step, one word or in lower case', () => {
    for (const line of ['1 tsp salt', 'Ingredients', 'Olive oil', 'Butter', 'Serve it hot.', 'For the Sauce:', 'Salt To Taste']) {
      expect([line, joinRecipePages([`${line}\n${LEFT}`, `${line}\n${RIGHT}`]).dropped]).toEqual([line, []])
      expect([line, joinRecipePages([`${LEFT}\n${line}`, `${RIGHT}\n${line}`]).dropped]).toEqual([line, []])
    }
  })

  it('does not compare the head of one page with the foot of another', () => {
    expect(joinRecipePages([`Winter Soups\n${LEFT}`, `${RIGHT}\nWinter Soups`]).dropped).toEqual([])
  })

  it('looks at the edges of a page only', () => {
    const a = 'Tomato soup\n\n2 lb tomatoes\n\nWinter Soups\n\n1 onion, chopped\n1 tsp salt'
    const b = 'Method\n1. Soften the onion.\nWinter Soups\n2. Add the rest.\n3. Wait.'
    expect(joinRecipePages([a, b]).dropped).toEqual([])
  })

  it('keeps a repeated title in the middle of long pages', () => {
    const page = (n: number) => `Page of notes ${n === 1 ? 'one' : 'two'}\n${n} cups flour\n${n} eggs\nOld Fashioned Bread\n${n} tsp salt\n${n} tbsp oil\n${n} lemons\n${n} cups milk\n${n} onions\n${n} leeks`
    expect(joinRecipePages([page(1), page(2)]).dropped).toEqual([])
  })

  it('keeps "Serves 12" when a page number follows it', () => {
    const joined = joinRecipePages(['Tomato soup\nServes 12\nIngredients\n1 onion\n2 tomatoes', 'Method\n1. Cook the onion.\n2. Blend it.\n13'])
    expect(joined.pages[0]).toContain('Serves 12')
    expect(joinRecipePages(['Muffins\nMakes 12\nIngredients\n1 egg\n200 g flour', '14\nMethod\n1. Mix it.\n2. Bake it.']).pages[0]).toContain('Makes 12')
  })

  it('keeps lines with following numbers and different words', () => {
    expect(joinRecipePages([`${LEFT}\nCarrot Soup 58`, `Bread Rolls 59\n${RIGHT}`]).dropped).toEqual([])
  })

  it('keeps the name of the recipe when the head of the first page is the only place that has it', () => {
    const a = 'TOMATO SOUP 58\n\nIngredients\n2 lb tomatoes\n1 onion, chopped'
    const { pages, dropped } = joinRecipePages([a, `TOMATO SOUP 59\n${RIGHT}`])
    expect(pages[0]).toBe('Tomato Soup\n\nIngredients\n2 lb tomatoes\n1 onion, chopped')
    expect(dropped).toEqual(['TOMATO SOUP 59'])
    expect(read(a, `TOMATO SOUP 59\n${RIGHT}`).title).toBe('Tomato Soup')
  })

  it('leaves out "continued" lines', () => {
    expect(joinRecipePages([`${LEFT}\n(continued on next page)`, `Tomato soup (continued)\n${RIGHT}`])).toEqual({
      pages: [LEFT, RIGHT],
      dropped: ['(continued on next page)', 'Tomato soup (continued)'],
    })
    expect(joinRecipePages([LEFT, `Bean stew, continued\n${RIGHT}`]).dropped).toEqual([])
  })

  it('keeps every line of a page with one line', () => {
    expect(joinRecipePages(['58', '59'])).toEqual({ pages: ['58', '59'], dropped: [] })
  })

  it('reads Windows line ends', () => {
    expect(joinRecipePages([`${LEFT}\n58`.replace(/\n/g, '\r\n'), `${RIGHT}\n59`]).pages).toEqual([LEFT, RIGHT])
  })
})

describe('appendPageText', () => {
  it('keeps a sentence that runs over the page break in one step', () => {
    const r = read('Bread\n\nIngredients\n3 cups flour\n\nMethod\n\nKnead the dough well.\n\nLeave it in a warm place until it', 'has doubled in size.\n\nBake it for 40 minutes.')
    expect(r.steps).toEqual(['Knead the dough well.', 'Leave it in a warm place until it has doubled in size.', 'Bake it for 40 minutes.'])
  })

  it('starts a new step when the page before ends with a full sentence', () => {
    const r = read('Bread\n\nIngredients\n3 cups flour\n\nMethod\n\nKnead the dough well.', 'Bake it for 40 minutes.\n\nLet it cool.')
    expect(r.steps).toEqual(['Knead the dough well.', 'Bake it for 40 minutes.', 'Let it cool.'])
  })

  it('adds no blank line when the pages have none, so that every line stays a step', () => {
    const r = read('Bread\nIngredients\n3 cups flour\nMethod\nKnead the dough well.\nLet it rest.', 'Bake it for 40 minutes.\nLet it cool.')
    expect(r.steps).toEqual(['Knead the dough well.', 'Let it rest.', 'Bake it for 40 minutes.', 'Let it cool.'])
  })

  it('adds nothing for an empty side', () => {
    expect(appendPageText('', 'Soup')).toBe('Soup')
    expect(appendPageText('Soup\n', ' \n')).toBe('Soup')
  })
})
