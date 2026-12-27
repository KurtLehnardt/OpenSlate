import { describe, expect, it } from 'vitest'
import { organizeNotice, organizePrompt, planOrganize, type OrganizePlan } from './list-organize'

interface Item {
  id: string
  text: string
  checked: boolean
  section_id: string | null
}
/** "milk", "✓milk" (checked), "Dairy:milk" (in that section); ids are the positions. */
const items = (...lines: string[]): Item[] =>
  lines.map((line, i) => {
    const [, section, mark, text] = /^(?:(\w+):)?(✓)?(.*)$/s.exec(line)!
    return { id: `i${i}`, text, checked: !!mark, section_id: section ?? null }
  })
const sections = (...names: string[]) => names.map((name) => ({ id: name, name }))

/** The list after the plan, written like `items`. */
function after(list: Item[], plan: OrganizePlan): string[] {
  const left = list.filter((i) => !plan.removals.includes(i.id)).map((i) => ({ ...i, text: plan.updates.find((u) => u.id === i.id)?.text ?? i.text }))
  for (const ids of plan.orders) {
    const places = left.flatMap((i, at) => (ids.includes(i.id) ? [at] : []))
    const moved = ids.map((id) => left.find((i) => i.id === id)!)
    places.forEach((at, n) => (left[at] = moved[n]))
  }
  return left.map((i) => `${i.section_id ? `${i.section_id}:` : ''}${i.checked ? '✓' : ''}${i.text}`)
}
const organized = (lines: string[], names: string[] = []) => {
  const list = items(...lines)
  return after(list, planOrganize(sections(...names), list))
}

