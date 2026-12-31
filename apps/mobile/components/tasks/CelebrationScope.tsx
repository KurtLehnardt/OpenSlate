/**
 * The celebrations of one screen that ticks chores (issue #525): the Tasks tab and the task screen.
 *
 * Only a tick on this device comes here: the two completion mutations report what they wrote
 * (hooks/mutations/useTaskMutations.ts). A change by sync or by Siri, an Undo and a launch write through other paths.
 *
 * A celebration shows only while this screen is in front and neither the screensaver nor the dark screen covers it;
 * when that ends, it ends too, with those that wait. An app that is only inactive (Face ID for the PIN, Control Center)
 * keeps it: the tick behind a PIN is celebrated too. An app that goes to the background clears everything. While there
 * is nothing to celebrate, nothing is mounted here and no timer runs.
 *
 * Undo runs outside this scope, so the database tells: a tick that is undone while its celebration shows ends it and
 * does not use up the day, and one that waits is decided again when its turn comes.
 *
 * The screen below is handed in as `children` and the context value never changes, so a celebration draws nothing again
 * but itself.
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useReduceMotionState } from '../../hooks/useReduceMotion'
import {
  EMPTY_STAGE,
  addCelebration,
  decideCelebration,
  nextCelebration,
  type Celebration,
  type CelebrationStage,
  type TickedChore,
} from '../../lib/chore-celebration'
import { forgetShownDay, loadCelebrationLevel, loadShownDays, saveShownDay } from '../../lib/chore-celebration-store'
import { ALL_TABLES, subscribe } from '../../lib/db/bus'
import { getDb, getRepos } from '../../lib/db/client'
import { logError } from '../../lib/logger'
import { presentation } from '../../lib/screensaver/presented'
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
  const clear = useCallback(() => {
    turn.current++
    setStage(EMPTY_STAGE)
  }, [])
  useEffect(() => clear(), [visible, resetKey, clear])
  // Not 'inactive': Face ID and Control Center leave the screen where it is.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') clear()
    })
    return () => sub.remove()
  }, [clear])

  const judge = useCallback(async (tick: TickedChore): Promise<Celebration | null> => {
    const { household, members, timezone } = now.current
    if (!household) return null
    const d = await getDb()
    const repos = await getRepos()
    return decideCelebration(tick, {
      level: () => loadCelebrationLevel(d),
      exists: async (id) => !!(await repos.taskCompletions.get(id)),
      shownDays: () => loadShownDays(d),
      tasks: (completionsSinceIso) => repos.tasks.listWithCompletions(household.id, { completionsSinceIso }),
      members,
      timezone,
    })
  }, [])

  const celebrate = useCallback(
    (tick: TickedChore) => {
      const started = turn.current
      const here = () => turn.current === started && now.current.visible
      const decide = async () => {
        if (!here()) return
        const next = await judge(tick)
        if (next && here()) setStage((s) => addCelebration(s, next))
      }
      // A celebration must never get in the way of the chore: a failure is only logged.
      decide().catch((err) => logError('celebrations', err, { op: 'decide' }))
    },
    [judge]
  )

  // What waits, for the moment the current one ends.
  const latest = useRef(stage)
  latest.current = stage
  const end = useCallback(
    (endedId: string) => {
      const started = turn.current
      const advance = async () => {
        // Those that wait are decided again: the tick may be undone, or the person no longer finished.
        const dropped = new Set<string>()
        for (const waiting of latest.current.waiting) {
          const again = await judge(waiting.tick).catch((err) => void logError('celebrations', err, { op: 'decide' }))
          if (again?.kind === 'large') break
          dropped.add(waiting.id)
        }
        if (turn.current === started) setStage((s) => nextCelebration(s, endedId, dropped))
      }
      advance().catch((err) => logError('celebrations', err, { op: 'next' }))
    },
    [judge]
  )

  // Remembered when it starts to show, so that one that was never seen is not used up.
  const current = visible ? stage.current : null
  const large = current?.kind === 'large' ? current : null
  useEffect(() => {
    if (!large) return
    getDb()
      .then((d) => saveShownDay(d, large.memberId, large.day))
      .catch((err) => logError('celebrations', err, { op: 'remember' }))
  }, [large])

  // Undone while it shows: it ends, and the day is not used up.
  useEffect(() => {
    if (!current) return
    return subscribe((table) => {
      if (table !== 'task_completions' && table !== ALL_TABLES) return
      const check = async () => {
        if (await (await getRepos()).taskCompletions.get(current.id)) return
        if (current.kind === 'large') await forgetShownDay(await getDb(), current.memberId, current.day)
        end(current.id)
      }
      check().catch((err) => logError('celebrations', err, { op: 'undone' }))
    })
  }, [current, end])

  const member = current ? members.find((m) => m.id === current.memberId) : undefined

  // Somebody who was removed meanwhile: nothing to draw, and the next one must not wait for it.
  const gone = current !== null && !member
  useEffect(() => {
    if (gone) end(current.id)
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
          onDone={() => end(current.id)}
        />
      ) : null}
    </CelebrationContext.Provider>
  )
}
