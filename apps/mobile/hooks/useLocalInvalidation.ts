import { useEffect, useRef } from 'react'
import { useQueryClient, type InvalidateQueryFilters, type QueryClient } from '@tanstack/react-query'
import { ALL_TABLES, ICS_STATUS_TABLE, subscribe, type BusListener } from '../lib/db/bus'
import { EXTERNAL_EVENTS_KEY } from '../lib/external-calendar/refresh'

/**
 * Not a query key prefix: the token for the repeating meals provider's calendar queries
 * (['external-events', start, end, 'meal_series']) and the providers' ['external-events', 'active'] check, and
 * nothing else. A meal or settings write refreshes those at once, but never re-reads the device calendars or
 * re-expands the subscribed ones, which run on the JS thread (PR #332 review, B2).
 */
export const MEAL_CALENDAR_TOKEN = 'external-events:meal_series'

/** True for a query the meal calendar token stands for. */
export function isMealCalendarQuery(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === EXTERNAL_EVENTS_KEY && (queryKey[3] === 'meal_series' || queryKey[1] === 'active')
}

/** The invalidateQueries filter of one planned key: a prefix, or the predicate of a token. */
export function invalidationFilter(key: string): InvalidateQueryFilters {
  if (key === MEAL_CALENDAR_TOKEN) return { predicate: (query) => isMealCalendarQuery(query.queryKey) }
  return { queryKey: [key] }
}

/** Invalidates each planned key once (what the hook does after a bus flush). */
export function invalidatePlan(queryClient: QueryClient, plan: InvalidationPlan): void {
  for (const key of plan.keys) void queryClient.invalidateQueries(invalidationFilter(key))
}

/**
 * Query key prefixes that read each local table. The local successor of
 * the query-key table of the removed cloud realtime hook (same keys), with these changes:
 *   - no synced_events: external calendars are dropped locally
 *   - members: events.listRange joins member name/color, and balances and
 *     task/reward screens show members, so a member change refreshes those
 *   - task_completions / tasks also refresh the task detail screen
 *     (['task', id], ['task-completions', id] in app/task/[id].tsx)
 *   - members also refreshes 'task-completions': the task history names who
 *     marked each completion done (schema v7), removed members included
 *   - tasks also refreshes 'task-completions' and 'rewards': deleting a task
 *     nulls its completions' task_id (ON DELETE SET NULL), and reward screens
 *     show balances and what tasks are worth
 *   - notification_prefs -> 'notification-prefs' (device-local settings)
 *   - meals also refreshes 'events' / 'event': a meal can have a linked
 *     calendar event (events.meal_id, v2), which changes and is deleted
 *     (ON DELETE CASCADE) with its meal
 *   - pantry_items -> 'pantry' (v2)
 *   - meal_series -> 'meals' (v11): repeating meals show on the meal planner
 *   - meal_series and households -> MEAL_CALENDAR_TOKEN (meal planner depth
 *     P7): repeating meals show on the calendar through a read-only provider
 *     (lib/external-calendar/meals/provider.ts) that reads the series and the
 *     meal plan settings (add to calendar, meal times, hidden categories), so a
 *     skip, an edit or a settings change shows at once instead of on the
 *     five-minute poll (lib/external-calendar/refresh.ts). Only that
 *     provider's queries are refreshed, not the device or ICS ones.
 *
 * Keys in use (hooks/queries/*, app/task/[id].tsx):
 *   ['events', householdId, start, end]   ['event', id]
 *   ['events', householdId, 'countdowns', today]   (hooks/useCountdowns.ts)
 *   ['tasks', householdId, tz]            ['task', id]   ['task-completions', id]
 *   ['star-balances', householdId]
 *   ['lists', householdId]                ['list-detail', listId]
 *   ['meals', householdId, start, end]
 *   ['recipes', householdId]              ['recipe', id]
 *   ['rewards', householdId]              ['reward-redemptions', householdId]
 *   ['notification-prefs']                ['pantry', ...] (pantry screens, a later task)
 *   ['albums', ...]  ['media', ...]       (Photos screens, issue #176)
 *   ['ics-subscriptions', householdId]   ['external-events', ...]   (Calendars settings, calendar views)
 *   ['external-event', key]               (one event of a subscribed calendar, app/event/external.tsx)
 *   ['screensaver-settings']              (kv: hooks/useScreensaverSettings.ts)
 *   ['time-format']                       (kv: hooks/useTimeFormat.ts)
 *   ['external-events', start, end]       (device calendars, read live from EventKit; the kv settings choose which)
 *   ['device-calendars']                  (kv: the device calendar picker settings)
 *   ['task-time-blocks']                  (kv: hooks/useTimeBlockBounds.ts, the routine block boundaries)
 *   ['weather']                           (kv: hooks/useWeather.ts, the weather settings and the cached forecast)
 *   ['device-mode']                       (kv: hooks/useDeviceMode.ts, the shared display setting, issue #366)
 *   ['countdowns-always']                 (kv: hooks/useCountdowns.ts, "Always show countdowns", issue #248)
 *   ['calendar-display']                  (kv: hooks/useCalendarDisplay.ts, week start, dim past, shade weekends, #254)
 *   ['text-display']                      (kv: hooks/useTextDisplay.ts, text size and spacing, #255)
 *   ['keep-screen-on']                    (kv: hooks/useKeepScreenOn.ts, the wall display switch, #180)
 *   ['commands-out-loud']                 (kv: hooks/useOutLoud.ts, what Siri may say on a locked device, #562)
 *   ['today-device']                      (kv: hooks/useTodaySettings.ts, whether this device shows Today, #367)
 *   ['today-tiles']                       (kv: hooks/useTodaySettings.ts, the tiles Today shows, #256)
 *   ['recipe-ideas']                      (kv: hooks/useIdeaSettings.ts, what is suggested and what is not, #484)
 *   ['celebration-level']                 (kv: hooks/useCelebrationLevel.ts, what a finished chore gets, #525)
 */
