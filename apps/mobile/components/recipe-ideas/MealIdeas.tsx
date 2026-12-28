import React, { useEffect, useRef, useState } from 'react'
import { useRouter } from 'expo-router'
import { useIdeaSettingsActions } from '../../hooks/useIdeaSettings'
import { useSuggestions } from '../../hooks/useSuggestions'
import { createAfterDismiss } from '../../lib/after-dismiss'
import { logError } from '../../lib/logger'
import type { Idea, IdeaDay } from '../../lib/recipe-ideas/suggestions'
import { notPlannedText, plannedText, takenText } from '../../lib/recipe-ideas/words'
import type { ToastMessage } from '../pantry/PantryToast'
import { IdeasSheet } from './IdeasSheet'
import { SuggestedLine } from './SuggestedLine'

interface Props {
  /** The current week is shown. */
  active: boolean
  /** A finger is on the week. The line does not move what is under it. */
  touching: { readonly current: boolean }
  showToast: (toast: ToastMessage) => void
}

/** How long to wait before looking again whether the finger is gone. */
const TOUCH_MS = 150

/** "Suggested for tonight" on the Meals tab: the line above the week, and the sheet behind "More ideas". */
export function MealIdeas({ active, touching, showToast }: Props) {
  const router = useRouter()
  const { day, dinnerOn, today, ideas, empty, warnings, foodRules, planning, plan, undo, dinnerName } = useSuggestions(active)
  const { setEnabled, setNever, dismiss, showAgain } = useIdeaSettingsActions()
  const [open, setOpen] = useState(false)
  const best = ideas[0]

  // Coming in waits for the finger; going away never waits.
  const [arrived, setArrived] = useState(false)
  const waiting = best !== undefined
  useEffect(() => {
    if (!waiting) {
      setArrived(false)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      if (touching.current) timer = setTimeout(look, TOUCH_MS)
      else setArrived(true)
    }
    look()
    return () => clearTimeout(timer)
  }, [waiting, touching])

  // Nothing is left to choose from: the dinner was planned elsewhere, which is said, or suggestions were turned off, dinner
  // was hidden, or it is 20:00 and tomorrow has a dinner. At midnight the two days are read anew, and the sheet waits.
  const last = useRef<IdeaDay | null>(null)
  if (day) last.current = day
  useEffect(() => {
    if (!open || planning || day || !dinnerOn) return
    setOpen(false)
    if (active && last.current && dinnerOn(last.current.date)) showToast({ text: takenText(dinnerName, last.current.when) })
  }, [open, planning, day, dinnerOn, active, showToast, dinnerName])

  const [afterClose] = useState(() => createAfterDismiss())
  useEffect(() => () => afterClose.cancel(), [afterClose])
  const close = () => setOpen(false)
  const leave = (go: () => void) => {
    // The sheet would cover the screen that opens.
    close()
    go()
  }

  const planIt = async (idea: Idea) => {
    if (!day) return
    const { when } = day
    try {
      const result = await plan(idea.recipeId)
      if (result.outcome === 'busy') return
      close()
      if (result.outcome === 'planned') {
        const { meal } = result
        showToast({
          text: plannedText(idea.title, when),
          undo: () => {
            undo(meal).then(
              (undone) => showToast({ text: undone ? `${idea.title} is not planned any more.` : 'This dinner was changed since, so it stays.' }),
              (err) => {
                logError('ideas', err, { op: 'undo' })
                showToast({ text: 'Could not undo. Please try again.' })
              }
            )
          },
        })
      } else {
        showToast({ text: notPlannedText(result.outcome, idea.title, dinnerName, when) })
      }
    } catch (err) {
      logError('ideas', err, { op: 'plan' })
      close()
      showToast({ text: 'Could not save the meal. Please try again.' })
    }
  }

  const notNow = (idea: Idea) => day && void dismiss(idea.recipeId, day.date, today)
  const hide = async () => {
    close()
    if (await setEnabled(false)) {
      showToast({ text: 'Suggestions are off. Turn them on in Settings, Tasks & meals, Recipe ideas.', undo: () => void setEnabled(true) })
    }
  }

  return (
    <>
      {day && best && arrived ? (
        <SuggestedLine
          idea={best}
          when={day.when}
          warning={warnings.length > 0}
          foodRules={foodRules}
          busy={planning}
          onOpen={() => router.push(`/recipe/${best.recipeId}`)}
          onPlan={() => void planIt(best)}
          onMore={() => {
            afterClose.cancel()
            setOpen(true)
          }}
          onNotNow={() => notNow(best)}
        />
      ) : null}
      <IdeasSheet
        visible={open}
        when={(day ?? last.current)?.when ?? 'today'}
        ideas={ideas}
        empty={empty}
        warnings={warnings}
        foodRules={foodRules}
        busy={planning}
        onClose={close}
        onClosed={afterClose.dismissed}
        onOpen={(idea) => leave(() => router.push(`/recipe/${idea.recipeId}`))}
        onPlan={(idea) => void planIt(idea)}
        onNotNow={notNow}
        onNever={(idea) => void setNever(idea.recipeId, true)}
        onHide={() => void hide()}
        onShowAgain={() => void showAgain()}
        onAddRecipe={() => {
          // The form is a modal, which iOS refuses to show while the sheet is still there.
          afterClose.arm(() => router.push('/recipe/new'))
          close()
        }}
        onFoodSettings={() => leave(() => router.push('/settings/meal-planning'))}
        onMake={() => leave(() => router.push('/recipe/ideas'))}
      />
    </>
  )
}
