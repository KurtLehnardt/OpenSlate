/**
 * One request for a new recipe, from the PIN to the review form (docs/specs/recipe-ideas.md 5.5, 7 and
 * 8.1). Nothing is stored here: what comes back is a draft for the form, and only Save stores it.
 *
 * Only hooks/useNewRecipe.ts calls this, for Apple's model on this device or a provider with the family's own key.
 * lib/recipe-ideas/not-reachable.test.ts proves it for every route.
 */
import { checkGeneratedRecipe, type FoodConstraints, type RecipeProblem } from '@skylite/shared'
import type { AiErrorCode } from '../ai/errors'
import type { RecipeAnswer, RecipePayload, Result, WriterId } from '../ai/types'
import { draftFromGenerated, type ImportDraft } from '../recipe-import/review'
import type { AiAccess } from './ai-access'

/** The one task of a RecipeWriter (lib/ai/types.ts) that is used here. */
export interface RecipeOnlyWriter {
  readonly id: WriterId
  generateJson(task: 'recipe', input: RecipePayload, signal: AbortSignal): Promise<Result<RecipeAnswer>>
}

export type NewRecipeResult =
  /** The check let it through. Hand the draft to the form with `setPendingDraft`. */
  | { kind: 'review'; draft: ImportDraft }
  /** The check threw it away. Nobody sees the recipe: `thrownAwayText(problem)` says why. */
  | { kind: 'rejected'; problem: RecipeProblem }
  /** No usable answer. `message` is the writer's fixed sentence. */
  | { kind: 'failed'; code: AiErrorCode; message: string }
  /** No parent agreed. No request was made. */
  | { kind: 'denied' }
  /** A shared display without a PIN. No request was made: show NO_PIN_TITLE and NO_PIN_TEXT (ai-access.ts). */
  | { kind: 'no_pin' }
  | { kind: 'cancelled' }

export interface NewRecipeRequest {
  writer: RecipeOnlyWriter
  payload: RecipePayload
  /** What somebody said they don't have. The writer hears of it on its own way; this is for the form. */
  missing?: readonly string[]
  /** `requireAiAccess` with the current member. It is asked for every request. */
  access: () => Promise<AiAccess>
  /** Reads the family's food settings (`rulesForCheck`). Called when the answer is there, so a change made meanwhile counts. When it throws, the recipe is rejected. */
  rules: () => Promise<FoodConstraints>
  signal: AbortSignal
}

const UNEXPECTED: NewRecipeResult = { kind: 'failed', code: 'provider_problem', message: 'The recipe could not be written, so try again later.' }

/** Never throws, and never asks the model a second time by itself. */
export async function writeNewRecipe({ writer, payload, missing = [], access, rules, signal }: NewRecipeRequest): Promise<NewRecipeResult> {
  try {
    if (signal.aborted) return { kind: 'cancelled' }
    const allowed = await access()
    if (allowed !== 'allowed') return { kind: allowed === 'no_pin' ? 'no_pin' : 'denied' }
    // The person can have closed the screen while the PIN pad was open.
    if (signal.aborted) return { kind: 'cancelled' }
    const answer = await writer.generateJson('recipe', payload, signal)
    // An answer that comes after "Cancel" is thrown away unread.
    if (signal.aborted) return { kind: 'cancelled' }
    if (answer.ok !== true) return answer.code === 'cancelled' ? { kind: 'cancelled' } : { kind: 'failed', code: answer.code, message: answer.message }
    let constraints: FoodConstraints
    try {
      constraints = await rules()
    } catch {
      return { kind: 'rejected', problem: { code: 'failed' } }
    }
    if (signal.aborted) return { kind: 'cancelled' }
    const check = checkGeneratedRecipe(answer.value, constraints)
    return check.ok ? { kind: 'review', draft: draftFromGenerated(check, missing) } : { kind: 'rejected', problem: check.problem }
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : UNEXPECTED
  }
}
