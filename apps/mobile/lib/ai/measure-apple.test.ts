/** The measurement on a device: it counts, and no word of a recipe or of a family's rules is in what it gives. */
import { describe, expect, it } from 'vitest'
import type { ModelOutcome, ModelStatus } from '../../modules/openslate-foundation-models'
import type { RecipeModel } from './apple'
import { CASES, measurementText, measureRecipes } from './measure-apple'

const STATUS: ModelStatus = { state: 'available', language: true, contextSize: 4096, variant: 'AFM 3 Core' }
const recipe = (item: string): ModelOutcome => ({
  json: JSON.stringify({
    title: 'Marker dish',
    description: 'Marker text.',
    servings: 2,
    ingredients: [
      { amount: '2', unit: '', item: 'eggs' },
      { amount: '1', unit: 'cup', item },
    ],
    steps: ['Beat the eggs.', 'Heat a pan.', 'Cook the eggs for 3 minutes.', 'Serve.'],
    end: 'end',
  }),
})
const FAMILIES = [
  { use: ['eggs'] },
  { use: ['eggs'], leaveOut: ['peanut'] },
  { use: ['eggs'] },
]
function model(answers: ModelOutcome[]): RecipeModel {
  let n = 0
  return { writeRecipeAsync: async () => answers[n++], cancelAsync: async () => undefined }
}
function clock() {
  let t = 0
  return () => (t += 1000)
}

describe('the measurement', () => {
  it('has 20 made-up families, and half of them have a rule', () => {
    expect(CASES).toHaveLength(20)
    expect(CASES.filter((c) => c.leaveOut || c.diets)).toHaveLength(10)
  })

  it('counts what passes the check, and names the reason for the rest', async () => {
    const seen: number[] = []
    const results = await measureRecipes(model([recipe('spinach'), recipe('peanuts'), { failure: 'refused' }]), clock(), new AbortController().signal, (r) => seen.push(r.length), FAMILIES)
    expect(results.map((r) => r.outcome)).toEqual(['ok', 'check:left_out', 'refused'])
    expect(results.map((r) => r.ms)).toEqual([1000, 1000, 1000])
    expect(seen).toEqual([1, 2, 3])
    const text = measurementText(results, STATUS, 'iOS 27.1')
    expect(text).toContain('Recipes: 3, passed the check: 1')
    expect(text).toContain('Not passed: check:left_out 1, refused 1')
    expect(text).not.toMatch(/marker|egg|spinach|peanut/i)
  })

  it('waits for a model that is still stopping, and gives up after a while', async () => {
    let waited = 0
    const pause = async () => void waited++
    const busy: ModelOutcome = { failure: 'busy' }
    const one = [FAMILIES[0]!]
    const results = await measureRecipes(model([busy, busy, recipe('spinach')]), clock(), new AbortController().signal, () => undefined, one, pause)
    expect(results).toMatchObject([{ outcome: 'ok', ms: 1000 }])
    expect(waited).toBe(2)
    expect(await measureRecipes(model(Array(20).fill(busy)), clock(), new AbortController().signal, () => undefined, one, pause)).toMatchObject([{ outcome: 'busy' }])
  })

  it('stops when the person leaves, and an empty result is still a text', async () => {
    const stop = new AbortController()
    const results = await measureRecipes(model([recipe('spinach'), recipe('spinach')]), clock(), stop.signal, () => stop.abort(), FAMILIES)
    expect(results).toHaveLength(1)
    expect(measurementText([], STATUS, 'iOS 27.1')).toContain('Recipes: 0, passed the check: 0')
  })
})
