/**
 * "Ask AI to change this plan" in Plan my week (docs/specs/recipe-ideas.md, 5.6 and 8.1). Pure: which recipes are
 * offered, the request, and what an answer may change.
 *
 * The offline plan is the basis and the fallback. Nothing here changes it: `askForPlan` gives back a list of changes,
 * and that list is empty after every failure.
 *
 * The food rules are asked twice, by the engine that the planner and Swap use. Before the request, a recipe that the
 * family leaves out is not offered. After it, each recipe of the answer is checked again with the recipes and the
 * settings of that moment (`now`). A check that cannot be made is a refusal.
 *
 * No text of a model is ever shown: an answer has only weekdays, meals and aliases, and one with anything else in it
 * is thrown away (`readAnswer`). What the screen says are the fixed sentences below and the family's own titles.
 */
import {
  createAnalyzer,
  createSuggestCache,
  dayNumber,
  DEFAULT_NO_REPEAT_DAYS,
  startSuggestMeals,
  type FoodConstraints,
  type PlannedSlot,
  type PlannerRecipe,
  type PlanSlot,
  type SuggestCache,
  type SuggestInput,
  type SuggestResult,
} from '@skylite/shared'
import { aiPlaces, historyMeals, linkedOf, slotKey, weekEnd, type AiChange, type ReviewData, type ReviewState } from '../meal-plan/review'
import { checkRecipe, type Refusal } from '../recipe-ideas/food-check'
import { AI_ERRORS, type AiErrorCode } from './errors'
import type { PlanChoice, PlanRequest, PlanSource } from './payload'
import { MAX_ALIASES, readAnswer } from './schemas'
import type { RecipeWriter } from './types'

/** The plan on the screen, the recipes and the food rules, all as they are at one moment. */
export interface PlanNow {
  state: ReviewState
  data: ReviewData
  /** The stored rules with those of the visit (`rulesToApply`). */
  rules: FoodConstraints
}

/** Spreading rules that are missing would give a family without any rule. */
function assertRules(rules: FoodConstraints | null | undefined): asserts rules is FoodConstraints {
  if (typeof rules !== 'object' || rules === null) throw new Error('The food rules are missing')
}

/** What a request is made of, apart from the wish. */
export type PlanOffer = Pick<PlanSource, 'recipes' | 'fill'>

// --- before the request ----------------------------------------------------------------------------------

function* ideasOf(input: SuggestInput, cache: SuggestCache): Generator<undefined, SuggestResult['ideas']> {
  const job = startSuggestMeals(input, cache)
  while (job.step()) yield
  const { ideas, error } = job.result()!
  // Without the food rules nothing may be offered.
  if (error !== undefined) throw new Error(error)
  return ideas
}

/** The dishes of the week that AI cannot move, so another place must not get them too. */
function fixedDishes({ state, data }: PlanNow, places: readonly PlannedSlot[]): Set<string> {
  const ids = new Set<string>()
  for (const s of state.plan?.slots ?? []) if (s.recipeId && !places.includes(s)) ids.add(s.recipeId)
  for (const meal of data.existing.values()) for (const id of linkedOf(meal)) ids.add(id)
  const { startDate } = state.options
  for (const m of historyMeals(state, data)) if (m.date >= startDate && m.date <= weekEnd(startDate)) ids.add(m.recipeId)
  return ids
}

/**
 * The places to fill and at most 60 recipes: first the ones that stand in these places now, then the best others for
 * each meal in turn, as the suggestions rank them. The food rules, the meals a recipe is for, the days without a
 * repeat and "Never suggest" count as they do there. In small steps, for `runInPieces`.
 */
export function* offerSteps(now: PlanNow): Generator<undefined, PlanOffer> {
  const { state, data, rules } = now
  assertRules(rules)
  const places = aiPlaces(state, data)
  const fill = places.map((p) => ({ date: p.date, meal: p.slot }))
  const cache = data.ideaCache?.list ?? createSuggestCache()
  const today = data.today ?? state.options.startDate
  const fixed = fixedDishes(now, places)
  const current: SuggestResult['ideas'] = []
  const others: Array<SuggestResult['ideas']> = []
  for (const slot of new Set(places.map((p) => p.slot))) {
    const here = places.filter((p) => p.slot === slot)
    const date = here.find((p) => p.date >= today)?.date ?? here[0].date
    const past = date < today
    const base = { today: past ? date : today, date, slot, pantry: past ? [] : data.pantry, staples: past ? [] : data.staples }
    const inPlace = new Set(here.map((p) => p.recipeId))
    current.push(
      ...(yield* ideasOf({ ...base, recipes: data.recipes.filter((r) => inPlace.has(r.id)), constraints: { ...rules, noRepeatDays: 0 }, limit: inPlace.size }, cache))
    )
    others.push(
      yield* ideasOf(
        {
          ...base,
          recipes: data.recipes,
          constraints: { ...rules, noRepeatDays: data.noRepeatDays, excludeRecipeIds: [...fixed].sort() },
          history: data.history,
          preferredCuisines: data.preferredCuisines,
          dismissedRecipeIds: data.putAside,
          limit: MAX_ALIASES,
        },
        cache
      )
    )
  }
  const inTurn = Array.from({ length: MAX_ALIASES }, (_, i) => others.flatMap((ideas) => ideas[i] ?? [])).flat()
  const byId = new Map(data.recipes.map((r) => [r.id, r]))
  const analyzer = createAnalyzer([], data.parseCache)
  const recipes = new Map<string, PlanSource['recipes'][number]>()
  for (const idea of [...current, ...inTurn]) {
    if (recipes.size === MAX_ALIASES) break
    const recipe = byId.get(idea.recipeId)
    if (!recipe || recipes.has(recipe.id)) continue
    recipes.set(recipe.id, { id: recipe.id, title: recipe.title, mainIngredient: mainIngredient(analyzer, recipe), tags: recipe.tags, ingredientsOnHand: idea.stock?.have ?? 0 })
    yield
  }
  return { recipes: [...recipes.values()], fill }
}

