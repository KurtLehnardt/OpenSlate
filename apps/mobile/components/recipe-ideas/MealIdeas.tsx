import React, { useEffect, useRef, useState } from 'react'
import { useRouter } from 'expo-router'
import { useIdeaSettingsActions } from '../../hooks/useIdeaSettings'
import { useSuggestions } from '../../hooks/useSuggestions'
import { createAfterDismiss } from '../../lib/after-dismiss'
import type { Leftover } from '../../lib/recipe-ideas/leftover-food'
import { planAndTell, usedUpAndTell } from '../../lib/recipe-ideas/plan-toast'
import type { Idea, IdeaDay } from '../../lib/recipe-ideas/suggestions'
import { takenText } from '../../lib/recipe-ideas/words'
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
  const { day, dinnerOn, today, ideas, empty, warnings, foodRules, planning, plan, undo, dinnerName, leftovers, planLeftover, markUsedUp, putBack } = useSuggestions(active)
  const { setEnabled, setNever, dismiss, showAgain } = useIdeaSettingsActions()
  const [open, setOpen] = useState(false)
  // Leftovers come before any recipe.
  const leftover = leftovers[0]
  const best = ideas[0]

  // Coming in waits for the finger; going away never waits.
  const [arrived, setArrived] = useState(false)
  const waiting = leftover !== undefined || best !== undefined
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
    if (day) await planAndTell({ idea, when: day.when, dinnerName, plan, undo, showToast, done: close })
  }

  const planLeft = async (left: Leftover) => {
    if (day) await planAndTell({ idea: { recipeId: left.id, title: left.mealTitle }, when: day.when, dinnerName, plan: planLeftover, undo, showToast, done: close })
  }
  const usedUp = (left: Leftover) => void usedUpAndTell({ leftover: left, markUsedUp, putBack, showToast, done: close })
  const openLeft = (left: Leftover) => router.push({ pathname: '/pantry/[id]', params: { id: left.id } })

  const notNow = (idea: Idea) => day && void dismiss(idea.recipeId, day.date, today)
  const hide = async () => {
    close()
    if (await setEnabled(false)) {
      showToast({ text: 'Suggestions are off. Turn them on in Settings, Tasks & meals, Recipe ideas.', undo: () => void setEnabled(true) })
    }
  }

  return (
    <>
      {day && waiting && arrived ? (
        <SuggestedLine
          offer={leftover ? { leftover, onUsedUp: () => usedUp(leftover) } : { idea: best!, onNotNow: () => notNow(best!) }}
          when={day.when}
          warning={warnings.length > 0}
          foodRules={foodRules}
          busy={planning}
          onOpen={() => (leftover ? openLeft(leftover) : router.push(`/recipe/${best!.recipeId}`))}
          onPlan={() => void (leftover ? planLeft(leftover) : planIt(best!))}
          onMore={() => {
            afterClose.cancel()
            setOpen(true)
          }}
        />
      ) : null}
      <IdeasSheet
        visible={open}
        when={(day ?? last.current)?.when ?? 'today'}
        ideas={ideas}
        leftovers={leftovers}
        onOpenLeftover={(left) => leave(() => openLeft(left))}
        onPlanLeftover={(left) => void planLeft(left)}
        onUsedUp={usedUp}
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
