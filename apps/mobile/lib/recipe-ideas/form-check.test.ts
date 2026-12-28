import { describe, expect, it } from 'vitest'
import { DIETARY_RESTRICTIONS, type RecipeProblem, type ReviewItem } from '@skylite/shared'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as texts from './check-text'
import { checkForm, decideSave, reviewKey, type PassedCheck } from './form-check'
import { GOOD_ANSWER } from './testing/fake-writer'

const form = { title: GOOD_ANSWER.title, description: GOOD_ANSWER.description, ingredients: GOOD_ANSWER.ingredients.join('\n'), instructions: GOOD_ANSWER.steps.join('\n') }
const home = (settings: unknown) => ({ settings })
const noPeanut = home({ meal_plan: { exclude_ingredients: ['peanut'] } })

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
  const pass = (over: Partial<typeof form> = {}, household = noPeanut) => {
    const check = checkForm({ ...form, ...over }, household)
    if (!check.ok) throw new Error('must pass')
    return check
  }
  const passed = pass({ ingredients: `${form.ingredients}\n1 tbsp curry paste` })

  it('needs the tick in a household with a food rule, also when there is nothing to look at', () => {
    for (const settings of [
      { meal_plan: { exclude_ingredients: ['peanut'] } }, { meal_plan: { exclude_tags: ['spicy'] } }, { meal_plan: { diet: ['vegetarian'] } }, { meal_preferences: { dietary_restrictions: ['nut-free'] } }, { meal_dietary_restrictions: ['nut-free'] },
    ]) {
      const check = pass({}, home(settings))
      expect(check.review).toEqual([])
      expect(decideSave(check, null)).toBe('needs_tick')
      expect(decideSave(check, reviewKey(check))).toBe('save')
    }
  })

  it('counts a tick only for exactly this text, these rules and these things to look at', () => {
    const key = reviewKey(passed)
    expect(decideSave(passed, key)).toBe('save')
    expect(decideSave(pass({ ingredients: `${form.ingredients}\n1 tbsp curry paste\n1 pinch asafoetida` }), key)).toBe('needs_tick')
    // Changes that give the check nothing new to say.
    const ingredients = `${form.ingredients}\n1 tbsp curry paste`
    expect(decideSave(pass({ ingredients: `${ingredients}\n1 cup rice` }), key)).toBe('needs_tick')
    expect(decideSave(pass({ ingredients, instructions: `${form.instructions}\nServe warm.` }), key)).toBe('needs_tick')
    expect(decideSave(pass({ ingredients, title: 'Supper' }), key)).toBe('needs_tick')
    expect(decideSave(pass({ ingredients, description: 'Quick.' }), key)).toBe('needs_tick')
    expect(decideSave(pass({ ingredients }, home({ meal_plan: { exclude_ingredients: ['peanut', 'kiwi'] } })), key)).toBe('needs_tick')
    expect(decideSave(pass({ ingredients }), key)).toBe('save')
  })

  it('counts a tick only for what the screen showed: every part of it that the person reads is in the key', () => {
    const key = reviewKey(passed)
    const others: Partial<PassedCheck>[] = [
      { unconfirmed: ['kosher'] }, { notEnforced: ['blorf'] }, { review: [] }, { review: [...passed.review, { kind: 'unknown', name: 'asafoetida' }] },
      { rules: { ...passed.rules, diets: ['kosher'] } }, { rules: { ...passed.rules, leaveOut: [] } }, { recipe: { ...passed.recipe, title: 'Supper' } },
    ]
    for (const other of others) expect([other, decideSave({ ...passed, ...other }, key)]).toEqual([other, 'needs_tick'])
    expect(decideSave({ ...passed }, key)).toBe('save')
  })

  it('never saves what the check rejected, ticked or not', () => {
    const rejected = checkForm({ ...form, title: 'Peanut omelette' }, noPeanut)
    expect(decideSave(rejected, null)).toBe('rejected')
    expect(decideSave(rejected, reviewKey(passed))).toBe('rejected')
  })

  it('needs no tick when the family has no food rules', () => {
    expect(decideSave(pass({}, home({})), null)).toBe('save')
    expect(decideSave(pass({ ingredients: `${form.ingredients}\n1 tbsp curry paste` }, home({})), null)).toBe('save')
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
  const items: ReviewItem[] = [{ kind: 'label', name: 'curry paste' }, { kind: 'unknown', name: 'asafoetida' }, { kind: 'unlisted', name: 'pepper' }, { kind: 'words', words: ['foo'] }, { kind: 'words', words: ['foo', 'bar'] }, { kind: 'claim', name: 'Gluten-free pancakes' }]

  it('say what the specification says', () => {
    expect(texts.thrownAwayText(problems[0])).toBe('The recipe contained peanut, which your family leaves out. OpenSlate threw it away.')
    expect(items.slice(0, 2).map(texts.reviewLine)).toEqual(['"curry paste": read the label.', '"asafoetida": OpenSlate does not know this ingredient.'])
    expect(items.slice(3).map(texts.reviewLine)).toEqual([
      'This word can mean a food that is not in the ingredient list: "foo".',
      'These words can mean a food that is not in the ingredient list: "foo", "bar".',
      '"Gluten-free pancakes": OpenSlate did not check what this title promises.',
    ])
    expect(texts.checkForText({ leaveOut: ['Peanut', 'milk'], diets: ['kosher'] })).toEqual([
      'OpenSlate cannot recognize every food. Read the ingredients and the steps above.',
      'Check them for: Peanut, milk.',
      'Check that they are: kosher.',
    ])
    expect(texts.checkForText({ leaveOut: [], diets: [] })).toHaveLength(1)
    expect(texts.notEnforcedText('blorf')).toBe('"blorf" is not a food this app knows. Only recipes with exactly this name are left out.')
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
      ...texts.checkForText({ leaveOut: ['x'], diets: ['y'] }),
      texts.notEnforcedText('x'),
      readFileSync(resolve(import.meta.dirname, '../../components/recipe-ideas/GeneratedReview.tsx'), 'utf8'),
      readFileSync(resolve(import.meta.dirname, '../../components/recipe-ideas/AiMark.tsx'), 'utf8'),
    ]
    expect(all.length).toBeGreaterThan(30)
    for (const text of all) expect(text).not.toMatch(/\bsafe\b|allergy[- ]free|guaranteed/i)
  })
})
