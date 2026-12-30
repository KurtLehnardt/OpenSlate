/**
 * What "Plan it" says and offers to take back, the same on Meals and on Today (docs/specs/recipe-ideas.md 5.1). The
 * screen passes `plan` and `undo` of useSuggestions and its own toast.
 */
import type { MealRecord, PantryItemRecord } from '../db/rows'
import { logError } from '../logger'
import type { SavedLeftovers } from './leftover-actions'
import { dishOf, savedText } from './leftovers'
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

export interface SavedAndTell {
  saved: SavedLeftovers
  today: string
  /** False when the item was changed since. */
  takeBack: (saved: SavedLeftovers) => Promise<boolean>
  showToast: (toast: { text: string; undo?: () => void }) => void
}

/** After "Save leftovers": the date that was stored, with Undo. */
export function savedAndTell({ saved, today, takeBack, showToast }: SavedAndTell): void {
  const { item, before } = saved
  const dish = dishOf(item.name)
  let undoing = false
  showToast({
    text: savedText(dish, item.expires_on!, today),
    undo: () => {
      if (undoing) return
      undoing = true
      takeBack(saved).then(
        (undone) => showToast({ text: !undone ? 'It was changed since, so it stays.' : before ? `${before.name} is as before.` : `${dish} is not saved.` }),
        (err) => {
          logError('ideas', err, { op: 'undo-save' })
          showToast({ text: 'Could not undo. Please try again.' })
        }
      )
    },
  })
}

export interface UsedUpAndTell {
  leftover: { id: string; dish: string }
  /** Resolves the item that was removed, null when there is none any more, 'busy' for a second tap. */
  markUsedUp: (id: string) => Promise<PantryItemRecord | null | 'busy'>
  putBack: (item: PantryItemRecord) => Promise<void>
  showToast: (toast: { text: string; undo?: () => void }) => void
  /** Called before the toast, unless another change is at work: a sheet closes here. */
  done?: () => void
}

/** "Used up" on leftovers, the same on Meals, on Today and on "What can I make?", with its Undo. */
export async function usedUpAndTell({ leftover, markUsedUp, putBack, showToast, done }: UsedUpAndTell): Promise<void> {
  try {
    const removed = await markUsedUp(leftover.id)
    if (removed === 'busy') return
    done?.()
    if (!removed) {
      showToast({ text: notPlannedText('used_up', leftover.dish, '', 'today') })
      return
    }
    let undoing = false
    showToast({
      text: `${leftover.dish} is used up.`,
      undo: () => {
        if (undoing) return
        undoing = true
        putBack(removed).then(
          () => showToast({ text: `${leftover.dish} is back.` }),
          (err) => {
            logError('ideas', err, { op: 'put-back' })
            showToast({ text: 'Could not undo. Please try again.' })
          }
        )
      },
    })
  } catch (err) {
    logError('ideas', err, { op: 'use-up' })
    done?.()
    showToast({ text: 'Could not remove the leftovers. Please try again.' })
  }
}