export const LOCAL_TABLE_QUERY_KEYS: Readonly<Record<string, readonly string[]>> = {
  events: ['events', 'event'],
  tasks: ['tasks', 'task', 'task-completions', 'star-balances', 'rewards'],
  task_completions: ['tasks', 'task', 'task-completions', 'star-balances', 'rewards', 'reward-redemptions'],
  lists: ['lists', 'list-detail'],
  list_items: ['lists', 'list-detail'],
  meals: ['meals', 'events', 'event'],
  recipes: ['recipes', 'recipe', 'meals'],
  rewards: ['rewards', 'reward-redemptions'],
  reward_redemptions: ['rewards', 'reward-redemptions', 'star-balances'],
  members: ['events', 'event', 'tasks', 'task', 'task-completions', 'star-balances', 'rewards', 'reward-redemptions'],
  notification_prefs: ['notification-prefs'],
  // kv also feeds HouseholdContext (HOUSEHOLD_CONTEXT_TABLES); this key is the screensaver settings (device-local).
  kv: ['screensaver-settings', 'sleep-settings', 'time-format', 'external-events', 'device-calendars', 'task-time-blocks', 'weather', 'device-mode', 'countdowns-always', 'calendar-display', 'text-display', 'keep-screen-on', 'today-device', 'today-tiles', 'recipe-ideas', 'commands-out-loud', 'celebration-level'],
  pantry_items: ['pantry'],
  // Schema v4 member sets: read as part of events and tasks.
  event_members: ['events', 'event'],
  task_members: ['tasks', 'task'],
  // Schema v5 photos: albums show a cover and a count, so both refresh both.
  albums: ['albums', 'media'],
  media: ['albums', 'media'],
  // Schema v8 calendar subscriptions: the settings list, the events they add to the calendar, and the open one.
  ics_subscriptions: ['ics-subscriptions', 'external-events', 'external-event'],
  // Only the update status moved (a 304, an error): the settings list, not the events.
  [ICS_STATUS_TABLE]: ['ics-subscriptions'],
  // Schema v11 repeating meals: the meal planner reads them with the meals, the calendar through its meal provider.
  meal_series: ['meals', MEAL_CALENDAR_TOKEN],
  // HouseholdContext holds the household; the calendar's meal provider reads its meal plan settings itself, and the open
  // event of a subscribed calendar its time zone.
  households: [MEAL_CALENDAR_TOKEN, 'external-event'],
}