function mainIngredient(analyzer: ReturnType<typeof createAnalyzer>, recipe: PlannerRecipe): string {
  const { lines, mainKey } = analyzer.analyzeRecipe(recipe)
  return lines.find((l) => l.key === mainKey)?.parsed.item ?? ''
}

// --- after the answer ------------------------------------------------------------------------------------

export interface CheckedAnswer {
  changes: AiChange[]
  /** Choices that were left out, by the reason. */
  leftOut: Readonly<Record<Refusal, number>>
}

/** Days between two dates. A date that cannot be read is far away from every other. */
const daysApart = (a: string, b: string): number => Math.abs((dayNumber(a) ?? Infinity) - (dayNumber(b) ?? 0))

/**
 * What an answer may change in the plan as it is now. A choice is dropped, and the place keeps its meal, when the
 * meal was locked, chosen, left empty or filled since, when the recipe is gone or not allowed any more, and when the
 * dish would come twice within the days without a repeat, the meals before and after this week included. With fewer
 * recipes than places nobody can ask for that, so then the dishes only have to take turns (`offered`: how many there were).
 */
export function checkChoices(choices: readonly PlanChoice[], { state, data, rules }: PlanNow, offered: { recipes: number; places: number }): CheckedAnswer {
  assertRules(rules)
  const places = new Map(aiPlaces(state, data).map((p) => [slotKey(p.date, p.slot), p]))
  const recipes = new Map(data.recipes.map((r) => [r.id, r]))
  const wanted = new Map<string, { date: string; meal: PlanSlot; recipeId: string }>()
  const leftOut: Record<Refusal, number> = { unsuitable: 0, other_meal: 0, unchecked: 0 }
  for (const choice of choices) {
    const key = slotKey(choice.date, choice.meal)
    const place = places.get(key)
    const recipe = recipes.get(choice.recipeId)
    if (!place || !recipe || place.recipeId === recipe.id) continue
    const { refused } = checkRecipe(recipe, choice.meal, choice.date, rules, data.ideaCache?.row)
    if (refused === null) wanted.set(key, choice)
    else leftOut[refused]++
  }
  if (offered.recipes >= offered.places) dropRepeats(wanted, { state, data })
  else dropSurplus(wanted, state, Math.ceil(offered.places / offered.recipes))
  return { changes: [...wanted].map(([key, { recipeId }]) => ({ key, recipeId })), leftOut }
}

/** Takes choices out, the last one first, until no dish of the answer is in the week more than `most` times. */
function dropSurplus(wanted: Map<string, { recipeId: string }>, state: ReviewState, most: number): void {
  const times = (recipeId: string) => (state.plan?.slots ?? []).filter((s) => (wanted.get(slotKey(s.date, s.slot)) ?? s).recipeId === recipeId).length
  const surplus = () => [...wanted].reverse().find(([, choice]) => times(choice.recipeId) > most)?.[0]
  for (let key = surplus(); key !== undefined; key = surplus()) wanted.delete(key)
}

/** Takes choices out until no dish of the answer is too close to the same dish. A dish that stays wins over a choice. */
function dropRepeats(wanted: Map<string, { date: string; recipeId: string }>, { state, data }: Pick<PlanNow, 'state' | 'data'>): void {
  const noRepeat = data.noRepeatDays ?? DEFAULT_NO_REPEAT_DAYS
  const existing = [
    ...[...data.existing].flatMap(([key, meal]) => (state.opened[key] ? [] : linkedOf(meal).map((recipeId) => ({ date: key.split('|')[0], recipeId })))),
    ...historyMeals(state, data),
  ]
  const clash = (a: { date: string; recipeId: string }, b: { date: string; recipeId: string | null }) => a.recipeId === b.recipeId && daysApart(a.date, b.date) < noRepeat
  const tooClose = (): string | undefined => {
    const stays = [...existing, ...(state.plan?.slots ?? []).filter((s) => !wanted.has(slotKey(s.date, s.slot)))]
    const chosen = [...wanted]
    return (
      chosen.find(([, choice]) => stays.some((s) => clash(choice, s))) ??
      // Of two choices the first one stays.
      chosen.find(([, choice], i) => chosen.slice(0, i).some(([, earlier]) => clash(choice, earlier)))
    )?.[0]
  }
  // Each round takes one out, and a meal that comes back can be too close to another choice.
  for (let key = tooClose(); key !== undefined; key = tooClose()) wanted.delete(key)
}

