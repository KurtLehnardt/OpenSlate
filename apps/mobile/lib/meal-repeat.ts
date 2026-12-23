/**
 * Repeating meals on the Meals tab (meal planner depth P6, issue #310; design
 * docs/specs/meal-planner-depth.md 5.3, 10.1, 10.2, 10.3 and 10.5).
 *
 * What the grid, the meal sheet and the repeat editor need from meal_series
 * rows: the occurrences of each slot, the editor's value for a series (with
 * the series' effective end, never its stored end_date), the change a draft
 * makes, the words of the sheet and of its confirmations, and the "This day
 * only" / "This and future days" prompt in the shape of lib/event-edit-prompt.ts.
 *
 * Every lineage rule (who covers a day, where a member ends, which member a
 * meal's own repeat edits) is asked of lib/meal-series.ts; every write goes
 * through the meal_series repository (lib/db/repos/meal-series.ts). Nothing
 * here writes.
 *
 * PURE: no React, no database, no clock.
 */
import { dayKeyLabel } from './dates'
import { addDays, ruleDays } from './task-schedule'
import {
  describeCustomRepeat,
  sameRule,
  weekdayOf,
  type CustomRepeat,
  type RepeatFreq,
} from './event-repeat'
import type { EditPrompt } from './event-edit-prompt'
import type { MealRecord, MealSeriesRecord, RecipeRecord } from './db/rows'
import type { MealSeriesChange } from './db/repos/types'
import { MAX_MEAL_REPEAT_WEEKS } from './db/row-validator'
import { dishesOf, MAX_DISHES, mealMatchesFilter, TOO_MANY_DISHES_MESSAGE, type DishInput } from './meal-dishes'
import { mealMembersOf } from './meal-members'
import { dishViews, type DishView, type RemovalPrompt } from './meal-sheet'
import {
  buildMealRule,
  effectiveEnd,
  isEmptied,
  lineageOf,
  lineageRoot,
  nextOccurrenceAfter,
  parseMealRule,
  repeatSeriesId,
  REPEAT_SUBSET_MESSAGE,
  seriesOccurrences,
  type SeriesLike,
} from './meal-series'

// ---------------------------------------------------------------------------
// The editor (the event form's CustomRepeatEditor, trimmed for meals; 10.2)
// ---------------------------------------------------------------------------

/** The frequencies a meal offers: every day, or weekly. */
export const MEAL_REPEAT_FREQS: readonly RepeatFreq[] = ['DAILY', 'WEEKLY']

/** How a meal's repeat can end: never, or on a date (stored in end_date). No count. */
export const MEAL_REPEAT_END_KINDS = ['never', 'until'] as const

/** The largest interval of a frequency: 1 day for daily, 4 weeks for weekly. */
export const mealMaxInterval = (freq: RepeatFreq): number => (freq === 'WEEKLY' ? MAX_MEAL_REPEAT_WEEKS : 1)

/** A new repeat for a meal on `day`: every week on that weekday, never ending. */
export function defaultMealRepeat(day: string): CustomRepeat {
  return { freq: 'WEEKLY', interval: 1, byDay: [weekdayOf(day)], end: { kind: 'never' } }
}

/**
 * The editor's value for a stored rule and an end. `end` is what the family
 * sees as the last day: a series' effective end (effectiveEnd), never its
 * end_date, which can be later than a member that ends it (#322 review, N2).
 */
export function customOfRule(rule: string, end: string | null): CustomRepeat {
  const parsed = parseMealRule(rule)
  const base: CustomRepeat = parsed
    ? { freq: parsed.freq, interval: parsed.freq === 'DAILY' ? 1 : parsed.interval, byDay: parsed.freq === 'WEEKLY' ? [...parsed.byDay] : [], end: { kind: 'never' } }
    : { freq: 'WEEKLY', interval: 1, byDay: [], end: { kind: 'never' } }
  return { ...base, end: end === null ? { kind: 'never' } : { kind: 'until', date: end } }
}

