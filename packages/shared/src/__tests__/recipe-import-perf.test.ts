import { describe, it, expect } from 'vitest'
import { parseRecipeText, suggestTags, durationToMinutes, splitIngredientLine } from '../recipe-import'

/**
 * Regex safety. A pattern like `\S+@\S+\.\S+` took 1.1 s on 2 KB of "@." and 17 s
 * on 5 KB. Every adversarial shape below must parse in well under a second; the
 * budget is 50 ms (best of three, to ride out a busy CI machine).
 */
const BUDGET_MS = 50

function best(fn: () => void, runs = 3): number {
  let min = Infinity
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    fn()
    min = Math.min(min, performance.now() - t)
  }
  return min
}

const N = 5000
const CASES: Array<[string, string]> = [
  ['2 KB of "@."', '@.'.repeat(1000)],
  ['5 KB of "@."', '@.'.repeat(2500)],
  ['5 KB of "x@"', 'x@'.repeat(2500)],
  ['2 KB of "@." then a space and a word (the reported ReDoS shape)', `${'@.'.repeat(1000)} x`],
  ['5 KB of "@." then a space and a word', `${'@.'.repeat(2500)} x`],
  ['5 KB of "a@." then a space and a word', `${'a@.'.repeat(1700)} x`],
  ['2 KB of "@." with a letter', `a${'@.'.repeat(1000)}`],
  ['5 KB of "@." with a letter', `a${'@.'.repeat(2500)}`],
  ['5 KB of "a@." ', 'a@.'.repeat(1700)],
  ['5 KB of "@." ending in a letter', `${'@.'.repeat(2500)}z`],
  ['long email-like token', `${'a'.repeat(N)}@${'b'.repeat(N)}`],
  ['pipes', '|'.repeat(N)],
  ['pipes then a letter', `${'|'.repeat(N)}x`],
  ['spaced pipes', '| '.repeat(N / 2)],
  ['equals then x', `${'='.repeat(N)}x`],
  ['dashes', '-'.repeat(N)],
  ['hash run heading', `${'# '.repeat(N / 2)}Ingredients`],
  ['heading with trailing punctuation run', `Ingredients${'=-~ '.repeat(N / 4)}x`],
  ['punctuation then x (trim patterns)', `${'.,'.repeat(N / 2)}x`],
  ['title with trailing punctuation run', `Title: Soup${'.,;:'.repeat(N / 4)}x`],
  ['long digit run', '1'.repeat(N)],
  ['digits and spaces', '1 '.repeat(N / 2)],
  ['digits and slashes', '1/'.repeat(N / 2)],
  ['digit run in a time label', `Prep Time: ${'1'.repeat(N)} minutes`],
  ['many durations', `Prep: ${'1 min '.repeat(N / 6)}`],
  ['servings with a long number', `Serves ${'9'.repeat(N)}`],
  ['long letter run', 'a'.repeat(N)],
  ['letter run ending in a hyphen then lowercase', `${'a'.repeat(N)}-\nb`],
  ['many hyphen line breaks', 'ab-\ncd\n'.repeat(N / 8)],
  ['open parens', '('.repeat(N)],
  ['bullet letters', 'e '.repeat(N / 2)],
  ['asterisk run', `${'*'.repeat(N)}a`],
  ['long url', `http://${'a'.repeat(N)}`],
  ['long www', `www.${'a.'.repeat(N / 2)}`],
  ['unicode fractions run', '½'.repeat(N)],
  ['quantity-looking long line', `${'1 cup '.repeat(N / 6)}`],
  ['whitespace run then text', `${' '.repeat(N)}x`],
  ['tabs run', `a${'\t'.repeat(N)}b`],
  ['many blank lines', '\n'.repeat(N)],
  ['many short lines', 'x\n'.repeat(N)],
  ['ingredients heading then a long line', `Ingredients\n${'1 cup flour, '.repeat(N / 13)}`],
  ['"Step" run', 'Step '.repeat(N / 5)],
  ['numbered run', '1. '.repeat(N / 3)],
]

describe('regex safety: adversarial input parses fast', () => {
  for (const [name, text] of CASES) {
    it(`parseRecipeText: ${name}`, () => {
      expect(best(() => parseRecipeText(text))).toBeLessThan(BUDGET_MS)
    })
    it(`same text as a step line under headings: ${name}`, () => {
      const doc = `Soup\nIngredients\n1 cup water\nDirections\n${text}`
      expect(best(() => parseRecipeText(doc))).toBeLessThan(BUDGET_MS)
    })
  }

  it('suggestTags on a large recipe', () => {
    const lines = Array.from({ length: 500 }, (_, i) => `${i} cups of something with chicken and rice`)
    expect(best(() => suggestTags({ title: 'Big', ingredients: lines, steps: lines }))).toBeLessThan(BUDGET_MS * 4)
  })

  it('suggestTags with adversarial text', () => {
    for (const [, text] of CASES) {
      expect(best(() => suggestTags({ title: text, ingredients: [text], steps: [text], keywords: [text] }))).toBeLessThan(BUDGET_MS * 2)
    }
  })

  it('durationToMinutes and splitIngredientLine on long digit runs', () => {
    const digits = '1'.repeat(N)
    expect(best(() => durationToMinutes(`${digits} minutes`))).toBeLessThan(BUDGET_MS)
    expect(best(() => splitIngredientLine(`${digits} cups`))).toBeLessThan(BUDGET_MS)
    expect(best(() => splitIngredientLine('1 '.repeat(N)))).toBeLessThan(BUDGET_MS)
  })

  it('a huge input is capped and still returns', () => {
    const parsed = parseRecipeText(`Soup\nIngredients\n1 cup water\n${'filler words here\n'.repeat(100000)}`)
    expect(parsed.warnings.join(' ')).toContain('very long')
  })

  it('a 5 KB "@." line no longer parses as noise slowly (regression for the reported 17 s case)', () => {
    expect(best(() => parseRecipeText('@.'.repeat(2500)), 1)).toBeLessThan(BUDGET_MS)
  })
})
