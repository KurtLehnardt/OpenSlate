import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import { useFocusEffect } from 'expo-router'
import { createSuggestCache, TOMORROW_MINUTE, type EmptyReason } from '@skylite/shared'
import { useHousehold } from '../contexts/HouseholdContext'
import { boardTimerDelay } from '../lib/board-clock'
import { calTrace } from '../lib/calendar-trace'
import { householdTodayKey } from '../lib/dates'
import { getRepos } from '../lib/db/client'
import type { MealRecord, PantryItemRecord } from '../lib/db/rows'
import { logError } from '../lib/logger'
import { dishesOf } from '../lib/meal-dishes'
import { occurrencesBySlot } from '../lib/meal-repeat'
import { dietProblems } from '../lib/recipe-ideas/food-check'
import * as leftoverWrites from '../lib/recipe-ideas/leftover-actions'
import { leftoversFor, type Leftover } from '../lib/recipe-ideas/leftover-food'
import { titleKey } from '../lib/recipe-ideas/leftovers'
import { runInPieces } from '../lib/recipe-ideas/pieces'
import { planIdea, undoPlanIdea, type PlanIdeaResult } from '../lib/recipe-ideas/plan-idea'
import { dismissedOn } from '../lib/recipe-ideas/store'
import {
  dayAfter,
  hasDinner,
  historyThrough,
  ideaDay,
  ideaSteps,
  ideaTime,
  nextIdeaTime,
  sameSources,
  suitableIdeas,
  type Idea,
  type IdeaDay,
  type IdeaResult,
  type IdeaSources,
  type IdeaTime,
} from '../lib/recipe-ideas/suggestions'
import { presentation } from '../lib/screensaver/presented'
import { usableZone } from '../lib/taskDay'
import { parseWallClock, toWallClock } from '../lib/wallclock'
import { useMealHistoryQuery } from './queries/useMealHistoryQuery'
import { useMealSeriesQuery } from './queries/useMealSeriesQuery'
import { useMealsQuery } from './queries/useMealsQuery'
import { usePantryQuery } from './queries/usePantryQuery'
import { useRecipesQuery } from './queries/useRecipesQuery'
import { useFoodSettings } from './useFoodSettings'
import { useIdeaSettings } from './useIdeaSettings'

// Kept for as long as the app runs, and for every screen: the parsed lines and the results of the food rules, and the
// last result, so that a screen that opens with nothing changed calculates nothing.
const cache = createSuggestCache()
let latest: IdeaResult | null = null

function readTime(timezone: string): IdeaTime {
  const now = new Date()
  return ideaTime(toWallClock(now, usableZone(now, timezone)))
}

/**
 * The household's day and part of the day, and whether the screen is in front: not on another tab or under another
 * screen, the screensaver or sleep mode, or in the background. Behind them no timer runs; back in front the time is
 * read in the same moment.
 */
function useIdeaTime(timezone: string): IdeaTime & { inFront: boolean } {
  const [state, setState] = useState(() => ({ ...readTime(timezone), inFront: false }))
  useFocusEffect(
    useCallback(() => {
      let app: AppStateStatus = AppState.currentState
      let timer: ReturnType<typeof setTimeout> | undefined
      const update = () => {
        clearTimeout(timer)
        const time = readTime(timezone)
        const inFront = app !== 'background' && !presentation.isOverlayUp()
        setState((was) => (was.inFront === inFront && was.today === time.today && was.minute === time.minute ? was : { ...time, inFront }))
        if (!inFront) return
        const now = Date.now()
        const next = parseWallClock(nextIdeaTime(time), usableZone(new Date(now), timezone)).getTime()
        timer = setTimeout(update, boardTimerDelay(next, now))
      }
      update()
      const appState = AppState.addEventListener('change', (next) => {
        app = next
        update()
      })
      const overlay = presentation.subscribeOverlayUp(update)
      return () => {
        clearTimeout(timer)
        appState.remove()
        overlay()
        setState((was) => ({ ...was, inFront: false }))
      }
    }, [timezone])
  )
  return state
}

/** How long after a plan another tap counts as the same one. */
const SETTLE_MS = 1000

