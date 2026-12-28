/**
 * The check of a generated recipe while a person changes it in the form (app/recipe/new.tsx). Pure.
 * It reads the same lines that Save stores, and never throws.
 */
import { checkGeneratedRecipe, type RecipeCheck, type ReviewItem } from '@skylite/shared'
import { splitLines } from '../recipe-form'
import { foodSettings } from './food-settings'

export interface FormText {
  title: string
  description: string
  /** One ingredient on each line. */
  ingredients: string
  /** One step on each line. */
  instructions: string
}

/** `household` is the household's row. Without one nothing can be checked, so nothing passes. */
export function checkForm(form: FormText, household: { settings?: unknown } | null | undefined): RecipeCheck {
  if (!household) return { ok: false, problem: { code: 'failed' } }
  try {
    return checkGeneratedRecipe(
      {
        title: form.title.trim(),
        // The form's field has no lines in it for a model, but a person can press Return there.
        description: splitLines(form.description).join(' '),
        ingredients: splitLines(form.ingredients),
        steps: splitLines(form.instructions),
      },
      foodSettings(household.settings),
      { edited: true },
    )
  } catch {
    return { ok: false, problem: { code: 'failed' } }
  }
}

/**
 * What a tick stands for: exactly these things to look at. When a change adds, removes or renames one,
 * the key is another and the tick no longer counts.
 */
export const reviewKey = (review: readonly ReviewItem[]): string => JSON.stringify(review)

export type SaveDecision = 'save' | 'rejected' | 'needs_tick'

/** Whether a generated recipe may be saved: only when the check passed, and what it lists was ticked. */
export function decideSave(check: RecipeCheck, tickedKey: string | null): SaveDecision {
  if (!check.ok) return 'rejected'
  return check.mustConfirm && tickedKey !== reviewKey(check.review) ? 'needs_tick' : 'save'
}
