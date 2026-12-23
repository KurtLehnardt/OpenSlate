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
import { mealEventTimes, mealEventTitle, mealSlotTime, isMealSlot } from '../../meal-event-time'
import { categoriesOf, categoryName } from '../../meal-plan/categories'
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

/**
 * The occurrences of `rows` that overlap `range`, as read-only external events,
 * sorted by start then key. Empty while "Add to calendar" is off. Pure.
 */
export function mealSeriesEvents({ household, rows, range }: MealSeriesEventsInput): ExternalEvent[] {
  const { settings, timezone: tz } = household
  if (!resolveMealPlanSettings(settings).addToCalendar) return []
  const from = householdDateKey(range.start, tz)
  const to = householdDateKey(range.end, tz)
  if (!from || !to || range.end.getTime() <= range.start.getTime()) return []
  const categories = categoriesOf(settings)
  const hidden = new Set(categories.filter((c) => c.hidden).map((c) => c.key))
  const out: ExternalEvent[] = []
  // From the day before: an occurrence late in the evening can run past midnight into the range.
  for (const { series, date } of seriesOccurrences(rows, addDays(from, -1), to)) {
    if (!isMealSlot(series.meal_type) || hidden.has(series.meal_type)) continue
    let start: Date
    let end: Date
    try {
      const wall = mealEventTimes(date, mealSlotTime(settings, series.meal_type), tz)
      start = parseWallClock(wall.start, tz)
      end = parseWallClock(wall.end, tz)
    } catch {
      continue
    }
    if (end.getTime() <= range.start.getTime() || start.getTime() >= range.end.getTime()) continue
    const name = categoryName(categories, series.meal_type)
    const eventId = mealSeriesEventId(series.id, date)
    out.push({
      key: `${MEAL_SERIES_KIND}:${household.id}:${eventId}:${start.toISOString()}`,
      sourceKind: MEAL_SERIES_KIND,
      sourceId: household.id,
      sourceName: mealSeriesSourceName(name),
      eventId,
      title: mealEventTitle(series, name),
      start,
      end,
      allDay: false,
      location: null,
      notes: null,
      color: null,
      swatch: categories.find((c) => c.key === series.meal_type)?.color ?? null,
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

/** The last day listSeries is asked about when the provider only needs to know whether any series exists. */
const ANY_DAY = '9999-12-31'

export function createMealSeriesProvider(deps: MealSeriesProviderDeps): MealSeriesProvider {
  return {
    kind: MEAL_SERIES_KIND,
    routeFor: routeForMealSeriesEvent,
    /**
     * Active while "Add to calendar" is on and the household has a repeating meal. Its events change only when the
     * series or the settings do, and those refresh the calendar at once (hooks/useLocalInvalidation.ts), so it never
     * needs the poll for itself; this only keeps it from turning the poll on for a household with nothing to show.
     */
    async isActive() {
      const household = await deps.getHousehold()
      if (!household || !resolveMealPlanSettings(household.settings).addToCalendar) return false
      return (await deps.listSeries(household.id, ANY_DAY, ANY_DAY)).length > 0
    },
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