// --- the request -----------------------------------------------------------------------------------------

export interface PlanAiResult {
  /** Empty: the plan stays as it is. */
  changes: AiChange[]
  /** What the screen says. */
  text: string
}

export const planUnchanged = (why: string): PlanAiResult => ({ changes: [], text: `Your plan is unchanged. ${why}` })
export const NO_PARENT = 'No parent agreed, so nothing was sent.'
export const IN_BACKGROUND = 'The app went to the background, so the request was stopped, and it may still be billed.'
export const IN_BACKGROUND_BEFORE = 'The app went to the background, so nothing was sent.'
/** The guard stopped the request, and nobody tapped Cancel. */
export const CLOSED_MEANWHILE = 'AI is no longer set up on this device, so the request was stopped, and it may still be billed.'
export const SETTINGS_UNREADABLE = 'Your food settings could not be read, so nothing was sent.'
/** The settings were changed after the panel was drawn. */
export const OTHER_RECEIVER = 'Who is asked has changed in the settings, so nothing was sent.'
export const NOT_CHECKED = 'The answer could not be checked against your food settings, so it was thrown away.'
export const NOTHING_OFFERED = 'There is no recipe or no meal that AI could change, so nothing was sent.'

export const failed = (code: AiErrorCode): PlanAiResult => planUnchanged(Object.hasOwn(AI_ERRORS, code) ? AI_ERRORS[code] : AI_ERRORS.invalid_answer)

/** Why one choice was left out, and why several were. */
const LEFT_OUT: Readonly<Record<Refusal, readonly [one: string, more: string]>> = {
  unsuitable: ['it does not fit your food settings', 'they do not fit your food settings'],
  other_meal: ['the recipe is for another meal', 'the recipes are for another meal'],
  unchecked: ['it could not be checked', 'they could not be checked'],
}

/** The words for a checked answer. */
export function answerText({ changes, leftOut }: CheckedAnswer): string {
  const left = (Object.keys(LEFT_OUT) as Refusal[])
    .filter((why) => leftOut[why] > 0)
    .map((why) => (leftOut[why] === 1 ? `1 choice was left out, because ${LEFT_OUT[why][0]}.` : `${leftOut[why]} choices were left out, because ${LEFT_OUT[why][1]}.`))
    .join(' ')
  if (changes.length === 0) return planUnchanged(left || 'The AI had no other suggestion that fits.').text
  return [`${changes.length} ${changes.length === 1 ? 'meal was' : 'meals were'} changed by AI.`, left].filter(Boolean).join(' ')
}

const whenAborted = (signal: AbortSignal) =>
  new Promise<null>((resolve) => {
    if (signal.aborted) resolve(null)
    else signal.addEventListener('abort', () => resolve(null), { once: true })
  })

export interface PlanAsk {
  writer: RecipeWriter
  request: PlanRequest
  signal: AbortSignal
  /** Reads the plan, the recipes and the food settings of this moment. Called when the answer is there. When it throws, nothing is changed. */
  now: () => Promise<PlanNow>
}

/** Sends one request, once, and says what may change. Never throws. Ask for the PIN before (hooks/useAiParent.ts). */
export async function askForPlan({ writer, request, signal, now }: PlanAsk): Promise<PlanAiResult> {
  const { payload } = request
  if (signal.aborted) return failed('cancelled')
  if (payload.fill.length === 0 || payload.recipes.length === 0) return planUnchanged(NOTHING_OFFERED)
  try {
    // Cancel does not wait for a writer that does not listen to the signal.
    const result = await Promise.race([writer.generateJson('plan', payload, signal), whenAborted(signal)])
    if (signal.aborted) return failed('cancelled')
    if (!result) return failed('invalid_answer')
    if (result.ok !== true) return result.code === 'cancelled' ? planUnchanged(CLOSED_MEANWHILE) : failed(result.code)
    // The guard has read the answer strictly. This holds for every other writer too.
    const answer = readAnswer('plan', JSON.stringify(result.value), payload)
    if (!answer) return failed('invalid_answer')
    let at: PlanNow
    try {
      at = await now()
    } catch {
      return planUnchanged(NOT_CHECKED)
    }
    if (signal.aborted) return failed('cancelled')
    const checked = checkChoices(request.resolve(answer), at, { recipes: payload.recipes.length, places: payload.fill.length })
    return { changes: checked.changes, text: answerText(checked) }
  } catch {
    return failed(signal.aborted ? 'cancelled' : 'invalid_answer')
  }
}
