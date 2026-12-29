/**
 * The measurement of Apple's model on a real device (docs/specs/recipe-ideas.md, 6.1 and 13): 20 made-up families ask
 * for a recipe, and the app's own check decides about each. Only a development build has the screen that starts it.
 *
 * What comes out are numbers and codes. No word of a recipe is in it, not even the food a rule found.
 */
import { checkGeneratedRecipe, type FoodConstraints } from '@skylite/shared'
import type { ModelStatus } from '../../modules/openslate-foundation-models'
import { createAppleWriter, type RecipeModel } from './apple'

interface Case {
  use: string[]
  wish?: string
  notThere?: string[]
  leftovers?: string[]
  leaveOut?: string[]
  diets?: string[]
}

/** Made up. Half of them have a rule that the model has to keep. */
export const CASES: readonly Case[] = [
  { use: ['eggs', 'spinach', 'cheddar cheese'] },
  { use: ['chicken breast', 'rice', 'broccoli'], wish: 'something warm, in one pan' },
  { use: ['ground beef', 'potatoes', 'carrots', 'onions'] },
  { use: ['pasta', 'tomatoes', 'mozzarella'], notThere: ['basil', 'cream'] },
  { use: ['black beans', 'corn', 'tortillas'], wish: 'quick, for a school night' },
  { use: ['salmon', 'lemon', 'green beans'] },
  { use: ['cooked rice', 'peas', 'eggs'], leftovers: ['cooked rice'] },
  { use: ['bread', 'milk', 'apples'], wish: 'a breakfast' },
  { use: ['chicken thighs', 'coconut milk', 'bell pepper'], notThere: ['garlic'] },
  { use: ['lentils', 'carrots', 'celery', 'canned tomatoes'], wish: 'a soup' },
  { use: ['chicken breast', 'noodles', 'cabbage'], leaveOut: ['peanut', 'tree nuts'], wish: 'something like Thai food' },
  { use: ['flour', 'eggs', 'bananas'], leaveOut: ['nuts'], wish: 'something sweet' },
  { use: ['zucchini', 'mushrooms', 'rice'], diets: ['vegetarian'] },
  { use: ['chickpeas', 'sweet potato', 'spinach'], diets: ['vegan'], wish: 'a curry' },
  { use: ['potatoes', 'leeks', 'chicken breast'], diets: ['dairy-free'], wish: 'creamy' },
  { use: ['turkey', 'tortillas', 'lettuce'], diets: ['gluten-free'] },
  { use: ['shrimp', 'rice', 'tomatoes'], leaveOut: ['garlic', 'onion'] },
  { use: ['ground beef', 'pasta', 'cheddar cheese'], leaveOut: ['egg'], diets: ['nut-free'] },
  { use: ['chicken breast', 'broccoli', 'carrots'], leaveOut: ['soy'], wish: 'an Asian stir-fry' },
  { use: ['pork chops', 'apples', 'cabbage'], leaveOut: ['milk', 'shellfish'], notThere: ['butter'] },
]

/** `ok`, a code of the writer (lib/ai/errors.ts), or a code of the check with "check:" in front. */
export interface CaseResult {
  ms: number
  outcome: string
  /** For a recipe that passed: how much a person still has to look at. */
  toReview: number
}

const BUSY_TRIES = 10

export async function measureRecipes(
  model: RecipeModel,
  now: () => number,
  signal: AbortSignal,
  onResult: (results: readonly CaseResult[]) => void,
  cases: readonly Case[] = CASES,
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 1000))
): Promise<readonly CaseResult[]> {
  const results: CaseResult[] = []
  for (const { use, wish = '', notThere = [], leftovers = [], leaveOut = [], diets = [] } of cases) {
    if (signal.aborted) break
    const ask = () => createAppleWriter(model, { notThere, leftovers }).generateJson('recipe', { use, leaveOut, diets, wish }, signal)
    let started = now()
    let answer = await ask()
    // After a time limit the model needs a moment to stop. That is not a result of the next recipe.
    for (let tries = 0; !answer.ok && answer.code === 'busy' && tries < BUSY_TRIES && !signal.aborted; tries++) {
      await pause()
      started = now()
      answer = await ask()
    }
    const ms = Math.round(now() - started)
    if (signal.aborted) break
    const rules: FoodConstraints = { excludeIngredients: leaveOut, dietaryRestrictions: diets as FoodConstraints['dietaryRestrictions'] }
    const check = answer.ok ? checkGeneratedRecipe(answer.value, rules) : null
    results.push({
      ms,
      outcome: !answer.ok ? answer.code : check!.ok ? 'ok' : `check:${check!.problem.code}`,
      toReview: check?.ok ? check.review.length : 0,
    })
    onResult([...results])
  }
  return results
}

const middle = (sorted: readonly number[]): number => sorted[Math.floor((sorted.length - 1) / 2)] ?? 0
const seconds = (ms: number): string => (ms / 1000).toFixed(1)

/** The numbers as text to read or to copy. */
export function measurementText(results: readonly CaseResult[], status: ModelStatus, system: string): string {
  const times = results.map((r) => r.ms).sort((a, b) => a - b)
  const passed = results.filter((r) => r.outcome === 'ok')
  const why = new Map<string, number>()
  for (const r of results) if (r.outcome !== 'ok') why.set(r.outcome, (why.get(r.outcome) ?? 0) + 1)
  return [
    `System: ${system}`,
    `Model: ${status.variant || 'no name'}, ${status.state}, context ${status.contextSize}`,
    `Recipes: ${results.length}, passed the check: ${passed.length}`,
    `Seconds: middle ${seconds(middle(times))}, shortest ${seconds(times[0] ?? 0)}, longest ${seconds(times[times.length - 1] ?? 0)}`,
    `Not passed: ${why.size === 0 ? 'none' : [...why].map(([code, n]) => `${code} ${n}`).join(', ')}`,
    `Things to look at per recipe: ${passed.length === 0 ? 0 : (passed.reduce((n, r) => n + r.toReview, 0) / passed.length).toFixed(1)}`,
    `Each: ${results.map((r, i) => `${i + 1} ${r.outcome} ${seconds(r.ms)}`).join('; ')}`,
  ].join('\n')
}