const NONE: readonly string[] = []

// "Not tonight" as the last screen read it: the same list for every screen, because the sources are compared by identity.
let lastDismissed = NONE
function sharedDismissed(now: readonly string[]): readonly string[] {
  if (JSON.stringify(now) !== JSON.stringify(lastDismissed)) lastDismissed = now
  return lastDismissed
}
const NO_RECIPES: IdeaSources['recipes'] = []
const NO_LEFTOVERS: Leftover[] = []

export interface Suggestions {
  /** The dinner that is missing. Null when nothing is to be suggested: it is planned, suggestions are off or dinner is hidden. */
  day: IdeaDay | null
  /** Whether a day of the two has a dinner. Null until that is known, for a moment after midnight too. */
  dinnerOn: ((date: string) => boolean) | null
  /** The household's date. */
  today: string
  /** Up to three, the best first. Each fits the food settings as they are now. */
  ideas: Idea[]
  /** Why there are none, once that is known. */
  empty: EmptyReason | null
  /** Food settings that nobody enforces, in words. Whoever shows ideas shows these too. */
  warnings: string[]
  /** Something is left out or marked by the food settings, so the allergy sentence belongs next to the ideas. */
  foodRules: boolean
  /** The household's name for dinner. */
  dinnerName: string
  /** A dinner is being written. */
  planning: boolean
  /** Plans an idea for `day`. 'busy' for a second tap while the first is at work. Throws when it could not be saved. */
  plan: (recipeId: string) => Promise<PlanIdeaResult | { outcome: 'busy' }>
  /** Takes back what `plan` wrote. False when somebody changed that dinner since. */
  undo: (meal: MealRecord) => Promise<boolean>
  /** The leftovers for `day`, the first to go first. They are offered before any of the ideas. */
  leftovers: Leftover[]
  /** Plans leftovers for `day`, as `plan` plans a recipe. */
  planLeftover: (itemId: string) => Promise<PlanIdeaResult | { outcome: 'busy' }>
  /** "Used up": the item that was removed, null when it is gone already, 'busy' for a second tap. */
  markUsedUp: (itemId: string) => Promise<PantryItemRecord | null | 'busy'>
  /** Undo of "Used up". */
  putBack: (item: PantryItemRecord) => Promise<void>
}

/**
 * "Suggested for tonight" (docs/specs/recipe-ideas.md 5.1), the same list for every screen that shows it.
 *
 * Reads and calculates only while the screen is in front, `active` is true and a dinner is missing; and only when
 * something changed since the last result. The work runs in pieces of at most 8 ms after the screen was drawn. An idea
 * that no longer fits leaves in the same drawing in which the change arrives (suitableIdeas), before the new result.
 *
 * `tonightOnly` is for the dinner tile of Today: tomorrow's dinner is neither suggested nor calculated.
 *
 * Leftovers (docs/specs/recipe-ideas.md 3.3) need no calculation and no recipe: they are there as soon as the pantry is
 * read. They are what every screen offers first.
 */
