import { describe, expect, it, vi } from 'vitest'
import {
  BUDGET_LEVELS,
  CUISINE_CHOICES,
  DEFAULT_MEAL_PREFERENCES,
  DIETARY_CHOICES,
  MAX_CUISINES,
  MAX_CUISINE_LENGTH,
  RESTRICTIONS_HINT,
  MealPreferencesError,
  applyMealPreferencesPatch,
  cuisineLabel,
  restrictionOfLabel,
  getMealPreferences,
  planningHouseholdSize,
  plannerPreferences,
  saveMealPreferences,
  toStoredPatch,
  validateMealPreferencesPatch,
} from './meal-prefs'
import { DIETARY_RESTRICTIONS } from '@skylite/shared'

const wrap = (meal_preferences: unknown, extra: Record<string, unknown> = {}) => ({ meal_preferences, ...extra })

describe('getMealPreferences: the lenient reader', () => {
  it('a household that never saved any reads as the defaults', () => {
    for (const settings of [undefined, null, {}, { default_event_duration: 45 }, wrap({}), wrap(undefined)]) {
      expect(getMealPreferences(settings)).toEqual(DEFAULT_MEAL_PREFERENCES)
    }
    expect(DEFAULT_MEAL_PREFERENCES).toEqual({ dietaryRestrictions: [], cuisines: [], familySize: null, budget: 'moderate' })
  })

  it('reads a complete, valid object', () => {
    expect(
      getMealPreferences(wrap({ dietary_restrictions: ['vegan', 'nut-free'], cuisines: ['italian', 'middle-eastern'], family_size: 6, budget: 'premium' }))
    ).toEqual({ dietaryRestrictions: ['vegan', 'nut-free'], cuisines: ['italian', 'middle-eastern'], familySize: 6, budget: 'premium' })
  })

  it.each([
    ['a string', 'not json'],
    ['malformed JSON text', '{"dietary_restrictions": ['],
    ['a number', 7],
    ['a list', ['vegan']],
    ['null', null],
    ['true', true],
  ])('meal_preferences that is %s is ignored, not thrown', (_name, value) => {
    expect(getMealPreferences(wrap(value))).toEqual(DEFAULT_MEAL_PREFERENCES)
  })

  it.each([
    ['a string', 'not json'],
    ['malformed JSON text', '{"settings":'],
    ['a number', 12],
    ['a list', [1, 2]],
    ['null', null],
  ])('a whole settings value that is %s reads as the defaults', (_name, value) => {
    expect(getMealPreferences(value)).toEqual(DEFAULT_MEAL_PREFERENCES)
  })

  it('fails closed: a restriction stored as text is read as a one entry list, with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      expect(getMealPreferences(wrap({ dietary_restrictions: 'nut-free' })).dietaryRestrictions).toEqual(['nut-free'])
      expect(getMealPreferences(wrap({ dietary_restrictions: 'Gluten Free' })).dietaryRestrictions).toEqual(['gluten-free'])
      expect(getMealPreferences({ meal_dietary_restrictions: 'vegan' }).dietaryRestrictions).toEqual(['vegan'])
      // An unknown word is still dropped, and a value that is neither text nor a list asks for nothing.
      expect(getMealPreferences(wrap({ dietary_restrictions: 'pescatarian' })).dietaryRestrictions).toEqual([])
      expect(getMealPreferences(wrap({ dietary_restrictions: 7 })).dietaryRestrictions).toEqual([])
      expect(warn).toHaveBeenCalled()
      expect(String(warn.mock.calls[0][0])).toContain('meal-prefs')
    } finally {
      warn.mockRestore()
    }
  })

  it('judges every field on its own: one bad field never costs the good ones', () => {
    const got = getMealPreferences(wrap({ dietary_restrictions: 7, cuisines: ['thai'], family_size: 'many', budget: 'premium' }))
    expect(got).toEqual({ dietaryRestrictions: [], cuisines: ['thai'], familySize: null, budget: 'premium' })
  })

  it('drops unknown and non-text restrictions but keeps the known ones, in list order, once', () => {
    const got = getMealPreferences(wrap({ dietary_restrictions: ['Keto', 'pescatarian', 5, null, {}, 'vegan', 'VEGAN', 'Gluten Free', 'gluten_free'] }))
    expect(got.dietaryRestrictions).toEqual(['vegan', 'gluten-free', 'keto'])
    // The result never holds a name the planner does not know.
    for (const r of got.dietaryRestrictions) expect(DIETARY_RESTRICTIONS).toContain(r)
  })

  it('normalizes cuisines and skips empty, non-text, repeated and over-long ones', () => {
    const long = 'x'.repeat(MAX_CUISINE_LENGTH + 1)
    const got = getMealPreferences(wrap({ cuisines: ['Middle Eastern', 'middle_eastern', '  ITALIAN ', '', '   ', 3, null, {}, long, 'thai'] }))
    expect(got.cuisines).toEqual(['middle-eastern', 'italian', 'thai'])
  })

  it('caps the number of cuisines it reads', () => {
    const many = Array.from({ length: MAX_CUISINES + 20 }, (_, i) => `cuisine-${i}`)
    expect(getMealPreferences(wrap({ cuisines: many })).cuisines).toHaveLength(MAX_CUISINES)
  })

  it.each([
    [1, 1],
    [20, 20],
    [4, 4],
    [0, null],
    [21, null],
    [-3, null],
    [2.5, null],
    [NaN, null],
    [Infinity, null],
    ['4', null],
    [null, null],
    [true, null],
    [[4], null],
  ])('family_size %j reads as %j', (raw, want) => {
    expect(getMealPreferences(wrap({ family_size: raw })).familySize).toBe(want)
  })

  it.each([
    ['budget', 'budget'],
    ['moderate', 'moderate'],
    ['premium', 'premium'],
    ['Premium', 'moderate'],
    ['luxury', 'moderate'],
    ['', 'moderate'],
    [3, 'moderate'],
    [null, 'moderate'],
  ])('budget %j reads as %s', (raw, want) => {
    expect(getMealPreferences(wrap({ budget: raw })).budget).toBe(want)
  })

  it('never throws on hostile values', () => {
    const hostile = [{ get dietary_restrictions(): unknown { return ['vegan'] } }, Object.create(null), new Date(), () => 1, Symbol.iterator, 10n]
    for (const h of hostile) expect(() => getMealPreferences(wrap(h))).not.toThrow()
    expect(() => getMealPreferences({ meal_preferences: { cuisines: [Symbol('x') as unknown] } })).not.toThrow()
  })

  it('does not alias the stored arrays', () => {
    const stored = { dietary_restrictions: ['vegan'], cuisines: ['thai'] }
    const got = getMealPreferences(wrap(stored))
    got.dietaryRestrictions.push('keto')
    got.cuisines.push('x')
    expect(stored).toEqual({ dietary_restrictions: ['vegan'], cuisines: ['thai'] })
  })
})