/**
 * Tables whose data lives in HouseholdContext rather than TanStack Query.
 * kv is here because HouseholdContext holds the device's current member
 * (kv current_member_id) and onboarding state (kv onboarding_complete).
 */
export const HOUSEHOLD_CONTEXT_TABLES: readonly string[] = ['households', 'members', 'kv']

export interface InvalidationPlan {
  /** Query key prefixes (or MEAL_CALENDAR_TOKEN) to invalidate, each once. */
  keys: string[]
  /** True when HouseholdContext must refetch. */
  household: boolean
}

/**
 * Pure: the invalidations a set of changed tables (as delivered by the db
 * bus, ALL_TABLES included) calls for. Unknown tables (change_log) map to
 * nothing.
 */
export function planInvalidation(tables: Iterable<string>): InvalidationPlan {
  const keys = new Set<string>()
  let household = false
  for (const table of tables) {
    if (table === ALL_TABLES) {
      for (const k of Object.values(LOCAL_TABLE_QUERY_KEYS)) k.forEach((key) => keys.add(key))
      household = true
      continue
    }
    LOCAL_TABLE_QUERY_KEYS[table]?.forEach((key) => keys.add(key))
    if (HOUSEHOLD_CONTEXT_TABLES.includes(table)) household = true
  }
  return { keys: [...keys], household }
}

export interface LocalInvalidationOptions {
  /** Called when households/members/kv changed (HouseholdContext refetch). */
  onHouseholdChange?: () => void
}

/**
 * A bus listener that gathers the tables of one synchronous bus flush and,
 * in a microtask, hands `apply` a single plan for all of them. After
 * `dispose()` a pending batch is dropped.
 */
export function createInvalidationBatcher(apply: (plan: InvalidationPlan) => void): {
  listener: BusListener
  dispose(): void
} {
  let batch: Set<string> | null = null
  let active = true
  return {
    listener: (table) => {
      if (batch) {
        batch.add(table)
        return
      }
      batch = new Set([table])
      // The bus delivers one flush synchronously; collect it, then act once.
      queueMicrotask(() => {
        const tables = batch ?? new Set<string>()
        batch = null
        if (active) apply(planInvalidation(tables))
      })
    },
    dispose: () => {
      active = false
    },
  }
}

/**
 * Subscribes to the local db bus and invalidates the TanStack Query keys that
 * read each changed table. The bus already coalesces a tick's emits; the
 * tables of one flush are gathered here and invalidated together, each key
 * once. Mount once, inside QueryClientProvider (wired in by a later task).
 */
export function useLocalInvalidation(opts: LocalInvalidationOptions = {}): void {
  const queryClient = useQueryClient()
  const onHouseholdChangeRef = useRef(opts.onHouseholdChange)

  useEffect(() => {
    onHouseholdChangeRef.current = opts.onHouseholdChange
  }, [opts.onHouseholdChange])

  useEffect(() => {
    const batcher = createInvalidationBatcher((plan) => {
      invalidatePlan(queryClient, plan)
      if (plan.household) onHouseholdChangeRef.current?.()
    })
    const unsubscribe = subscribe(batcher.listener)
    return () => {
      batcher.dispose()
      unsubscribe()
    }
  }, [queryClient])
}
