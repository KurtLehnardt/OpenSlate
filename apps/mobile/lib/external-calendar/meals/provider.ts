/**
 * Repeating meals on the calendar (meal planner depth P7, issue #311; design
 * docs/specs/meal-planner-depth.md 8 and 10.7).
 *
 * A repeating meal (a `meal_series` row) has no stored calendar event: one per
 * occurrence would mean generated rows (5.3, option B), and
 * `events_meal_single` forbids a recurring meal event. This read-only provider
 * shows the occurrences instead, through the seam ICS subscriptions use
 * (types.ts). For the range on screen it lists each occurrence:
 *
 * - at the category's meal time for 45 minutes (`mealEventTimes`, so a DST day
 *   is handled as a linked meal event is), titled like a meal event
 *   (`mealEventTitle` with the category's name);
 * - only while `meal_plan.add_to_calendar` is on;
 * - never in a hidden category, never on a skipped day (`seriesOccurrences`
 *   leaves skipped days out, so a day changed with "This day only", which is
 *   skipped and has its own meals row and linked event, is not listed twice);
 * - carrying the series' members as `memberIds`, so the calendar's member
 *   filter (lib/calendar-filter.ts) treats it like any event: shown for its
 *   members, and for everyone when it is for the whole family;
 * - carrying the category's swatch KEY, never a colour: a provider is not React
 *   code and cannot follow the theme, so the calendar views resolve the key with
 *   `useAppTheme()` (resolveEventColor, lib/event-colors.ts).
 *
 * It reads `households` and `meal_series` and writes nothing. Tapping an
 * occurrence opens the Meals tab at that week (`mealWeekRoute`).
 *
 * The core (`mealSeriesEvents`) is pure; the provider only reads its inputs.
 */
import type { MealSeriesRecord } from '../../db/rows'
import { householdDateKey } from '../../dates'
import { MEAL_EVENT_MINUTES, mealEventTimes, mealEventTitle, mealSlotTime, isMealSlot } from '../../meal-event-time'
import { categoriesOf, type SwatchKey } from '../../meal-plan/categories'
import { resolveMealPlanSettings } from '../../meal-plan/settings'
import { seriesOccurrences } from '../../meal-series'
import { addDays } from '../../task-schedule'
import { parseWallClock } from '../../wallclock'
import type { ExternalEvent, ExternalEventProvider } from '../types'

export const MEAL_SERIES_KIND = 'meal_series' as const

/** The household fields the provider reads. */
export interface MealSeriesHousehold {
  id: string
  timezone: string
  settings: unknown
}

export interface MealSeriesEventsInput {
  household: MealSeriesHousehold
  /** Every series of the household starting on or before the range's last day (meal_series.listRange). */
  rows: readonly MealSeriesRecord[]
  range: { start: Date; end: Date }
}

/** "Dinner, repeating meal": the source named after the event in VoiceOver labels. */
export const mealSeriesSourceName = (category: string): string => `${category}, repeating meal`

/** The eventId of an occurrence: the series id and the occurrence's day ('YYYY-MM-DD'), which the route needs. */
export const mealSeriesEventId = (seriesId: string, day: string): string => `${seriesId}:${day}`

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The day of an occurrence from its eventId, or null when it holds none. */
export function dayOfMealSeriesEventId(eventId: string): string | null {
  const day = eventId.slice(eventId.lastIndexOf(':') + 1)
  return DAY.test(day) ? day : null
}

/** The Meals tab at the week holding `day`. */
export const mealWeekRoute = (day: string): string => `/(tabs)/meals?week=${day}`

/** The route that opens a meal occurrence: the Meals tab at its week, or the Meals tab when the id holds no day. */
export function routeForMealSeriesEvent(event: Pick<ExternalEvent, 'eventId'>): string {
  const day = dayOfMealSeriesEventId(event.eventId)
  return day ? mealWeekRoute(day) : '/(tabs)/meals'
}

const MINUTE_MS = 60_000
const MEAL_MS = MEAL_EVENT_MINUTES * MINUTE_MS
const DAY_MINUTES = 24 * 60

/** Midnight UTC of a 'YYYY-MM-DD' day, plus `minutes`, in ms: the wall clock read as if it were UTC. */
function wallMs(day: string, minutes = 0): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) + minutes * MINUTE_MS
}

/** The day after `day`, without a Date string round trip. */
function nextDay(day: string): string {
  return new Date(wallMs(day) + 86_400_000).toISOString().slice(0, 10)
}

/**
 * The zone offset (wall clock minus instant, in ms) at local midnight of each day, memoised: a zone's offset on
 * a given day does not change, so scrolling the calendar back and forth looks each day up once. Null for a zone
 * the engine does not know. Cleared when it grows past MAX_OFFSET_DAYS entries.
 */
const midnightOffsets = new Map<string, number | null>()
const MAX_OFFSET_DAYS = 4096

function midnightOffset(day: string, tz: string): number | null {
  const key = `${tz}|${day}`
  const hit = midnightOffsets.get(key)
  if (hit !== undefined) return hit
  let offset: number | null
  try {
    offset = wallMs(day) - parseWallClock(`${day}T00:00:00`, tz).getTime()
  } catch {
    offset = null
  }
  if (midnightOffsets.size >= MAX_OFFSET_DAYS) midnightOffsets.clear()
  midnightOffsets.set(key, offset)
  return offset
}