describe('getMealPreferences: the web app keys', () => {
  const web = { meal_dietary_restrictions: ['vegetarian', 'dairy-free'], meal_cuisine_preferences: ['Thai'], meal_family_size: 5, meal_budget: 'budget' }

  it('are read when the new object has nothing valid', () => {
    expect(getMealPreferences(web)).toEqual({ dietaryRestrictions: ['vegetarian', 'dairy-free'], cuisines: ['thai'], familySize: 5, budget: 'budget' })
  })

  it('lose to a valid value in meal_preferences, field by field', () => {
    const got = getMealPreferences({ ...web, meal_preferences: { cuisines: ['italian'], budget: 'premium' } })
    expect(got).toEqual({ dietaryRestrictions: ['vegetarian', 'dairy-free'], cuisines: ['italian'], familySize: 5, budget: 'premium' })
  })

  it('an emptied list in meal_preferences stays empty (the user cleared it)', () => {
    expect(getMealPreferences({ ...web, meal_preferences: { dietary_restrictions: [], cuisines: [] } })).toMatchObject({ dietaryRestrictions: [], cuisines: [] })
  })

  it('text in the new key that names no known restriction does not shadow a valid web key', () => {
    const web = { meal_dietary_restrictions: ['gluten-free'] }
    for (const junk of ['pescatarian', 'nonsense', ['bogus'], ['bogus', 5, null], '']) {
      expect(getMealPreferences({ ...web, meal_preferences: { dietary_restrictions: junk } }).dietaryRestrictions, JSON.stringify(junk)).toEqual(['gluten-free'])
    }
    // An emptied list is the user clearing it, and still wins; so does a real restriction.
    expect(getMealPreferences({ ...web, meal_preferences: { dietary_restrictions: [] } }).dietaryRestrictions).toEqual([])
    expect(getMealPreferences({ ...web, meal_preferences: { dietary_restrictions: 'nut-free' } }).dietaryRestrictions).toEqual(['nut-free'])
    // With no web key either, it is simply none.
    expect(getMealPreferences({ meal_preferences: { dietary_restrictions: 'pescatarian' } }).dietaryRestrictions).toEqual([])
  })

  it('malformed web values are ignored too', () => {
    const got = getMealPreferences({ meal_dietary_restrictions: { a: 1 }, meal_cuisine_preferences: { a: 1 }, meal_family_size: '5', meal_budget: 'rich' })
    expect(got).toEqual(DEFAULT_MEAL_PREFERENCES)
  })
})

