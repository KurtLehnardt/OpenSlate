import { describe, expect, it } from 'vitest'
import { DIETARY_RESTRICTIONS, type RecipeProblem, type ReviewItem } from '@skylite/shared'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as texts from './check-text'
import { foodSettings } from './food-settings'
import { checkForm, decideSave, reviewKey } from './form-check'
import { GOOD_ANSWER } from './testing/fake-writer'

const form = { title: GOOD_ANSWER.title, description: GOOD_ANSWER.description, ingredients: GOOD_ANSWER.ingredients.join('\n'), instructions: GOOD_ANSWER.steps.join('\n') }
const home = (settings: unknown) => ({ settings })
const noPeanut = home({ meal_plan: { exclude_ingredients: ['peanut'] } })

describe('foodSettings', () => {
  it('collects the diets, the tags and the foods to leave out', () => {
    expect(foodSettings({ meal_plan: { diet: ['Vegetarian'], exclude_ingredients: ['Peanut'] }, meal_preferences: { dietary_restrictions: ['kosher'] } })).toEqual({
      includeTags: ['vegetarian', 'Vegetarian'],
      excludeIngredients: ['peanut', 'Peanut'],
      dietaryRestrictions: ['kosher'],
    })
  })

  it.each([[null], [undefined], [{}], [{ meal_plan: null }], [{ meal_plan: {}, meal_preferences: {} }], [{ meal_plan: { exclude_ingredients: [] } }]])('no rules in %j, so a good recipe passes', (settings) => {
    expect(checkForm(form, home(settings))).toMatchObject({ ok: true, mustConfirm: false })
  })

  it.each([
    ['settings that are a text', 'x'], ['settings that are a list', []], ['a plan that is a text', { meal_plan: 'x' }], ['a list that is a text', { meal_plan: { exclude_ingredients: 'peanut' } }],
    ['an entry that is no text', { meal_plan: { exclude_ingredients: ['peanut', 7] } }], ['an entry that is null', { meal_plan: { exclude_ingredients: [null] } }], ['a diet that is an object', { meal_preferences: { dietary_restrictions: [{}] } }],
    ['preferences that are a list', { meal_preferences: ['vegan'] }], ['a tag that is no text', { meal_plan: { diet: [1] } }],
  ])('damaged settings let nothing pass: %s', (_, settings) => {
    expect(checkForm(form, home(settings))).toEqual({ ok: false, problem: { code: 'failed' } })
  })

  it('takes a name that is too long for the settings screen, and more than 100 names', () => {
    const long = `${'very '.repeat(20)}rare spinach`
    expect(foodSettings({ meal_plan: { exclude_ingredients: [long] } }).excludeIngredients).toContain(long)
    const many = [...Array.from({ length: 100 }, (_, i) => `food${i}`), 'spinach']
    expect(checkForm(form, home({ meal_plan: { exclude_ingredients: many } }))).toMatchObject({ ok: false, problem: { code: 'left_out', what: 'spinach' } })
  })
})

describe('checkForm', () => {
  it('without a household nothing passes', () => {
    expect(checkForm(form, null)).toEqual({ ok: false, problem: { code: 'failed' } })
  })

  it('checks what a person typed, in every field', () => {
    for (const field of ['title', 'description', 'ingredients', 'instructions'] as const) {
      expect([field, checkForm({ ...form, [field]: `${form[field]}${field === 'title' ? ' ' : '\n'}with peanuts` }, noPeanut)]).toMatchObject([field, { ok: false, problem: { code: 'left_out' } }])
    }
  })

  it('leaves the storage tip of a person alone', () => {
    expect(checkForm({ ...form, instructions: `${form.instructions}\nStore in the fridge for 2 days.` }, noPeanut)).toMatchObject({ ok: true, removed: [] })
  })

  it('finds a word that Return cut in two in the description', () => {
    expect(checkForm({ ...form, description: 'With pea\nnuts' }, noPeanut)).toMatchObject({ ok: false })
  })
})