/** The last day of an editor value, or null for never. */
export const endOfCustom = (custom: CustomRepeat): string | null => (custom.end.kind === 'until' ? custom.end.date : null)

/**
 * Why the editor's value cannot be saved for a repeat from `anchor` (its first
 * changed day), or null. `minEnd`: the earliest end that still shows a day, for
 * a meal's own repeat, whose first day is the meal's and always skipped
 * (firstRepeatDayAfter; #329 review, F3).
 */
export function mealRepeatValueProblem(custom: CustomRepeat, anchor: string, minEnd: string | null = null): string | null {
  if (!MEAL_REPEAT_FREQS.includes(custom.freq) || custom.end.kind === 'count') return REPEAT_SUBSET_MESSAGE
  if (!Number.isInteger(custom.interval) || custom.interval < 1 || custom.interval > mealMaxInterval(custom.freq)) return REPEAT_SUBSET_MESSAGE
  const end = endOfCustom(custom)
  if (end !== null && end < anchor) return `The repeat cannot end before ${dayKeyLabel(anchor)}.`
  if (end !== null && minEnd !== null && end < minEnd) return `End on ${dayKeyLabel(minEnd)} or later, so the meal repeats at least once.`
  return null
}

/**
 * The first day the repeat of an editor value would show after the meal's own
 * day `mealDate` (and on or after `anchor`, the member's first day), not one
 * of `skipDates` (the member's skipped days, for a change), or null when the
 * value is outside the subset. A meal's own repeat skips the meal's
 * day, so an end before this day would leave it with nothing to show.
 */
export function firstRepeatDayAfter(custom: CustomRepeat, anchor: string, mealDate: string, skipDates: readonly string[] = []): string | null {
  let rule: string
  try {
    rule = ruleOfCustom(custom, anchor)
  } catch {
    return null
  }
  const from = anchor > mealDate ? anchor : addDays(mealDate, 1)
  const skipped = new Set(skipDates)
  // Far enough to pass a run of skipped days (each skip moves the first shown day one occurrence on).
  const to = addDays(from, 7 * (MAX_MEAL_REPEAT_WEEKS + 1) * (skipped.size + 1))
  return ruleDays(rule, anchor, from, to).find((d) => !skipped.has(d)) ?? null
}

/**
 * Why a new end of `series` does nothing, or null (#329 review, F6): a later
 * member of its lineage already ends it the day before that member starts, so
 * an end on or after that start (or never) cannot make it run longer.
 */
export function endPastNextProblem(series: SeriesLike, lineage: readonly SeriesLike[], end: string | null): string | null {
  const ordered = lineageOf(lineage.some((r) => r.id === series.id) ? lineage : [...lineage, series], lineageRoot(series))
  const next = ordered[ordered.findIndex((r) => r.id === series.id) + 1]
  if (!next || (end !== null && end < next.start_date)) return null
  const last = dayKeyLabel(addDays(next.start_date, -1))
  // An emptied member is a stop: nothing of the repeat comes after it.
  if (isEmptied(next)) return `This repeat was stopped from ${dayKeyLabel(next.start_date)}, so it cannot end later than ${last}.`
  return `This repeat ends on ${last}, where a later change to it starts, so it cannot end later. Pick that day or an earlier one.`
}

/**
 * The stored rule of an editor value for a repeat whose first day is `anchor`:
 * built only through buildCustomRule (buildMealRule), with `anchor`'s weekday
 * forced into BYDAY and WKST=SU above one week. Throws outside the subset.
 */
