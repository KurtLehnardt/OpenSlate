/**
 * What "Plan it" says and offers to take back, the same on Meals and on Today (docs/specs/recipe-ideas.md 5.1). The
 * screen passes `plan` and `undo` of useSuggestions and its own toast.
 */
import type { MealRecord } from '../db/rows'
import { logError } from '../logger'
import type { PlanIdeaResult } from './plan-idea'
import type { IdeaDay } from './suggestions'
import { notPlannedText, plannedText } from './words'

export interface PlanAndTell {
  idea: { recipeId: string; title: string }
  when: IdeaDay['when']
  dinnerName: string
  plan: (recipeId: string) => Promise<PlanIdeaResult | { outcome: 'busy' }>
  undo: (meal: MealRecord) => Promise<boolean>
  showToast: (toast: { text: string; undo?: () => void }) => void
  /** Called before the toast, unless another plan is at work: a sheet closes here. */
  done?: () => void
}

export async function planAndTell({ idea, when, dinnerName, plan, undo, showToast, done }: PlanAndTell): Promise<void> {
  try {
    const result = await plan(idea.recipeId)
    if (result.outcome === 'busy') return
    done?.()
    if (result.outcome !== 'planned') {
      showToast({ text: notPlannedText(result.outcome, idea.title, dinnerName, when) })
      return
    }
    const { meal } = result
    // The second tap of a double tap would find nothing to take back, and say that the dinner stays.
    let undoing = false
    showToast({
      text: plannedText(idea.title, when),
      undo: () => {
        if (undoing) return
        undoing = true
        undo(meal).then(
          (undone) => showToast({ text: undone ? `${idea.title} is not planned any more.` : 'This dinner was changed since, so it stays.' }),
          (err) => {
            logError('ideas', err, { op: 'undo' })
            showToast({ text: 'Could not undo. Please try again.' })
          }
        )
      },
    })
  } catch (err) {
    logError('ideas', err, { op: 'plan' })
    done?.()
    showToast({ text: 'Could not save the meal. Please try again.' })
  }
}
