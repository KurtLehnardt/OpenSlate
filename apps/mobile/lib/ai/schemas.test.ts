import { describe, expect, it } from 'vitest'
import { AI_ERRORS, fail, type AiErrorCode } from './errors'
import { ALIASES, SCHEMAS, readAnswer, readFoods, readPhotoRecipe } from './schemas'
import { CARD_ANSWER, PLAN, PLAN_ANSWER, RECIPE, RECIPE_ANSWER } from './testing/fakes'
import { WEEKDAYS } from './types'

/** 60 recipes were offered, unless a test says otherwise. */
const offered = (n: number) => ({ ...PLAN, recipes: ALIASES.slice(0, n).map((alias) => ({ ...PLAN.recipes[0], alias })) })
const plan = (v: unknown, input = offered(60)) => readAnswer('plan', typeof v === 'string' ? v : JSON.stringify(v), input)
const recipe = (v: unknown) => readAnswer('recipe', typeof v === 'string' ? v : JSON.stringify(v), RECIPE)
const choice = PLAN_ANSWER.choices[0]

describe('the errors', () => {
  it.each(Object.entries(AI_ERRORS))('%s is one plain sentence', (_code, sentence) => {
    expect(sentence).toMatch(/^[A-Z][^.!?]*\.$/)
  })
  it('a failure has the sentence of its code and nothing else', () => {
    expect(fail('busy')).toEqual({ ok: false, code: 'busy' satisfies AiErrorCode, message: AI_ERRORS.busy, usage: null })
  })
})

describe('the schemas', () => {
  /** Keywords the API answers with HTTP 400 (schema-rules, Unsupported features), or does not enforce. */
  const FORBIDDEN = ['maxItems', 'minItems', 'uniqueItems', 'minimum', 'maximum', 'multipleOf', 'minLength', 'maxLength', 'oneOf', 'not', 'nullable']

  function walk(node: unknown, visit: (o: Record<string, unknown>) => void) {
    if (typeof node !== 'object' || node === null) return
    if (!Array.isArray(node)) visit(node as Record<string, unknown>)
    for (const v of Object.values(node)) walk(v, visit)
  }

  it.each(Object.entries(SCHEMAS))('%s uses only what the API supports, and closes every object', (_name, schema) => {
    walk(schema, (o) => {
      for (const k of FORBIDDEN) expect(Object.keys(o)).not.toContain(k)
      if (o.type === 'object') {
        expect(o.additionalProperties).toBe(false)
        expect(o.required).toEqual(Object.keys(o.properties as object))
      }
    })
  })

  it('always names the aliases r1 to r60', () => {
    expect(ALIASES).toHaveLength(60)
    expect(JSON.stringify(SCHEMAS.plan)).toContain('"r60"')
    expect(JSON.stringify(SCHEMAS.plan)).not.toContain('"r61"')
  })
})

describe('reading a plan', () => {
  it('reads a valid answer, and an empty one', () => {
    expect(plan(PLAN_ANSWER)).toEqual(PLAN_ANSWER)
    expect(plan({ choices: [] })).toEqual({ choices: [] })
  })

  it('evens out only the capitalization of the fixed words', () => {
    expect(plan({ choices: [{ weekday: 'Monday', meal: 'DINNER', recipe: 'R1' }] })).toEqual(PLAN_ANSWER)
  })

  it('throws away one recipe for the whole week, when there were enough others', () => {
    const days = (n: number) => ({ choices: WEEKDAYS.slice(0, n).map((weekday) => ({ ...choice, weekday })) })
    expect(plan(days(7))).toBeUndefined()
    expect(plan(days(3), offered(3))).toBeUndefined()
    expect(plan(days(7), offered(6))).toEqual(days(7))
    expect(plan(days(2))).toEqual(days(2))
    const mixed = { choices: [...days(6).choices, { ...choice, weekday: 'sunday', recipe: 'r2' }] }
    expect(plan(mixed)).toEqual(mixed)
  })

  it.each<[string, unknown]>([
    ['no JSON', 'Here is your plan!'],
    ['half a JSON', JSON.stringify(PLAN_ANSWER).slice(0, -4)],
    ['JSON inside a code fence', '```json\n' + JSON.stringify(PLAN_ANSWER) + '\n```'],
    ['nothing', ''],
    ['null', 'null'],
    ['a list', [choice]],
    ['a missing list', {}],
    ['an extra field', { ...PLAN_ANSWER, note: 'x' }],
    ['an extra field in a choice', { choices: [{ ...choice, reason: 'x' }] }],
    ['a missing field in a choice', { choices: [{ weekday: 'monday', meal: 'dinner' }] }],
    ['an empty alias', { choices: [{ ...choice, recipe: '' }] }],
    ['an alias that does not exist', { choices: [{ ...choice, recipe: 'r61' }] }],
    ['a title in place of an alias', { choices: [{ ...choice, recipe: 'Tomato soup' }] }],
    ['a number in place of an alias', { choices: [{ ...choice, recipe: 1 }] }],
    ['another meal', { choices: [{ ...choice, meal: 'brunch' }] }],
    ['a date in place of a weekday', { choices: [{ ...choice, weekday: '2026-12-28' }] }],
    ['one bad choice among good ones', { choices: [choice, { ...choice, recipe: 'r0' }] }],
    ['more choices than a week has places', { choices: Array.from({ length: 29 }, () => choice) }],
  ])('throws away %s', (_name, v) => {
    expect(plan(v)).toBeUndefined()
  })
})