export function ruleOfCustom(custom: CustomRepeat, anchor: string): string {
  return buildMealRule({ freq: custom.freq === 'DAILY' ? 'DAILY' : 'WEEKLY', interval: custom.interval, byDay: custom.byDay }, anchor)
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const lowerFirst = (s: string) => (s === '' ? s : s[0].toLowerCase() + s.slice(1))

/** "every week on Tue" (describeCustomRepeat, the end left out: it is said with the day label). */
export function repeatPhrase(rule: string): string {
  return lowerFirst(describeCustomRepeat({ ...customOfRule(rule, null), end: { kind: 'never' } }))
}

/** The meal sheet's line for a series: "Repeats every week on Tue", then ", until Tuesday 5 January" when it ends. */
export function repeatsText(rule: string, end: string | null): string {
  return `Repeats ${repeatPhrase(rule)}${end === null ? '' : `, until ${dayKeyLabel(end)}`}`
}

/** The cell sentence's part for a series that falls on the day (10.5): "Taco night repeats every week on Tue." */
export const repeatSentence = (title: string, rule: string): string => `${title} repeats ${repeatPhrase(rule)}.`

/** What each repeat button says to VoiceOver (10.5). */
export function repeatActionLabels(title: string, dayLabel: string) {
  return {
    skip: `Skip ${title} on ${dayLabel}`,
    edit: `Edit ${title} on ${dayLabel}`,
    stop: `Stop repeating ${title} from ${dayLabel}`,
    change: `Change how ${title} repeats`,
    stopOwn: `Stop repeating ${title}`,
    make: 'Make this meal repeat',
  }
}

/** "Skip this day" always asks first. */
export const skipDayPrompt = (title: string, dayLabel: string): RemovalPrompt => ({
  title: 'Skip this day?',
  message: `${title} will not be planned on ${dayLabel}. Its other days stay.`,
  confirm: 'Skip this day',
})

/**
 * "Stop repeating" from a day of the repeat always asks first. On the repeat's
 * first day (`firstDay`) nothing of it is left.
 */
export const stopRepeatPrompt = (title: string, dayLabel: string, firstDay: boolean): RemovalPrompt => ({
  title: 'Stop repeating?',
  message: firstDay
    ? `${title} will not be planned on ${dayLabel} or any day after it.`
    : `${title} will not be planned from ${dayLabel} on. The days before it stay.`,
  confirm: 'Stop repeating',
})

/**
 * The first day a meal's own Stop removes (#329 review, F5): the day after the
 * meal, or today when the meal is older, so past days of the repeat stay.
 */
export const ownStopDay = (mealDate: string, today: string): string => {
  const next = addDays(mealDate, 1)
  return today > next ? today : next
}

/**
 * "Stop repeating" in a meal's own sheet: the meal stays, its later days go.
 * `fromLabel`: the day the stop starts when it is not the day after the meal
 * (ownStopDay), null otherwise.
 */
export const stopOwnRepeatPrompt = (title: string, dayLabel: string, fromLabel: string | null = null): RemovalPrompt => ({
  title: 'Stop repeating?',
  message:
    fromLabel === null
      ? `${title} will not repeat after ${dayLabel}. The meal on ${dayLabel} stays.`
      : `${title} will not repeat from ${fromLabel} on. The days before it, and the meal on ${dayLabel}, stay.`,
  confirm: 'Stop repeating',
})

// ---------------------------------------------------------------------------
// The "which days" prompt (10.3), in the shape of lib/event-edit-prompt.ts
// ---------------------------------------------------------------------------

/**
 * The prompt shown when an edit or removal of a repeating meal's day is saved.
 * Modes 'this' ("This day only") and 'thisAndFollowing' ("This and future
 * days"; on the repeat's first day "All days", because the whole series
 * changes). `thisDay` false leaves out "This day only": a change to the
 * repeat itself (its days, its end, who it is for) only applies from the day on.
 * Resolve a pressed button with modeForButton (lib/event-edit-prompt.ts).
 */
export function repeatChangePrompt(action: 'save' | 'remove', o: { thisDay: boolean; firstDay: boolean }): EditPrompt & { title: string; message: string } {
  const future = o.firstDay ? 'All days' : 'This and future days'
  const modes: EditPrompt['modes'] = o.thisDay ? ['this', 'thisAndFollowing'] : ['thisAndFollowing']
  const labels = o.thisDay ? ['This day only', future] : [future]
  return {
    title: action === 'save' ? 'Change a repeating meal' : 'Remove a repeating meal',
    message: action === 'save' ? 'Which days should this change apply to?' : 'Which days should it be removed from?',
    modes,
    labels,
    alertLabels: labels,
    cancelIndex: labels.length,
    destructiveIndex: action === 'remove' ? 0 : undefined,
  }
}

// ---------------------------------------------------------------------------
// The grid
// ---------------------------------------------------------------------------

/** The slot key the Meals tab uses: "YYYY-MM-DD|dinner". */
export const slotKeyOf = (date: string, mealType: string): string => `${date}|${mealType}`

/**
 * The series that occur in each slot within [from, to], oldest first (5.3):
 * seriesOccurrences over the rows of meal_series.listRange, which skips
 * skipped days and ends each lineage member where the next one starts.
 */
export function occurrencesBySlot<S extends SeriesLike & Pick<MealSeriesRecord, 'meal_type'>>(
  rows: readonly S[],
  from: string,
  to: string
): Map<string, S[]> {
  const out = new Map<string, S[]>()
  for (const o of seriesOccurrences(rows, from, to)) {
    const key = slotKeyOf(o.date, o.series.meal_type)
    const list = out.get(key)
    if (list) list.push(o.series)
    else out.set(key, [o.series])
  }
  return out
}

type SlotSeries = DraftSeries & Pick<MealSeriesRecord, 'meal_type'>
type SlotMeal = Parameters<typeof dishViews>[0] & Pick<MealRecord, 'member_ids'>

/** One row of a slot as the grid and the meal sheet read it: the day's meal, or a series that falls on the day. */
export interface SlotRowView<S> {
  kind: 'meal' | 'series'
  id: string
  /** The series, for a series row. */
  series: S | null
  dishes: DishView[]
  memberIds: readonly string[]
  /** Shown under the grid's member filter (mealMatchesFilter). */
  shown: boolean
}

/** What a grid cell draws for a slot. */
export interface SlotView<S, M> {
  /** Every row: the meal first, then each series in the order given (oldest first, 5.3). */
  rows: SlotRowView<S>[]
  /** The dishes of the shown rows, in order; a series' dishes are marked `repeat`. */
  dishes: DishView[]
  /**
   * The avatars: the active members of the shown rows, in order, when every
   * shown row is for some members; none when any of them is for the whole family.
   */
  members: M[]
  /** One repeatSentence per shown series (10.5). */
  repeats: string[]
  /** Something is planned, but the member filter shows none of it. */
  filteredOut: boolean
}

/**
 * A slot's meal and its series' occurrences on one day, as one cell (5.3,
 * 10.1, 10.5): the meal's dishes, then each series' dishes; diet problems over
 * every linked dish of every row (dishViews); each row filtered by its own
 * members. Null for an empty slot.
 */
export function slotView<S extends SlotSeries, M extends { id: string; name: string; deleted_at?: string | null }>(input: {
  meal: SlotMeal | null | undefined
  series: readonly S[]
  recipesById: ReadonlyMap<string, Pick<RecipeRecord, 'id' | 'title' | 'ingredients' | 'tags'>>
  settings: unknown
  members: readonly M[]
  /** The grid's member filter, as effectiveSelection returns it (empty: everyone). */
  selection: readonly string[]
  activeMemberIds: readonly string[]
}): SlotView<S, M> | null {
  const rows: SlotRowView<S>[] = []
  const shownFor = (ids: readonly string[]) => mealMatchesFilter(ids, input.selection, input.activeMemberIds)
  if (input.meal) {
    const m = input.meal
    rows.push({ kind: 'meal', id: m.id, series: null, dishes: dishViews(m, input.recipesById, input.settings), memberIds: m.member_ids, shown: shownFor(m.member_ids) })
  }
  for (const s of input.series) {
    const dishes = dishViews(s, input.recipesById, input.settings).map((d) => ({ ...d, repeat: true }))
    rows.push({ kind: 'series', id: s.id, series: s, dishes, memberIds: s.member_ids, shown: shownFor(s.member_ids) })
  }
  if (rows.length === 0) return null
  const shown = rows.filter((r) => r.shown)
  const forWhom = shown.map((r) => mealMembersOf(r.memberIds, input.members))
  const members: M[] = []
  if (forWhom.length > 0 && forWhom.every((list) => list.length > 0)) {
    for (const list of forWhom) for (const m of list) if (!members.some((x) => x.id === m.id)) members.push(m)
  }
  return {
    rows,
    dishes: shown.flatMap((r) => r.dishes),
    members,
    repeats: shown.flatMap((r) => (r.series ? [repeatSentence(r.series.title, r.series.recurrence)] : [])),
    filteredOut: shown.length === 0,
  }
}

// ---------------------------------------------------------------------------
// A meal's own repeat ("make this meal repeat", 5.3)
// ---------------------------------------------------------------------------

/** A meal that repeats: the member its sheet edits, that member's lineage, its next day and its effective end. */
export interface MealOwnRepeat<S extends SeriesLike = MealSeriesRecord> {
  member: S
  lineage: S[]
  nextDate: string
  /** effectiveEnd of the member (N2): the last day the family sees, null for never. */
  end: string | null
}

/**
 * Whether meal M repeats (5.3): its derived series R = uuidv5("repeat|" + M.id)
 * exists and R's lineage still shows on a day after M's date. `rows` holds R's
 * lineage (meal_series.lineage(repeatSeriesId(M.id))). The member to edit is
 * the one that shows the next day (nextOccurrenceAfter), which is R itself
 * until R is split: editing it from M's sheet updates that series in place
 * (meal_series.update), never editFrom on M's own day, which R skips (#322
 * review, N1).
 */
export function mealOwnRepeat<S extends SeriesLike>(meal: { id: string; date: string }, rows: readonly S[]): MealOwnRepeat<S> | null {
  const root = repeatSeriesId(meal.id)
  const lineage = lineageOf(rows, root)
  if (!lineage.some((s) => s.id === root)) return null
  const next = nextOccurrenceAfter(lineage, root, meal.date)
  if (!next) return null
  return { member: next.series, lineage, nextDate: next.date, end: effectiveEnd(next.series, lineage) }
}

// ---------------------------------------------------------------------------
// Editing a repeat
// ---------------------------------------------------------------------------

/** The placeholder id of a dish added in a draft (never a stored id: those are UUIDs). */
export const NEW_DISH_PREFIX = 'draft:'
export const newDraftDishId = (n: number): string => `${NEW_DISH_PREFIX}${n}`

/** What the series edit view holds while the family edits. */
export interface SeriesDraft {
  /** In order; a dish added in the draft has a placeholder id (NEW_DISH_PREFIX). */
  dishes: { id: string; title: string; recipe_id: string | null }[]
  memberIds: string[]
  custom: CustomRepeat
}

type DraftSeries = SeriesLike & Pick<MealSeriesRecord, 'title' | 'recipe_id' | 'first_dish_id' | 'extra_dishes' | 'member_ids'>

/** The draft a series starts from: its dishes (with their ids), its members and its repeat with its effective end (N2). */
export function draftOf(series: DraftSeries, lineage: readonly SeriesLike[]): SeriesDraft {
  return {
    dishes: dishesOf(series).map((d) => ({ id: d.id, title: d.title, recipe_id: d.recipe_id })),
    memberIds: [...series.member_ids],
    custom: customOfRule(series.recurrence, effectiveEnd(series, lineage)),
  }
}

const dishKey = (dishes: readonly DishInput[]) => JSON.stringify(dishes.map((d) => [d.id ?? null, d.title, d.recipe_id ?? null]))
const memberKey = (ids: readonly string[]) => JSON.stringify([...new Set(ids)].sort())

/** A draft's change to a series, for a change that starts on `anchor`. */
export interface DraftChange {
  change: MealSeriesChange
  /** Nothing differs from the series. */
  empty: boolean
  /** Only the dishes differ, so "This day only" can apply it (editDay takes dishes only). */
  dishesOnly: boolean
}

/**
 * The MealSeriesChange a draft makes. Only what differs is sent: the dishes,
 * the members, the rule (built for `anchor`, the first day it applies to) and
 * the end, compared with the effective end the editor showed (N2), so an
 * untouched end never writes end_date. Throws the editor's problem message.
 */
export function draftChange(series: DraftSeries, lineage: readonly SeriesLike[], draft: SeriesDraft, anchor: string): DraftChange {
  const problem = mealRepeatValueProblem(draft.custom, anchor)
  if (problem) throw new Error(problem)
  const before = draftOf(series, lineage)
  const change: MealSeriesChange = {}
  if (dishKey(draft.dishes) !== dishKey(before.dishes)) {
    // A dish added in the draft has a placeholder id; the repository gives it a real one.
    change.dishes = draft.dishes.map(({ id, ...rest }) => (id && !id.startsWith(NEW_DISH_PREFIX) ? { id, ...rest } : { ...rest }))
  }
  if (memberKey(draft.memberIds) !== memberKey(before.memberIds)) change.member_ids = [...draft.memberIds]
  // A rule the editor cannot show (from a newer build) is kept as it is.
  if (parseMealRule(series.recurrence) !== null) {
    const rule = ruleOfCustom(draft.custom, anchor)
    if (!sameRule(rule, series.recurrence)) change.recurrence = rule
  }
  const end = endOfCustom(draft.custom)
  if (end !== endOfCustom(before.custom)) {
    const past = endPastNextProblem(series, lineage, end)
    if (past) throw new Error(past)
    change.end_date = end
  }
  const keys = Object.keys(change)
  return { change, empty: keys.length === 0, dishesOnly: keys.length === 1 && keys[0] === 'dishes' }
}

/** The draft with a dish appended (a placeholder id `newDraftDishId(n)`). Throws at the dish limit. */
export function addDraftDish(draft: SeriesDraft, dish: { title: string; recipe_id?: string | null }, n: number): SeriesDraft {
  if (draft.dishes.length >= MAX_DISHES) throw new Error(TOO_MANY_DISHES_MESSAGE)
  return { ...draft, dishes: [...draft.dishes, { id: newDraftDishId(n), title: dish.title, recipe_id: dish.recipe_id ?? null }] }
}

/** The draft with one dish renamed (a recipe dish keeps its link). */
export const renameDraftDish = (draft: SeriesDraft, id: string, title: string): SeriesDraft => ({
  ...draft,
  dishes: draft.dishes.map((d) => (d.id === id ? { ...d, title } : d)),
})

/** The draft with its dishes in `orderedIds` order; unchanged when the ids are not exactly its dishes. */
export function reorderDraftDishes(draft: SeriesDraft, orderedIds: readonly string[]): SeriesDraft {
  const byId = new Map(draft.dishes.map((d) => [d.id, d]))
  if (orderedIds.length !== draft.dishes.length || new Set(orderedIds).size !== orderedIds.length || !orderedIds.every((id) => byId.has(id))) return draft
  return { ...draft, dishes: orderedIds.map((id) => byId.get(id)!) }
}

/** The draft without one dish; a repeat keeps at least one (Stop repeating removes the rest). */
export const removeDraftDish = (draft: SeriesDraft, id: string): SeriesDraft =>
  draft.dishes.length <= 1 ? draft : { ...draft, dishes: draft.dishes.filter((d) => d.id !== id) }
