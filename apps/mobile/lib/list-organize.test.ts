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
  const left = list.filter((i) => !plan.removals.includes(i.id)).map((i) => ({ ...i, ...plan.updates.find((u) => u.id === i.id) }))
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
    // One letter typed as one sign or as two, either apostrophe.
    [['jalape\u00f1o', 'jalapen\u0303o'], ['jalape\u00f1o']],
    [['Reese’s Pieces', "reese's pieces"], ['Reese’s Pieces']],
    // Full-width letters are the same letters.
    [['ＭＩＬＫ', 'milk'], ['ＭＩＬＫ']],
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
    ['the drinking glasses and the stuff', ['glass', 'glasses']],
    // Marks on letters tell foods apart.
    ['a tilde', ['jalapeño', 'jalapeno']],
    ['beef and butter in Vietnamese', ['bò', 'bơ']],
    ['coconut, pineapple and melon in Vietnamese', ['dừa', 'dứa', 'dưa']],
    ['sugar and chickpeas in Hindi', ['चीनी', 'चना']],
    ['oil and sesame in Hindi', ['तेल', 'तिल']],
    ['pork and noodles in Thai', ['หมู', 'หมี่']],
    ['pork and a lid in Japanese', ['ぶた', 'ふた']],
    ['beer and peel in Japanese', ['ビール', 'ピール']],
    ['pasta and pâté in French', ['pâtes', 'pâté']],
    // A size, or part of a name, is no count.
    ['cups of a size', ['16 oz cups', '16 oz cups']],
    ['bags of a size', ['1 gallon ziploc bags', '1 gallon ziploc bags']],
    ['a tool', ['1 can opener', '1 can opener']],
    ['a cake', ['1 pound cake', '1 pound cake']],
    ['a box of boxes', ['1 lb boxes', '1 lb boxes']],
    ['a packet of a size', ['8 oz package cheese', '8 oz package cheese']],
    ['a sun factor', ['30 spf sunscreen', '30 spf sunscreen']],
    ['a ring binder', ['3 ring binder', '3 ring binder']],
    ['a hole punch', ['3 hole punch', '3 hole punch']],
    ['a notebook', ['5 subject notebook', '5 subject notebook']],
    ['a tent', ['4 season tent', '4 season tent']],
    ['a chili', ['5 alarm chili', '5 alarm chili']],
    ['a fan', ['1 box fan', '1 box fan']],
    ['a saucepan', ['1 quart saucepan', '1 quart saucepan']],
    ['a skillet', ['1 lb skillet', '1 lb skillet']],
    ['a thermos', ['1 gallon thermos', '1 gallon thermos']],
    ['a cooler', ['1 quart cooler', '1 quart cooler']],
    ['tin foil', ['1 tin foil', '1 tin foil']],
    ['hooks', ['1 cup hooks', '1 cup hooks']],
    ['dumbbells', ['20 lb dumbbells', '20 lb dumbbells']],
    ['a fish tank', ['1 gallon fish tank', '1 gallon fish tank']],
    // The word before them may be part of the name.
    ['tube socks', ['1 tube socks', '1 tube socks']],
    ['a loaf pan', ['1 loaf pan', '1 loaf pan']],
    ['loaf pans with no number on one', ['loaf pan', '1 loaf pan']],
    ['a case fan', ['1 case fan', '1 case fan']],
    ['a tub toy', ['1 tub toy', '1 tub toy']],
    ['a tube top', ['1 tube top', '1 tube top']],
    ['a case study', ['1 case study', '1 case study']],
    ['a tube light', ['1 tube light', '1 tube light']],
    ['a roll bar', ['roll bar', '2 roll bar']],
    ['socks by the pair', ['1 pair socks', '1 pair socks']],
    // Counts in digits that are not read: each line keeps its own.
    ['full-width digits', ['２ milk', '２ milk']],
    ['full-width digits after an x', ['eggs x２', 'eggs x２']],
    ['Arabic digits', ['٢ حليب', '٢ حليب']],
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

  it.each<[string[], string]>([
    [['1 pound apples', '1 pound apples'], '2 pounds apples'],
    [['2 pounds apples', '1 pound apples'], '3 pounds apples'],
    [['1 lb apples', '1 lb apples'], '2 lb apples'],
    [['1 LB apples', '2 pounds apples'], '3 LB apples'],
    [['1 tin tomatoes', '1 tin tomatoes'], '2 tins tomatoes'],
    [['1 box salt', '1 box salt'], '2 boxes salt'],
    [['1 bunch kale', '1 bunch kale'], '2 bunches kale'],
    [['1 pkg yeast', '1 pkg yeast'], '2 pkgs yeast'],
    [['1 c milk', '1 c milk'], '2 cups milk'],
    [['1 gram saffron', '2 grams saffron'], '3 grams saffron'],
    [['1/4 cups oil', '1/4 cup oil'], '1/2 cup oil'],
    [['1 loaf bread', '1 loaf bread'], '2 loaves bread'],
    [['1 Loaf of bread', 'loaf of bread'], '2 Loaves of bread'],
    [['2 loaves of bread', '1 loaf of bread'], '3 loaves of bread'],
    [['1 Loaf bread', '1 loaf bread'], '2 Loaves bread'],
    [['1 pair of socks', '1 pair of socks'], '2 pairs of socks'],
    [['1 case of fans', '1 case of fans'], '2 cases of fans'],
    [['1 pair jeans', '1 pair jeans'], '2 pairs jeans'],
    [['1 constructor set', '1 constructor set'], '2 constructor set'],
    [['1/2 tube socks', '1/2 tube socks'], '1 tube socks'],
    [['1/2 loaf bread', '1/2 loaf bread'], '1 loaf bread'],
  ])('keeps the unit as typed: %j', (lines, expected) => {
    expect(organized(lines)).toEqual([expected])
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

  it('writes at most the row that stays, and only what it does not say already', () => {
    expect(planOrganize([], items('milk', 'Milk')).updates).toEqual([])
    expect(planOrganize([], items('apples', 'apple'))).toMatchObject({ updates: [], removals: ['i1'] })
    expect(planOrganize([], items('apple', 'apples'))).toMatchObject({ updates: [{ id: 'i0', text: 'apples' }], removals: ['i1'] })
    expect(planOrganize([], items('milk', '2 milk'))).toMatchObject({ updates: [{ id: 'i0', text: '3 milk' }], removals: ['i1'] })
    expect(planOrganize([], items('2 milk', '5 milk', '1 milk'))).toMatchObject({ updates: [{ id: 'i0', text: '8 milk' }], removals: ['i1', 'i2'] })
  })

  describe('which row stays', () => {
    const row = (id: string, text: string, checked = false, section_id: string | null = null): Item => ({ id, text, checked, section_id })

    it('the one with the lowest id, wherever it is, with the words and section the line is to have', () => {
      const list = [row('c', '2 milk', false, 'A'), row('b', 'milk'), row('a', 'milk')]
      expect(planOrganize(sections('A'), list)).toMatchObject({
        removals: ['c', 'b'],
        updates: [{ id: 'a', text: '3 milk', section_id: 'A' }],
      })
    })

    it('never a checked one, however low its id', () => {
      const plan = planOrganize([], [row('a', 'milk', true), row('c', 'milk'), row('b', 'milk')])
      expect(plan).toMatchObject({ removals: ['c'], updates: [] })
    })

    it('with the words of the first of them, or of the first plural one', () => {
      expect(planOrganize([], [row('b', 'Milk'), row('a', 'milk')]).updates).toEqual([{ id: 'a', text: 'Milk' }])
      expect(planOrganize([], [row('c', 'Apple'), row('b', 'apples'), row('a', 'Apples')]).updates).toEqual([{ id: 'a', text: 'apples' }])
    })

    it('shows where the first of the merged lines was', () => {
      const list = [row('c', 'milk'), row('b', 'eggs'), row('a', 'milk')]
      const plan = planOrganize([], list)
      expect(after(list, plan)).toEqual(['milk', 'eggs'])
      expect(plan).toMatchObject({ removals: ['c'], orders: [['a', 'b']], sorted: 0 })
      expect(organizePrompt(plan).message).toBe('Merge 1 duplicate?\n\n“milk” and “milk” become “milk”')
    })

    it('in a section, where the first one in that section was', () => {
      const list = [row('a', 'milk'), row('b', 'eggs', false, 'A'), row('c', 'milk', false, 'A')]
      expect(after(list, planOrganize(sections('A'), list))).toEqual(['A:eggs', 'A:milk'])
    })

    it('moves nothing when no line is between, or sorting puts it there anyway', () => {
      expect(planOrganize([], [row('b', 'milk'), row('a', 'milk'), row('c', 'eggs')])).toMatchObject({ removals: ['b'], orders: [] })
      expect(planOrganize([], [row('c', 'rice'), row('b', 'kale'), row('a', 'rice')])).toMatchObject({ removals: ['c'], orders: [], sorted: 0 })
    })

    // What keeps two devices from each deleting the row the other keeps: a row only ever goes in favour of a lower one.
    it('by id alone, whatever the order, numbers, check marks and sections: two differing views never lose a line, and no checked row is touched', () => {
      let seed = 7
      const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
      const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]
      const names = ['bread', 'kale', 'rice']
      const where = [null, null, 'A', 'B']
      const nameOf = (text: string) => names.find((n) => text.toLowerCase().includes(n))!
      let removed = 0
      for (let run = 0; run < 2000; run++) {
        const rows = Array.from({ length: 2 + Math.floor(rnd() * 6) }, (_, i) =>
          row(`${Math.floor(rnd() * 90 + 10)}-${i}`, `${pick(['', '', '1 ', '2 '])}${pick(names)}`, rnd() < 0.25, pick(where))
        )
        const view = () => {
          const own = rows.map((r) => ({ ...r }))
          for (const r of own) {
            if (rnd() < 0.2) r.checked = !r.checked
            if (rnd() < 0.2) r.text = `${pick(['', '3 ', '4 '])}${nameOf(r.text)}`
            if (rnd() < 0.2) r.text = `${r.text}s`
            if (rnd() < 0.2) r.section_id = pick(where)
          }
          return own.sort(() => rnd() - 0.5)
        }
        const gone = new Set(
          [view(), view()].flatMap((v) => {
            const { removals, updates } = planOrganize(sections('A', 'B'), v)
            const ticked = v.filter((r) => r.checked).map((r) => r.id)
            expect([...removals, ...updates.map((u) => u.id)].filter((id) => ticked.includes(id))).toEqual([])
            return removals
          })
        )
        removed += gone.size
        const left = rows.filter((r) => !gone.has(r.id)).map((r) => nameOf(r.text))
        expect(new Set(left), JSON.stringify(rows)).toEqual(new Set(rows.map((r) => nameOf(r.text))))
      }
      expect(removed).toBeGreaterThan(1000)
    })
  })

  describe('and check marks', () => {
    it.each<[string[], string[]]>([
      [['✓milk', 'milk'], ['✓milk', 'milk']],
      [['milk', '✓milk'], ['milk', '✓milk']],
      [['✓2 milk', '2 milk'], ['✓2 milk', '2 milk']],
      [['✓milk', '✓Milk'], ['✓milk', '✓Milk']],
      [['✓2 milk', '✓milk'], ['✓2 milk', '✓milk']],
      // The unchecked ones among them still merge.
      [['✓milk', 'milk', '2 milk'], ['✓milk', '3 milk']],
      [['✓3 milk', '2 milk', 'milk', '✓milk'], ['✓3 milk', '3 milk', '✓milk']],
    ])('never merges a checked line: %j becomes %j', (lines, expected) => {
      expect(organized(lines)).toEqual(expected)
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
    expect(planOrganize(sections('A'), items('kale', 'bread', 'A:rice', 'A:apple'))).toMatchObject({ sorted: 2, orders: [['i3', 'i2']] })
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
    ['they merge into the section', ['milk', 'A:milk'], ['A:milk']],
    ['with the sum', ['2 milk', 'A:milk'], ['A:3 milk']],
    ['a checked line stays outside', ['✓milk', 'A:milk'], ['✓milk', 'A:milk']],
    ['two checked: both stay', ['✓milk', 'A:✓milk'], ['✓milk', 'A:✓milk']],
    ['a checked line in another section does not keep the unchecked ones apart', ['milk', 'A:milk', 'B:✓milk'], ['A:milk', 'B:✓milk']],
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
      message: 'Merge 1 duplicate and sort 4 items by category?\n\n“2 milk” and “milk” become “3 milk”',
      nothing: false,
    })
    expect(prompt(['milk', 'milk']).message).toBe('Merge 1 duplicate?\n\n“milk” and “milk” become “milk”')
    expect(prompt(['bread', 'kale']).message).toBe('Sort 2 items by category?')
    expect(prompt(['A:bread', 'A:kale'], ['A']).message).toBe('Sort 2 items by category, each within its section?')
  })

  it('names the first three merged lines, and counts the rest', () => {
    const lines = ['a', 'b', 'c', 'd', 'e'].flatMap((x) => [x, x])
    expect(prompt(lines).message).toBe('Merge 5 duplicates?\n\n“a” and “a” become “a”\n“b” and “b” become “b”\n“c” and “c” become “c”\nand 2 more')
    expect(prompt(lines.slice(4)).message).not.toContain('more')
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