describe('reading a recipe', () => {
  it('reads a valid answer', () => {
    expect(recipe(RECIPE_ANSWER)).toEqual(RECIPE_ANSWER)
  })

  it.each<[string, unknown]>([
    ['an empty title', { ...RECIPE_ANSWER, title: ' ' }],
    ['a title of 101 characters', { ...RECIPE_ANSWER, title: 'a'.repeat(101) }],
    ['an empty description', { ...RECIPE_ANSWER, description: '' }],
    ['one ingredient', { ...RECIPE_ANSWER, ingredients: ['eggs'] }],
    ['300 ingredients', { ...RECIPE_ANSWER, ingredients: Array.from({ length: 300 }, (_, i) => `food ${i}`) }],
    ['an empty ingredient', { ...RECIPE_ANSWER, ingredients: ['eggs', ''] }],
    ['a line of 501 characters', { ...RECIPE_ANSWER, ingredients: ['eggs', 'a'.repeat(501)] }],
    ['a control character', { ...RECIPE_ANSWER, ingredients: ['eggs', 'pea\u0000nut'] }],
    ['no steps', { ...RECIPE_ANSWER, steps: [] }],
    ['41 steps', { ...RECIPE_ANSWER, steps: Array.from({ length: 41 }, () => 'Stir.') }],
    ['steps as one text', { ...RECIPE_ANSWER, steps: 'Stir.' }],
    ['ingredients as objects', { ...RECIPE_ANSWER, ingredients: [{ name: 'eggs' }, { name: 'milk' }] }],
    ['a field nobody asked for', { ...RECIPE_ANSWER, storage: 'Keeps for a week' }],
  ])('throws away %s', (_name, v) => {
    expect(recipe(v)).toBeUndefined()
  })
})

describe('reading a recipe from a photo', () => {
  const read = (v: unknown) => readPhotoRecipe(JSON.stringify(v))
  it('reads a copy with parts that are not there, and nothing at all when there was no recipe', () => {
    expect(read(CARD_ANSWER)).toEqual(CARD_ANSWER)
    const none = { title: '', description: '', ingredients: [], steps: [] }
    expect(read(none)).toEqual(none)
  })
  it('makes one line of each part and leaves out what shows nothing', () => {
    const v = { title: ' Plum\ncake ', description: 'Serves\t4', ingredients: ['2 eg\u200bgs', ' \n '], steps: ['Mix.\r\nBake.\u0007'] }
    expect(read(v)).toEqual({ title: 'Plum cake', description: 'Serves 4', ingredients: ['2 eggs'], steps: ['Mix. Bake.'] })
  })
  it.each<[string, unknown]>([
    ['a field nobody asked for', { ...CARD_ANSWER, allergens: 'none' }],
    ['a missing field', { title: 'x', ingredients: [], steps: [] }],
    ['a title that is no text', { ...CARD_ANSWER, title: null }],
    ['101 steps', { ...CARD_ANSWER, steps: Array(101).fill('Stir.') }],
    ['a line of 1001 characters', { ...CARD_ANSWER, ingredients: ['a'.repeat(1001)] }],
    ['a title of 1001 characters', { ...CARD_ANSWER, title: 'a'.repeat(1001) }],
    ['ingredients as objects', { ...CARD_ANSWER, ingredients: [{ name: 'eggs' }] }],
    ['the recipe in a list', [CARD_ANSWER]],
  ])('throws away %s', (_name, v) => {
    expect(read(v)).toBeUndefined()
  })
})

describe('reading the foods of a photo', () => {
  const read = (v: unknown) => readFoods(JSON.stringify(v))
  it('takes out what shows nothing or turns the text around, so that the food rules see the name', () => {
    expect(read({ foods: ['pea\u00adnut', '\u202epeanut\u202c', 'shr\u200bimp', '\u2066milk\u2069'], maybe: ['cre\u034fam'] })).toEqual({ foods: ['peanut', 'peanut', 'shrimp', 'milk'], maybe: ['cream'] })
    expect(read({ foods: ['\u00ad\u200b', 'eggs'], maybe: [] })).toEqual({ foods: ['eggs'], maybe: [] })
  })
  it('leaves out a name that is too long, and only that one', () => {
    expect(read({ foods: ['eggs', 'a'.repeat(61), 'b'.repeat(60)], maybe: ['c'.repeat(5000), 'ham'] })).toEqual({ foods: ['eggs', 'b'.repeat(60)], maybe: ['ham'] })
    // What is taken out does not count.
    expect(read({ foods: [`${'\u00ad'.repeat(20)}${'a'.repeat(60)}`], maybe: [] })).toEqual({ foods: ['a'.repeat(60)], maybe: [] })
  })
  it('reads names, sure and unsure ones, and empty lists', () => {
    expect(read({ foods: ['eggs', ' milk '], maybe: ['cream'] })).toEqual({ foods: ['eggs', 'milk'], maybe: ['cream'] })
    expect(read({ foods: [], maybe: [] })).toEqual({ foods: [], maybe: [] })
  })
  it.each<[string, unknown]>([
    ['an empty name', { foods: ['eggs', ''], maybe: [] }],
    ['a text instead of a list', { foods: 'eggs', maybe: [] }],
    ['61 names', { foods: Array(61).fill('egg'), maybe: [] }],
    ['61 unsure names', { foods: [], maybe: Array(61).fill('egg') }],
    ['a missing list', { foods: ['eggs'] }],
    ['amounts nobody asked for', { foods: ['eggs'], maybe: [], amounts: ['12'] }],
    ['a control character', { foods: ['eg\u0000gs'], maybe: [] }],
    ['the list alone', ['eggs']],
  ])('throws away %s', (_name, v) => {
    expect(read(v)).toBeUndefined()
  })
})