describe('decideSave', () => {
  const passed = checkForm({ ...form, ingredients: `${form.ingredients}\n1 tbsp curry paste` }, noPeanut)

  it('needs the tick when something is listed, and only for exactly that list', () => {
    if (!passed.ok) throw new Error('must pass')
    expect(decideSave(passed, null)).toBe('needs_tick')
    expect(decideSave(passed, reviewKey(passed.review))).toBe('save')
    const more = checkForm({ ...form, ingredients: `${form.ingredients}\n1 tbsp curry paste\n1 pinch asafoetida` }, noPeanut)
    expect(decideSave(more, reviewKey(passed.review))).toBe('needs_tick')
  })

  it('never saves what the check rejected, ticked or not', () => {
    const rejected = checkForm({ ...form, title: 'Peanut omelette' }, noPeanut)
    expect(decideSave(rejected, null)).toBe('rejected')
    expect(decideSave(rejected, '[]')).toBe('rejected')
  })

  it('needs no tick when nothing is listed or the family has no rules', () => {
    expect(decideSave(checkForm(form, noPeanut), null)).toBe('save')
    expect(decideSave(checkForm({ ...form, ingredients: `${form.ingredients}\n1 tbsp curry paste` }, home({})), null)).toBe('save')
  })
})

describe('the words', () => {
  const problems: RecipeProblem[] = [
    { code: 'left_out', what: 'Peanut', text: 'Top with peanuts.' },
    ...DIETARY_RESTRICTIONS.map((what): RecipeProblem => ({ code: 'diet', what, text: '1 cup flour' })),
    { code: 'not_listed', what: 'chickpea', text: 'Add the chickpeas.' },
    ...(['fields', 'title', 'ingredients', 'steps', 'too_long', 'too_many', 'web_address'] as const).map((what): RecipeProblem => ({ code: 'form', what, text: 'x' })),
    { code: 'unreadable', text: 'p3anut' },
    { code: 'claim', text: 'Allergy-free soup' },
    { code: 'failed' },
  ]
  const items: ReviewItem[] = [{ kind: 'label', name: 'curry paste' }, { kind: 'unknown', name: 'asafoetida' }, { kind: 'unlisted', name: 'pepper' }, { kind: 'words', words: ['foo'] }, { kind: 'words', words: ['foo', 'bar'] }]

  it('say what the specification says', () => {
    expect(texts.thrownAwayText(problems[0])).toBe('The recipe contained peanut, which your family leaves out. OpenSlate threw it away.')
    expect(items.slice(0, 2).map(texts.reviewLine)).toEqual(['"curry paste": read the label.', '"asafoetida": OpenSlate does not know this ingredient.'])
    expect(texts.removedText(['storage'])).toEqual(['OpenSlate removed a storage tip.'])
    expect(texts.unconfirmedText('kosher')).toBe('OpenSlate cannot confirm that this is kosher. Add the tag yourself if it is.')
    expect(texts.REVIEW_TEXT).toContain('check labels')
    expect(texts.thrownAwayText({ code: 'failed' })).toContain('This recipe could not be checked.')
  })

  it('never show the text of a recipe that was thrown away', () => {
    for (const p of problems) if ('text' in p && p.text !== 'x') expect(texts.thrownAwayText(p)).not.toContain(p.text)
  })

  it('promise nothing', () => {
    const all = [
      ...Object.values(texts).flatMap((v) => (typeof v === 'string' ? [v] : [])),
      ...problems.flatMap((p) => [texts.thrownAwayText(p), texts.cannotSaveText(p)]).filter((t) => !t.includes('Allergy-free soup')),
      ...items.map(texts.reviewLine),
      ...texts.removedText(['storage', 'safety']),
      readFileSync(resolve(import.meta.dirname, '../../components/recipe-ideas/GeneratedReview.tsx'), 'utf8'),
      readFileSync(resolve(import.meta.dirname, '../../components/recipe-ideas/AiMark.tsx'), 'utf8'),
    ]
    expect(all.length).toBeGreaterThan(30)
    for (const text of all) expect(text).not.toMatch(/\bsafe\b|allergy[- ]free|guaranteed/i)
  })
})