/**
 * The start and end instants of a meal on `day` at `time` ('HH:mm') in `tz`: the same answer as
 * mealEventTimes + parseWallClock, with one memoised offset lookup per day instead of several Intl calls per meal.
 * When the zone's offset is the same at midnight before and after every day the meal touches, no DST change falls
 * inside it, so wall clock minus that offset is the instant and the end is 45 minutes later. Otherwise (a DST change
 * day, or a meal that runs into one) it takes the full mealEventTimes path, which resolves a skipped start and keeps
 * 45 wall-clock minutes. Throws for a zone the engine does not know.
 */
export function mealInstants(day: string, time: string, tz: string): { start: Date; end: Date } {
  const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
  const next = nextDay(day)
  const o0 = midnightOffset(day, tz)
  const o1 = midnightOffset(next, tz)
  // A meal that ends on or after midnight must also see no change on the next day.
  const o2 = minutes + MEAL_EVENT_MINUTES >= DAY_MINUTES ? midnightOffset(nextDay(next), tz) : o1
  if (o0 !== null && o0 === o1 && o1 === o2 && /^\d{2}:\d{2}$/.test(time)) {
    const start = wallMs(day, minutes) - o0
    return { start: new Date(start), end: new Date(start + MEAL_MS) }
  }
  const wall = mealEventTimes(day, time, tz)
  return { start: parseWallClock(wall.start, tz), end: parseWallClock(wall.end, tz) }
}

/**
 * The occurrences of `rows` that overlap `range`, as read-only external events,
 * sorted by start then key. Empty while "Add to calendar" is off. Pure.
 */
export function mealSeriesEvents({ household, rows, range }: MealSeriesEventsInput): ExternalEvent[] {
  const { settings, timezone: tz } = household
  if (!resolveMealPlanSettings(settings).addToCalendar) return []
  const from = householdDateKey(range.start, tz)
  const to = householdDateKey(range.end, tz)
  const rangeStart = range.start.getTime()
  const rangeEnd = range.end.getTime()
  if (!from || !to || rangeEnd <= rangeStart) return []
  // Per category, once: shown or not, its time, name and swatch.
  const categories = categoriesOf(settings)
  const byType = new Map<string, { time: string; name: string; swatch: SwatchKey }>()
  for (const c of categories) if (!c.hidden) byType.set(c.key, { time: mealSlotTime(settings, c.key), name: c.name, swatch: c.color })
  const titles = new Map<string, string>()
  const out: ExternalEvent[] = []
  // From the day before: an occurrence late in the evening can run past midnight into the range.
  for (const { series, date } of seriesOccurrences(rows, addDays(from, -1), to)) {
    const category = isMealSlot(series.meal_type) ? byType.get(series.meal_type) : undefined
    if (!category) continue
    let start: Date
    let end: Date
    try {
      ;({ start, end } = mealInstants(date, category.time, tz))
    } catch {
      continue
    }
    if (end.getTime() <= rangeStart || start.getTime() >= rangeEnd) continue
    let title = titles.get(series.id)
    if (title === undefined) {
      title = mealEventTitle(series, category.name)
      titles.set(series.id, title)
    }
    const eventId = mealSeriesEventId(series.id, date)
    out.push({
      key: `${MEAL_SERIES_KIND}:${household.id}:${eventId}:${start.toISOString()}`,
      sourceKind: MEAL_SERIES_KIND,
      sourceId: household.id,
      sourceName: mealSeriesSourceName(category.name),
      eventId,
      title,
      start,
      end,
      allDay: false,
      location: null,
      notes: null,
      color: null,
      swatch: category.swatch,
      memberIds: [...series.member_ids],
      readOnly: true,
    })
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

export interface MealSeriesProviderDeps {
  /** The household, or null before onboarding. */
  getHousehold: () => Promise<MealSeriesHousehold | null>
  /** meal_series.listRange: every series starting on or before `to`. */
  listSeries: (householdId: string, from: string, to: string) => Promise<MealSeriesRecord[]>
}

/** The provider, with the route its events open. */
export type MealSeriesProvider = ExternalEventProvider & {
  routeFor(event: ExternalEvent): string
  isActive(): Promise<boolean>
}

export function createMealSeriesProvider(deps: MealSeriesProviderDeps): MealSeriesProvider {
  return {
    kind: MEAL_SERIES_KIND,
    routeFor: routeForMealSeriesEvent,
    /**
     * Never active: its events change only when the series or the settings do, and those refresh its queries at once
     * (hooks/useLocalInvalidation.ts), so it never turns on the five-minute poll or the foreground refresh.
     */
    isActive: async () => false,
    async list(range) {
      const household = await deps.getHousehold()
      if (!household || !resolveMealPlanSettings(household.settings).addToCalendar) return []
      const from = householdDateKey(range.start, household.timezone)
      const to = householdDateKey(range.end, household.timezone)
      if (!from || !to) return []
      const rows = await deps.listSeries(household.id, addDays(from, -1), to)
      return mealSeriesEvents({ household, rows, range })
    },
  }
}