describe('validateMealPreferencesPatch: the strict writer', () => {
  it('accepts and normalizes a change', () => {
    const r = validateMealPreferencesPatch({
      dietaryRestrictions: ['Keto', 'vegan', 'vegan'],
      cuisines: ['Middle Eastern', 'middle_eastern', 'Thai'],
      familySize: 7,
      budget: 'budget',
    })
    expect(r).toEqual({
      ok: true,
      patch: { dietaryRestrictions: ['vegan', 'keto'], cuisines: ['middle-eastern', 'thai'], familySize: 7, budget: 'budget' },
    })
  })

  it('an empty change is valid and empty; undefined keys are skipped', () => {
    expect(validateMealPreferencesPatch({})).toEqual({ ok: true, patch: {} })
    expect(validateMealPreferencesPatch({ budget: undefined })).toEqual({ ok: true, patch: {} })
  })

  it('familySize null clears the choice', () => {
    expect(validateMealPreferencesPatch({ familySize: null })).toEqual({ ok: true, patch: { familySize: null } })
  })

  it.each([
    ['not an object', 'vegan'],
    ['an array', []],
    ['null', null],
    ['an unknown key', { diet: ['vegan'] }],
    ['an unknown restriction', { dietaryRestrictions: ['pescatarian'] }],
    ['a non-text restriction', { dietaryRestrictions: [4] }],
    ['restrictions that are not a list', { dietaryRestrictions: 'vegan' }],
    ['an empty cuisine', { cuisines: ['thai', ''] }],
    ['a non-text cuisine', { cuisines: [1] }],
    ['an over-long cuisine', { cuisines: ['x'.repeat(MAX_CUISINE_LENGTH + 1)] }],
    ['too many cuisines', { cuisines: Array.from({ length: MAX_CUISINES + 1 }, (_, i) => `c${i}`) }],
    ['family size 0', { familySize: 0 }],
    ['family size 21', { familySize: 21 }],
    ['a fractional family size', { familySize: 3.5 }],
    ['a text family size', { familySize: '4' }],
    ['an unknown budget', { budget: 'lavish' }],
  ])('refuses %s', (_name, input) => {
    const r = validateMealPreferencesPatch(input)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.length).toBeGreaterThan(0)
  })

  it('one bad field refuses the whole change and reports each problem', () => {
    const r = validateMealPreferencesPatch({ budget: 'budget', familySize: 99, cuisines: [''] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors).toHaveLength(2)
  })
})