describe('duplicates', () => {
  it.each<[string[], string[]]>([
    [['milk', 'milk'], ['milk']],
    [['Milk', '  milk ', 'MILK'], ['Milk']],
    // Plurals: the plural line stays.
    [['apple', 'apples'], ['apples']],
    [['Tomatoes', 'tomato'], ['Tomatoes']],
    [['berries', 'berry'], ['berries']],
    [['jalapeño', 'jalapeno'], ['jalapeño']],
    [['green  beans', 'Green Bean'], ['green  beans']],
    // Numbers add up, and a line without one counts as one.
    [['2 milk', 'milk'], ['3 milk']],
    [['milk', '2 milk'], ['3 milk']],
    [['milk', 'milk', '2 milk'], ['3 milk']],
    [['2 milk', '2 milk'], ['4 milk']],
    [['apple', '2 apples'], ['3 apples']],
    [['2 Apples', 'apple'], ['3 Apples']],
    [['1/2 lemon', '1/2 lemon'], ['1 lemon']],
    [['eggs x2', 'eggs'], ['3 eggs']],
    [['2x yogurt', 'yogurt'], ['3 yogurt']],
    // The same unit adds up, however it is written.
    [['1 lb apples', '2 lb apples'], ['3 lb apples']],
    [['1 lb apples', '2 pounds Apples'], ['3 lb apples']],
    [['500 g flour', '250g flour'], ['750 g flour']],
    [['1 can tomatoes', '2 cans of tomatoes'], ['3 cans of tomatoes']],
    [['1 1/2 cups cream', '1/2 cups cream'], ['2 cups cream']],
    [['1 bag chips', '1 bag chips'], ['2 bags chips']],
    [['2 large eggs', 'large eggs'], ['3 large eggs']],
    [['1 dozen eggs', '1 dozen eggs'], ['2 dozen eggs']],
    [['3 2% milk', '2% milk'], ['4 2% milk']],
    [['½ lemon', '1 1/2 lemons'], ['2 lemons']],
    [['1,5 kg rice', '1 kg rice'], ['2.5 kg rice']],
    [['8 fl oz cream', '4 fl oz cream'], ['12 fl oz cream']],
  ])('%j becomes %j', (lines, expected) => {
    expect(organized(lines)).toEqual(expected)
  })

  it.each<[string, string[]]>([
    ['different units', ['1 lb apples', '2 apples']],
    ['a unit and none', ['1 lb apples', 'apples']],
    ['two units of one family', ['1 lb beef', '8 oz beef']],
    ['different containers', ['1 can tomatoes', '1 jar tomatoes']],
    ['a note in brackets', ['milk (oat)', 'milk']],
    ['a note after a comma', ['milk, the blue one', 'milk']],
    ['a percentage', ['2% milk', 'milk']],
    ['a size word', ['large eggs', 'eggs']],
    ['another word', ['oat milk', 'milk']],
    ['words in another order', ['chocolate milk', 'milk chocolate']],
    ['another name for it', ['scallions', 'green onions']],
    ['punctuation', ['milk?', 'milk']],
    ['an emoji', ['milk 🎂', 'milk']],
    ['the spice and the vegetable', ['pepper', 'peppers']],
    ['the vegetables and the colour', ['greens', 'green']],
    ['a range', ['2-3 apples', 'apples']],
    ['a pack size', ['6 pack beer', '6 pack beer']],
    ['a container size', ['2 liter cola', '2 liter cola']],
    ['a compound amount', ['1 lb 4 oz beef', '1 lb 4 oz beef']],
    ['a can with its size', ['14 oz can tomatoes', '14 oz can tomatoes']],
    ['a number in words', ['two apples', 'two apples']],
    ['a percentage in words', ['2 percent milk', '2 percent milk']],
    ['a ply', ['2 ply tissue', '2 ply tissue']],
    ['a kind of pizza', ['3 meat pizza', '3 meat pizza']],
    ['a length', ['6 inch tortillas', '6 inch tortillas']],
    ['a number too large to be a count', ['1000 island dressing', '1000 island dressing']],
    ['a mix', ['50/50 mix', '50/50 mix']],
    ['a bag of a size', ['5 lb bag potatoes', '5 lb bag potatoes']],
    ['lumber', ['2x4', '2x4']],
    ['a loaf', ['a loaf', 'a loaf']],
    ['"a few"', ['2 packs gum', 'a few packs gum']],
    ['a number at the end', ['paper towels 2', 'paper towels 2']],
    ['a number in brackets', ['limes (4)', 'limes (4)']],
    ['a sum the list cannot write exactly', ['1/8 cup oil', '1.01 cups oil']],
    ['a range in words', ['2 to 3 limes', '2 to 3 limes']],
    ['a second number', ['2 towels 6', '2 towels 6']],
    ['a percentage written apart', ['2 % milk', '2 % milk']],
  ])('keeps both for %s', (_why, lines) => {
    const list = items(...lines)
    const plan = planOrganize([], list)
    expect({ removals: plan.removals, updates: plan.updates }).toEqual({ removals: [], updates: [] })
  })

  it('knows a number that is part of the name', () => {
    expect(organized(['7 up', '7 up'])).toEqual(['7 up'])
    expect(organized(['7up', '7up'])).toEqual(['7up'])
    expect(organized(['half and half', 'half and half'])).toEqual(['half and half'])
    expect(organized(['2% milk', '2% milk'])).toEqual(['2% milk'])
    expect(organized(['B12 vitamins', 'b12 vitamins'])).toEqual(['B12 vitamins'])
  })

  it('leaves a single line as it was typed', () => {
    for (const line of ['  2   Milk ', '1 pound apples', 'eggs x2', 'two apples']) {
      expect(planOrganize([], items(line))).toMatchObject({ removals: [], updates: [], orders: [] })
    }
  })

  it('writes at most one line of those it merges, and never a line it only keeps', () => {
    expect(planOrganize([], items('milk', 'Milk')).updates).toEqual([])
    expect(planOrganize([], items('apple', 'apples'))).toMatchObject({ updates: [], removals: ['i0'] })
    // The line with the most is the one that stays.
    expect(planOrganize([], items('milk', '2 milk'))).toMatchObject({ updates: [{ id: 'i1', text: '3 milk' }], removals: ['i0'] })
    expect(planOrganize([], items('2 milk', '5 milk', '1 milk'))).toMatchObject({ updates: [{ id: 'i1', text: '8 milk' }], removals: ['i0', 'i2'] })
  })

  describe('and check marks', () => {
    it.each<[string[], string[]]>([
      [['✓milk', 'milk'], ['milk']],
      [['milk', '✓milk'], ['milk']],
      [['✓milk', '2 milk'], ['2 milk']],
      [['✓2 milk', '2 milk'], ['2 milk']],
      [['✓3 milk', '2 milk', 'milk'], ['3 milk']],
      [['✓milk', '✓Milk'], ['✓milk']],
      [['✓2 milk', '✓milk'], ['✓3 milk']],
    ])('%j becomes %j', (lines, expected) => {
      expect(organized(lines)).toEqual(expected)
    })

    it('keeps a checked line whose number the unchecked one does not say', () => {
      expect(organized(['✓2 milk', 'milk'])).toEqual(['✓2 milk', 'milk'])
      expect(organized(['✓1 lb apples', '2 lb apples'])).toEqual(['✓1 lb apples', '2 lb apples'])
      expect(organized(['✓2 milk', '✓milk', 'milk'])).toEqual(['✓3 milk', 'milk'])
    })

    it('never changes what is checked', () => {
      expect(organized(['✓kale', 'bread'])).toEqual(['✓kale', 'bread'])
      expect(organized(['bread', '✓kale'])).toEqual(['✓kale', 'bread'])
    })
  })
})

describe('sorting', () => {
  it('sorts by aisle, keeps the order within one, and puts the unknown last', () => {
    expect(organized(['candles', 'whatsit', 'soda', 'rice', 'ice', 'bread', 'ham', 'milk', 'kale', 'gizmo', 'apples', 'eggs'])).toEqual([
      'kale', 'apples', 'milk', 'eggs', 'ham', 'bread', 'ice', 'rice', 'soda', 'candles', 'whatsit', 'gizmo',
    ])
  })

  it('counts the items it sorts, and orders nothing that is in order', () => {
    expect(planOrganize([], items('bread', 'kale', 'rice'))).toMatchObject({ sorted: 3, orders: [['i1', 'i0', 'i2']] })
    expect(planOrganize([], items('kale', 'bread', 'rice'))).toMatchObject({ sorted: 0, orders: [] })
    // Only the section that changes counts.
    expect(planOrganize(sections('A'), items('kale', 'bread', 'A:rice', 'A:kale'))).toMatchObject({ sorted: 2, orders: [['i3', 'i2']] })
  })

  it('sorts the merged list, so a removed line moves nothing by itself', () => {
    expect(planOrganize([], items('kale', 'kale', 'bread'))).toMatchObject({ removals: ['i1'], sorted: 0, orders: [] })
  })
})

