import { describe, expect, it } from 'vitest'
import { planMeals } from '../meal-planner'
import { FRESH, ROUND1, type DietaryCase } from './fixtures/dietary-probe-cases'

/** The review probe as regression tests: every case must agree. */
function verdict([restriction, line]: DietaryCase): { excluded: boolean; reason: string } {
  const plan = planMeals({
    recipes: [{ id: 'x', title: 'Probe dish', ingredients: ['1 onion', line], tags: [restriction, 'vegetarian', 'vegan', 'dinner'] }],
    pantry: [],
    startDate: '2026-12-21',
    endDate: '2026-12-21',
    slots: ['dinner'],
    householdSize: 4,
    seed: 1,
    constraints: { dietaryRestrictions: [restriction] },
  })
  return { excluded: plan.excluded.some((e) => e.recipeId === 'x'), reason: plan.excluded[0]?.reason ?? '' }
}

describe.each([
  ['round 1', ROUND1],
  ['round 2', FRESH],
])('dietary probe, %s', (_name, cases) => {
  it.each(cases.filter((c) => c[2] === 'X'))('%s leaves out "%s"', (restriction, line, expectation) => {
    void expectation
    expect(verdict([restriction, line, 'X']).excluded).toBe(true)
  })

  it.each(cases.filter((c) => c[2] === 'P'))('%s keeps "%s"', (restriction, line, expectation) => {
    void expectation
    const v = verdict([restriction, line, 'P'])
    expect(v.excluded, v.reason).toBe(false)
  })
})

describe('accents do not matter', () => {
  it.each([
    ['dairy-free', 'béarnaise', 'bearnaise'],
    ['dairy-free', 'Comté', 'Comte'],
    ['dairy-free', 'crème anglaise', 'creme anglaise'],
    ['dairy-free', 'chèvre', 'chevre'],
    ['dairy-free', 'Gruyère', 'Gruyere'],
    ['vegan', 'béarnaise', 'bearnaise'],
    ['nut-free', 'turrón', 'turron'],
    ['nut-free', 'praliné', 'praline'],
    ['vegetarian', 'pâté', 'pate'],
    ['vegetarian', 'consommé', 'consomme'],
    ['gluten-free', 'Bisquick', 'bisquick'],
  ])('%s: "%s" and "%s" are the same', (restriction, accented, plain) => {
    expect(verdict([restriction, `1 cup ${accented}`, 'X']).excluded).toBe(true)
    expect(verdict([restriction, `1 cup ${plain}`, 'X']).excluded).toBe(true)
  })

  it('pastry doughs called pâte are not pâté', () => {
    expect(verdict(['vegetarian', '1 batch pâte brisée', 'P']).excluded).toBe(false)
    expect(verdict(['vegetarian', '1 batch pâte à choux', 'P']).excluded).toBe(false)
  })
})

describe('halal and kosher word lists', () => {
  it('plain sausage is left out for both, qualified or not', () => {
    for (const r of ['halal', 'kosher']) {
      for (const line of ['1 lb sausage', '1 lb turkey sausage', '1 lb chicken sausage', '2 links Italian sausage']) {
        expect(verdict([r, line, 'X']).excluded, `${r}: ${line}`).toBe(true)
      }
    }
  })

  it('alcohol is left out for halal only, and vinegar and soda that name it are fine', () => {
    for (const w of ['red wine', 'mirin', 'rum', 'sake', 'bourbon', 'beer', 'vodka', 'whiskey', 'brandy']) {
      expect(verdict(['halal', `1/4 cup ${w}`, 'X']).excluded, w).toBe(true)
      expect(verdict(['kosher', `1/4 cup ${w}`, 'P']).excluded, w).toBe(false)
    }
    for (const line of ['2 tbsp red wine vinegar', '1 cup rice wine vinegar', '1 can ginger ale', '1 bottle root beer']) {
      expect(verdict(['halal', line, 'P']).excluded, line).toBe(false)
    }
  })

  it('kosher also leaves out catfish, eel and rabbit; halal does not', () => {
    for (const w of ['catfish', 'eel', 'rabbit']) {
      expect(verdict(['kosher', `1 lb ${w}`, 'X']).excluded, w).toBe(true)
      expect(verdict(['halal', `1 lb ${w}`, 'P']).excluded, w).toBe(false)
    }
  })
})

describe('foods that must NOT be blocked', () => {
  it.each([
    ['gluten-free', '1 lb spaghetti squash'],
    ['keto', '1 lb spaghetti squash'],
    ['keto', '1 cup keto bread'],
    ['keto', '4 slices keto bread'],
    ['dairy-free', '1 cup vegan cheese'],
    ['dairy-free', '1/2 cup vegan butter'],
    ['nut-free', '1 cup water chestnuts'],
    ['nut-free', '1 can sliced water chestnuts, drained'],
    ['gluten-free', '1 can ginger ale'],
    ['keto', '1 cup green beans'],
    ['keto', '1 vanilla bean'],
    ['keto', '1 cup almond flour'],
  ])('%s keeps "%s"', (restriction, line) => {
    const v = verdict([restriction, line, 'P'])
    expect(v.excluded, v.reason).toBe(false)
  })
})
