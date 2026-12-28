/**
 * Plan my week reads the engine of the recipe ideas (`suggestMeals`) for one recipe at a time:
 * for the sentences under a row (docs/specs/recipe-ideas.md 4.5 and 5.1), and to ask whether
 * the family's food settings still allow a dish. Pure.
 */
import {
  suggestMeals,
  type PlannerPantryItem,
  type PlannerRecipe,
  type PlanSlot,
  type RecipeUse,
  type Sentence,
  type SuggestCache,
  type SuggestInput,
} from '@skylite/shared'
import { ideaReason } from '../recipe-ideas/words'

/** What the meal history may be used for. */
export interface Heard {
  /** False without a history: nothing about the past is said. */
  history: boolean
  /** False when the dish is planned before the meal the text is for: "Not made for a month." would be wrong then. */
  rest: boolean
}

const HISTORY_CODES: ReadonlySet<Sentence['code']> = new Set(['made', 'rested', 'never_made', 'often'] as const)
const REST_CODES: ReadonlySet<Sentence['code']> = new Set(['rested', 'never_made'] as const)

export function heardSentences(sentences: readonly Sentence[], heard: Heard): Sentence[] {
  return sentences.filter((s) => (heard.history || !HISTORY_CODES.has(s.code)) && (heard.rest || !REST_CODES.has(s.code)))
}

/**
 * True when the food settings and the meal allow the recipe. The no-repeat window plays no part.
 * It fails closed: an error in the engine means no.
 */
export function allowedRecipe(
  recipe: PlannerRecipe,
  slot: PlanSlot,
  day: string,
  constraints: SuggestInput['constraints'],
  cache?: SuggestCache
): boolean {
  return suggestMeals({ recipes: [recipe], pantry: [], today: day, slot, constraints: { ...constraints, noRepeatDays: 0 } }, cache).ideas.length === 1
}

export interface RowFacts {
  recipe: PlannerRecipe
  date: string
  slot: PlanSlot
  today: string
  pantry: readonly PlannerPantryItem[]
  staples: readonly string[]
  /** The recipe in the meal history. Undefined: it has no meal there. */
  use?: RecipeUse
  /** False when the history could not be read. */
  historyKnown: boolean
  constraints: SuggestInput['constraints']
  cuisines?: readonly string[]
  /** The planner's words for a dish that it repeats inside the no-repeat window. */
  repeats?: string
}

/**
 * The lines under a proposed dish: the sentences of the suggestions, and what is to buy.
 * Null when the engine cannot say anything about the recipe.
 */
export function rowLines(facts: RowFacts, cache?: SuggestCache): string[] | null {
  const { recipe, date, today, use, repeats } = facts
  // A day that is over has nothing to say about what is in the pantry now, or about how long ago anything was.
  const past = date < today
  const [idea] = suggestMeals(
    {
      recipes: [recipe],
      pantry: past ? [] : facts.pantry,
      staples: past ? [] : facts.staples,
      today: past ? date : today,
      date,
      slot: facts.slot,
      // Without `upcoming`: the engine would leave out a dish that is planned, and this one is.
      history: new Map(use ? [[recipe.id, { ...use, upcoming: [] }]] : []),
      constraints: facts.constraints,
      preferredCuisines: facts.cuisines,
    },
    cache
  ).ideas
  if (!idea) return null
  const plannedBefore = use?.upcoming.some((d) => d >= today && d < date) ?? false
  const sentences = heardSentences(idea.sentences, { history: facts.historyKnown && !past, rest: !plannedBefore && !repeats })
  const why = ideaReason({ sentences })
  const repeated = repeats && !sentences.some((s) => s.code === 'made') ? repeats : ''
  return [why, repeated, idea.toBuy ?? ''].filter(Boolean)
}