describe('storage shape', () => {
  it('maps to snake_case keys under meal_preferences, and null clears family_size', () => {
    expect(toStoredPatch({ dietaryRestrictions: ['vegan'], cuisines: ['thai'], familySize: null, budget: 'premium' })).toEqual({
      meal_preferences: { dietary_restrictions: ['vegan'], cuisines: ['thai'], family_size: null, budget: 'premium' },
    })
    expect(toStoredPatch({ budget: 'budget' })).toEqual({ meal_preferences: { budget: 'budget' } })
  })

  it('saveMealPreferences writes nothing for an invalid change and for an empty one', async () => {
    const calls: unknown[] = []
    const repo = {
      async patchSettings(p: unknown) {
        calls.push(p)
        return { settings: { meal_preferences: { budget: 'budget' } } }
      },
    }
    await expect(saveMealPreferences(repo, { familySize: 99 })).rejects.toBeInstanceOf(MealPreferencesError)
    expect(await saveMealPreferences(repo, {})).toBeNull()
    expect(calls).toEqual([])
    expect(await saveMealPreferences(repo, { budget: 'budget' })).toMatchObject({ budget: 'budget' })
    expect(calls).toEqual([{ meal_preferences: { budget: 'budget' } }])
  })

  it('applyMealPreferencesPatch reads back like the stored result', () => {
    const next = applyMealPreferencesPatch({ ...DEFAULT_MEAL_PREFERENCES, familySize: 6 }, { familySize: null, cuisines: ['thai'] })
    expect(next).toEqual({ dietaryRestrictions: [], cuisines: ['thai'], familySize: null, budget: 'moderate' })
  })
})

describe('feeding the planner', () => {
  it('family size wins, else the member count (at least 1)', () => {
    expect(planningHouseholdSize({ familySize: 6 }, 2)).toBe(6)
    expect(planningHouseholdSize({ familySize: null }, 3)).toBe(3)
    expect(planningHouseholdSize({ familySize: null }, 0)).toBe(1)
    expect(planningHouseholdSize({ familySize: null }, NaN)).toBe(1)
  })

  it('hands the planner copies of restrictions and cuisines', () => {
    const prefs = { dietaryRestrictions: ['vegan' as const], cuisines: ['thai'] }
    const out = plannerPreferences(prefs)
    expect(out).toEqual({ dietaryRestrictions: ['vegan'], preferredCuisines: ['thai'] })
    out.dietaryRestrictions.push('keto')
    expect(prefs.dietaryRestrictions).toEqual(['vegan'])
  })

  it('the chips on offer are the web list and every restriction chip is a known restriction', () => {
    expect(DIETARY_CHOICES.map((c) => c.value)).toEqual([...DIETARY_RESTRICTIONS])
    expect(CUISINE_CHOICES).toHaveLength(10)
    expect([...BUDGET_LEVELS]).toEqual(['budget', 'moderate', 'premium'])
  })
})

describe('chip labels', () => {
  it('turns a stored cuisine into a label and back through the strict writer', () => {
    expect(cuisineLabel('middle-eastern')).toBe('Middle Eastern')
    expect(cuisineLabel('thai')).toBe('Thai')
    expect(cuisineLabel('')).toBe('')
    for (const choice of CUISINE_CHOICES) {
      const r = validateMealPreferencesPatch({ cuisines: [choice] })
      expect(r.ok).toBe(true)
      if (r.ok) expect(cuisineLabel(r.patch.cuisines![0])).toBe(choice)
    }
  })

  it('maps every restriction chip label to its stored value, and an unknown label to nothing', () => {
    for (const c of DIETARY_CHOICES) expect(restrictionOfLabel(c.label)).toBe(c.value)
    expect(restrictionOfLabel('Pescatarian')).toBeUndefined()
    expect(restrictionOfLabel('')).toBeUndefined()
  })
})

describe('the restrictions hint', () => {
  it('says it is best effort and to check labels', () => {
    expect(RESTRICTIONS_HINT).toContain('Best effort')
    expect(RESTRICTIONS_HINT).toContain('Always check labels')
    expect(RESTRICTIONS_HINT).not.toMatch(/never planned/i)
  })
})