describe('sections', () => {
  it('sorts within each section, moves nothing out of it and makes none', () => {
    const list = items('rice', 'kale', 'A:bread', 'A:apples', 'B:soda', 'B:eggs')
    const plan = planOrganize(sections('A', 'B', 'Empty'), list)
    expect(after(list, plan)).toEqual(['kale', 'rice', 'A:apples', 'A:bread', 'B:eggs', 'B:soda'])
    expect(plan.orders).toEqual([['i1', 'i0'], ['i3', 'i2'], ['i5', 'i4']])
    expect(plan.sectioned).toBe(true)
  })

  it('an item of a section that is gone is one without a section', () => {
    expect(organized(['Gone:bread', 'kale', 'kale'], ['A'])).toEqual(['kale', 'Gone:bread'])
  })

  it.each<[string, string[], string[]]>([
    ['the one in a section stays', ['milk', 'A:milk'], ['A:milk']],
    ['and takes the sum', ['2 milk', 'A:milk'], ['A:3 milk']],
    ['checked copies too', ['✓milk', 'A:milk'], ['A:milk']],
    ['two checked', ['✓milk', 'A:✓milk'], ['A:✓milk']],
    ['two different sections: both stay', ['A:milk', 'B:milk'], ['A:milk', 'B:milk']],
    ['two sections and none: all three stay', ['milk', 'A:milk', 'B:milk'], ['milk', 'A:milk', 'B:milk']],
    ['each section merges its own', ['A:milk', 'A:milk', 'B:milk', 'milk', 'milk'], ['A:milk', 'B:milk', 'milk']],
    ['a checked one in a section, an unchecked one without: both stay', ['milk', 'A:✓milk'], ['milk', 'A:✓milk']],
    ['and the unchecked ones still merge', ['milk', 'milk', 'A:✓milk'], ['milk', 'A:✓milk']],
  ])('%s', (_name, lines, expected) => {
    expect(organized(lines, ['A', 'B'])).toEqual(expected)
  })
})

it('a second time there is nothing left to do', () => {
  const first = items(
    'soda', '✓2 milk', 'milk', '✓milk', '1 lb apples', 'apples', '2 lb apples', 'A:2 eggs', 'eggs', '✓1 rice', '✓2 rice', '3 rice', 'two kiwi', 'A:bread', 'B:bread', 'bread', '7 up', '2 7 up'
  )
  const names = sections('A', 'B')
  const lines = after(first, planOrganize(names, first))
  const again = planOrganize(names, items(...lines))
  expect({ removals: again.removals, updates: again.updates, orders: again.orders }).toEqual({ removals: [], updates: [], orders: [] })
})

describe('what is said', () => {
  const prompt = (lines: string[], names: string[] = []) => organizePrompt(planOrganize(sections(...names), items(...lines)))

  it('asks, with the numbers and the duplicates', () => {
    expect(prompt(['bread', '2 milk', 'milk', '✓Kale', 'kale'])).toEqual({
      title: 'Organize list',
      message: 'Merge 2 duplicates and sort 3 items by category?\n\n“2 milk” and “milk” become “3 milk”\n“Kale” (checked) and “kale” become “kale”',
      nothing: false,
    })
    expect(prompt(['milk', 'milk']).message).toBe('Merge 1 duplicate?\n\n“milk” and “milk” become “milk”')
    expect(prompt(['bread', 'kale']).message).toBe('Sort 2 items by category?')
    expect(prompt(['A:bread', 'A:kale'], ['A']).message).toBe('Sort 2 items by category, each within its section?')
  })

  it('names the duplicates only when there are few', () => {
    const lines = ['a', 'b', 'c', 'd'].flatMap((x) => [x, x])
    expect(prompt(lines).message).toBe('Merge 4 duplicates?')
    expect(prompt(lines.slice(2)).message.split('\n')).toHaveLength(5)
  })

  it('says so when there is nothing to do', () => {
    expect(prompt(['kale', 'bread'])).toEqual({ title: 'Nothing to organize', message: 'No duplicates to merge, and the items are already in order.', nothing: true })
    expect(prompt([]).nothing).toBe(true)
  })

  it('says afterwards what was done', () => {
    const notice = (...lines: string[]) => organizeNotice(planOrganize([], items(...lines)))
    expect(notice('bread', 'milk', 'milk', 'kale')).toBe('Merged 1 duplicate and sorted the list')
    expect(notice('milk', 'milk', 'milk')).toBe('Merged 2 duplicates')
    expect(notice('bread', 'kale')).toBe('Sorted the list')
    expect(notice('kale')).toBe('Nothing to organize')
  })
})
