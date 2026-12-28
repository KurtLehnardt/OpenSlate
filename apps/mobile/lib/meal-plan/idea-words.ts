/**
 * The words under a dish of Plan my week (docs/specs/recipe-ideas.md 4.5 and 5.1), from the engine of the recipe ideas
 * (`suggestMeals`), asked for one recipe at a time. Pure.
 */
import { startSuggestMeals, type PlannerPantryItem, type PlannerRecipe, type PlanSlot, type RecipeUse, type Sentence, type SuggestCache, type SuggestInput } from '@skylite/shared'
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

/** What can be said of a dish by itself, whatever the other rows of the plan say. */
export interface RowWords {
  sentences: readonly Sentence[]
  repeats: string | null
  toBuy: string | null
}

/** Works out the words in small steps. Null when the engine cannot say anything about the recipe. */
export function* rowWordSteps(facts: RowFacts, cache?: SuggestCache): Generator<undefined, RowWords | null> {
  const { recipe, date, today, use, repeats } = facts
  // A day that is over has nothing to say about what is in the pantry now, or about how long ago anything was.
  const past = date < today
  const job = startSuggestMeals(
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
  )
  while (job.step()) yield
  const [idea] = job.result()!.ideas
  if (!idea) return null
  const plannedBefore = use?.upcoming.some((d) => d >= today && d < date) ?? false
  const sentences = heardSentences(idea.sentences, { history: facts.historyKnown && !past, rest: !plannedBefore && !repeats })
  return { sentences, repeats: repeats && !sentences.some((s) => s.code === 'made') ? repeats : null, toBuy: idea.toBuy }
}

/**
 * The lines under the rows of one plan, asked for in the order of the rows, because a row depends on those before it:
 * the second use of a dish did not rest, and one lettuce is used up once.
 */
export function planLines() {
  const dishes = new Set<string>()
  const useUp = new Set<string>()
  return {
    /** A dish that stands in the plan before the rows that follow. */
    dish: (recipeId: string) => void dishes.add(recipeId),
    of(recipeId: string, { sentences, repeats, toBuy }: RowWords): string[] {
      const heard = heardSentences(sentences, { history: true, rest: !dishes.has(recipeId) }).filter((s) => s.code !== 'expiring' || !useUp.has(s.text))
      for (const s of heard) if (s.code === 'expiring') useUp.add(s.text)
      return [ideaReason({ sentences: heard }), repeats ?? '', toBuy ?? ''].filter(Boolean)
    },
  }
}
