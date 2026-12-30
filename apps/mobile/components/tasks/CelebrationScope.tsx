/**
 * The celebrations of one screen that ticks chores (issue #525): the Tasks tab and the task screen.
 *
 * Only a tick on this device comes here: the two completion mutations report what they wrote
 * (hooks/mutations/useTaskMutations.ts). A change by sync or by Siri, an Undo and a launch write through other paths.
 *
 * A celebration shows only while this screen is in front and neither the screensaver nor the dark screen covers it;
 * when that ends, it ends too, with those that wait. An app that is only inactive (Face ID for the PIN, Control Center)
 * keeps it: the tick behind a PIN is celebrated too. While there is nothing to celebrate, nothing is mounted here and
 * no timer runs.
 *
 * The screen below is handed in as `children` and the context value never changes, so a celebration draws nothing again
 * but itself.
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useFocusEffect } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useReduceMotionState } from '../../hooks/useReduceMotion'
import {
  EMPTY_STAGE,
  addCelebration,
  celebrationKind,
  completionDay,
  finishedAllChores,
  nextCelebration,
  type CelebrationStage,
  type TickedChore,
} from '../../lib/chore-celebration'
import { loadCelebrationLevel, loadShownDays, saveShownDay } from '../../lib/chore-celebration-store'
import { getDb, getRepos } from '../../lib/db/client'
import { logError } from '../../lib/logger'
import { presentation } from '../../lib/screensaver/presented'
import { householdDayWindow } from '../../lib/taskDay'
import { ChoreCelebration } from './ChoreCelebration'

type Celebrate = (completion: TickedChore) => void

const CelebrationContext = createContext<Celebrate>(() => {})

/** What a completion mutation calls with the row it wrote. Outside a scope nothing happens. */
export const useCelebrate = (): Celebrate => useContext(CelebrationContext)

/**
 * `resetKey`: a change of what the screen shows (Tasks or Rewards) ends a celebration too.
 */
export function CelebrationScope({ children, resetKey }: { children: React.ReactNode; resetKey?: string }) {
  const { household, members, timezone } = useHousehold()
  const [focused, setFocused] = useState(false)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )
  const covered = useSyncExternalStore(presentation.subscribeOverlayUp, presentation.isOverlayUp)
  const visible = focused && !covered
  const { reduceMotion, ready } = useReduceMotionState()

  const [stage, setStage] = useState<CelebrationStage>(EMPTY_STAGE)
  // What the async decision reads when it is done: the screen may have changed meanwhile.
  const now = useRef({ visible, resetKey, household, members, timezone })
  now.current = { visible, resetKey, household, members, timezone }
  // Counts the times a celebration was ended from outside: one decided before that does not show after it.
  const turn = useRef(0)
  useEffect(() => {
    turn.current++
    setStage(EMPTY_STAGE)
  }, [visible, resetKey])

  const celebrate = useCallback((completion: TickedChore) => {
    const started = turn.current
    const here = () => turn.current === started && now.current.visible
    const decide = async () => {
      if (!here()) return
      const d = await getDb()
      const level = await loadCelebrationLevel(d)
      const { household, members, timezone } = now.current
      if (level === 'off' || !household) return
      const day = completionDay(completion, timezone)
      let finished = false
      if (level === 'all') {
        // Read after the write, with today's completions: all that a count of today needs.
        const tasks = await (await getRepos()).tasks.listWithCompletions(household.id, {
          completionsSinceIso: householdDayWindow(timezone, new Date(completion.completed_at)).startIso,
        })
        finished = finishedAllChores(tasks, members, timezone, completion)
      }
      const shown = finished && (await loadShownDays(d))[completion.member_id] === day
      const kind = celebrationKind(level, finished, shown)
      if (kind && here()) setStage((s) => addCelebration(s, { id: completion.id, kind, memberId: completion.member_id, day }))
    }
    // A celebration must never get in the way of the chore: a failure is only logged.
    decide().catch((err) => logError('celebrations', err, { op: 'decide' }))
  }, [])

  // Remembered when it starts to show, so that one that was never seen is not used up.
  const current = visible ? stage.current : null
  const large = current?.kind === 'large' ? current : null
  useEffect(() => {
    if (!large) return
    getDb()
      .then((d) => saveShownDay(d, large.memberId, large.day))
      .catch((err) => logError('celebrations', err, { op: 'remember' }))
  }, [large])

  const end = useCallback(() => setStage(nextCelebration), [])
  const member = current ? members.find((m) => m.id === current.memberId) : undefined

  // Somebody who was removed meanwhile: nothing to draw, and the next one must not wait for it.
  const gone = current !== null && !member
  useEffect(() => {
    if (gone) end()
  }, [gone, current, end])

  return (
    <CelebrationContext.Provider value={celebrate}>
      {children}
      {current && member ? (
        <ChoreCelebration
          key={current.id}
          kind={current.kind}
          name={member.name}
          color={member.color}
          avatar={member.avatar_url}
          // Still until the Reduce Motion setting has been read.
          still={reduceMotion || !ready}
          onDone={end}
        />
      ) : null}
    </CelebrationContext.Provider>
  )
}