export function useSuggestions(active = true, tonightOnly = false): Suggestions {
  const queryClient = useQueryClient()
  const { household, timezone } = useHousehold()
  const { today, minute, inFront } = useIdeaTime(timezone)
  // From 20:00 there is nothing to suggest for tonight, so Today reads no recipes.
  const recipesQuery = useRecipesQuery(!tonightOnly || minute < TOMORROW_MINUTE)
  const recipes = recipesQuery.data
  const settings = useIdeaSettings()
  const food = useFoodSettings(household?.settings)

  // Two days, read whether the screen is in front or not: a dinner planned elsewhere must not find an idea here.
  const mealsQuery = useMealsQuery(today, dayAfter(today))
  const seriesQuery = useMealSeriesQuery(today, dayAfter(today))
  const dinners = useMemo(
    () => (mealsQuery.data && seriesQuery.data ? { meals: mealsQuery.data, repeats: occurrencesBySlot(seriesQuery.data, today, dayAfter(today)) } : null),
    [mealsQuery.data, seriesQuery.data, today]
  )
  const day = useMemo(() => {
    const missing = settings?.enabled && dinners ? ideaDay({ today, minute }, food.hidden, dinners) : null
    return tonightOnly && missing?.when !== 'today' ? null : missing
  }, [settings?.enabled, dinners, today, minute, food.hidden, tonightOnly])
  const date = day?.date ?? today

  const [planning, setPlanning] = useState(false)
  // Not while a dinner is written: most likely nothing is missing afterwards.
  const looking = active && inFront && !planning && day !== null
  const wanted = looking && recipes !== undefined && recipes.length > 0
  // Without a recipe there can still be leftovers.
  const pantryQuery = usePantryQuery(looking)
  const historyQuery = useMealHistoryQuery('ideas', today, historyThrough(date, food.constraints.noRepeatDays), wanted)
  const never = settings?.never ?? NONE
  const dismissed = useMemo(() => (settings ? sharedDismissed(dismissedOn(settings.dismissed, today)) : NONE), [settings?.dismissed, today])

  const pantry = pantryQuery.data
  const history = historyQuery.data
  const reading = recipesQuery.isFetching || mealsQuery.isFetching || seriesQuery.isFetching || pantryQuery.isFetching || historyQuery.isFetching
  // Null while something is read again: a calculation would work with what is about to change. What it has parsed is kept.
  const sources = useMemo(
    (): IdeaSources | null =>
      wanted && !reading && recipes && pantry && history ? { today, minute, date, recipes, pantry, history, food, never, dismissed } : null,
    [wanted, reading, today, minute, date, recipes, pantry, history, food, never, dismissed]
  )

  const [made, setMade] = useState<IdeaResult | null>(latest)
  const run = useRef<{ sources: IdeaSources; stop: () => void } | null>(null)
  useEffect(() => {
    const stop = () => {
      run.current?.stop()
      run.current = null
    }
    if (!sources) return stop()
    if (run.current && sameSources(run.current.sources, sources)) return
    stop()
    if (latest && sameSources(latest.sources, sources)) {
      setMade(latest)
      return
    }
    const first = latest === null
    run.current = {
      sources,
      stop: runInPieces(ideaSteps(sources, cache), {
        done: (result, { work, longest, pieces, total }) => {
          calTrace('ideas', {
            first,
            recipes: sources.recipes.length,
            pantry: sources.pantry.length,
            work: Math.round(work),
            longest: Math.round(longest),
            pieces,
            ms: Math.round(total),
          })
          if (result.error !== undefined) logError('ideas', new Error(result.error))
          latest = { sources, result }
          setMade(latest)
        },
        failed: (error) => logError('ideas', error),
      }),
    }
  }, [sources])
  useEffect(() => () => run.current?.stop(), [])

  const readError = pantryQuery.error ?? historyQuery.error
  useEffect(() => {
    if (readError) logError('ideas', readError, { op: 'read' })
  }, [readError])

  // Not before the pantry is there: an idea that is kept from before must not stand where leftovers belong.
  const ideas = useMemo(
    () => (active && day && pantry ? suitableIdeas(made, { date: day.date, recipes: recipes ?? NO_RECIPES, food, never, dismissed }) : []),
    [active, made, day, pantry, recipes, food, never, dismissed]
  )
  // Leftovers that are tonight's or tomorrow's dinner already are not offered for the other of the two.
  const planned = useMemo(
    () => new Set((mealsQuery.data ?? []).filter((m) => m.meal_type === 'dinner').flatMap((m) => dishesOf(m).map((d) => titleKey(d.title)))),
    [mealsQuery.data]
  )
  const rawSettings = household?.settings
  // Not without the recipes: the warning of the dish comes from them.
  const leftovers = useMemo(
    () => (active && day && pantry && recipes ? leftoversFor({ pantry, recipes, settings: rawSettings, today, date: day.date, planned }) : NO_LEFTOVERS),
    [active, day, pantry, recipes, rawSettings, today, planned]
  )
  const answered = made !== null && sources !== null && sameSources(made.sources, sources)
  const hasLeftovers = leftovers.length > 0
  const warnings = useMemo(() => {
    if (made?.sources.food.rulesKey === food.rulesKey) return made.result.warnings.map((w) => w.message)
    // With leftovers there may be nothing to calculate, and what is not enforced is said all the same.
    return hasLeftovers ? dietProblems(food.constraints.dietaryRestrictions, food.constraints.excludeIngredients) : []
  }, [made, food, hasLeftovers])

  const [removing, setRemoving] = useState(false)
  const busy = useRef(false)
  // By the clock that only runs forward: the time of day can be set back.
  const changedAt = useRef(-Infinity)
  // One change at a time, and none right after it: once a dinner is planned or leftovers are used up, the next idea
  // takes their place, under the same finger.
  const once = useCallback(async <T,>(run: () => Promise<T>): Promise<T | 'busy'> => {
    if (busy.current || performance.now() - changedAt.current < SETTLE_MS) return 'busy'
    busy.current = true
    try {
      return await run()
    } finally {
      busy.current = false
      changedAt.current = performance.now()
    }
  }, [])

  const householdId = household?.id
  const plannedDate = day?.date
  const writeDinner = useCallback(
    async (write: (at: { date: string; today: string }) => Promise<PlanIdeaResult>): Promise<PlanIdeaResult | { outcome: 'busy' }> => {
      if (plannedDate === undefined) return { outcome: 'busy' }
      const result = await once(async () => {
        setPlanning(true)
        try {
          const result = await write({ date: plannedDate, today: householdTodayKey(timezone) })
          // Waits until the screen has read the new dinner, so that no third tap meets the old idea.
          await queryClient.invalidateQueries({ queryKey: ['meals', householdId] })
          if (result.outcome === 'gone' || result.outcome === 'unsuitable' || result.outcome === 'other_meal') await queryClient.invalidateQueries({ queryKey: ['recipes', householdId] })
          if (result.outcome === 'used_up' || result.outcome === 'past_date') await queryClient.invalidateQueries({ queryKey: ['pantry', householdId] })
          return result
        } finally {
          setPlanning(false)
        }
      })
      return result === 'busy' ? { outcome: 'busy' } : result
    },
    [plannedDate, timezone, queryClient, householdId, once]
  )
  const plan = useCallback((recipeId: string) => writeDinner(async (at) => planIdea(await getRepos(), { recipeId, ...at })), [writeDinner])
  const planLeftover = useCallback((itemId: string) => writeDinner(async (at) => leftoverWrites.planLeftover(await getRepos(), { itemId, ...at })), [writeDinner])
  const markUsedUp = useCallback(
    (itemId: string) =>
      once(async () => {
        // Not `planning`: that stops the reading, and the pantry is read again here.
        setRemoving(true)
        try {
          const removed = await leftoverWrites.markUsedUp(await getRepos(), itemId)
          await queryClient.invalidateQueries({ queryKey: ['pantry', householdId] })
          return removed
        } finally {
          setRemoving(false)
        }
      }),
    [once, queryClient, householdId]
  )
  const putBack = useCallback(
    async (item: PantryItemRecord) => {
      await leftoverWrites.putBackLeftover(await getRepos(), item)
      await queryClient.invalidateQueries({ queryKey: ['pantry', householdId] })
    },
    [queryClient, householdId]
  )
  const undo = useCallback(
    async (meal: MealRecord) => {
      const undone = await undoPlanIdea(await getRepos(), meal)
      await queryClient.invalidateQueries({ queryKey: ['meals', householdId] })
      return undone
    },
    [queryClient, householdId]
  )

  const dinnerOn = useMemo(() => dinners && ((on: string) => hasDinner(dinners, on)), [dinners])

  const { constraints } = food
  return {
    day: active ? day : null,
    dinnerOn,
    today,
    ideas,
    empty: recipes?.length === 0 ? 'no_recipes' : answered ? made.result.empty : null,
    warnings,
    foodRules: constraints.excludeIngredients!.length + constraints.dietaryRestrictions!.length + constraints.includeTags!.length + constraints.excludeTags!.length > 0,
    dinnerName: food.dinnerName,
    planning: planning || removing,
    plan,
    undo,
    leftovers,
    planLeftover,
    markUsedUp,
    putBack,
  }
}
