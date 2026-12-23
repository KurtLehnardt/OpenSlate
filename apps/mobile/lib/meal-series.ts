/**
 * Repeating meals (meal planner depth P2, issue #306; design
 * docs/specs/meal-planner-depth.md 5.3, 5.6 and 7.6).
 *
 * PURE: no database, no clock, no random ids. The meal_series repository
 * (lib/db/repos/meal-series.ts) reads rows, asks these functions what to write,
 * and writes it; the grid, the shopping list, Plan my week and the calendar
 * source expand series through `seriesOccurrences`.
 *
 * - The rule: an 'RRULE:' line in the subset of 5.3 (daily, or weekly every 1
 *   to 4 weeks on chosen weekdays with WKST=SU above one week), built only
 *   through buildCustomRule, always holding the start date's weekday.
 * - Expansion: `ruleDays` of lib/task-schedule.ts, the helper tasks use, so a
 *   task and a meal with the same rule fall on the same days.
 * - Lineage: `split_from` names the lineage's root (NULL on the root). A member
 *   ends on the earlier of its own end_date and the day before the next live
 *   member of its lineage, ordered by (start_date, id), whether or not the root
 *   is still live. At most one member covers a day.
 * - Derived ids: uuidv5 pinned to the byte (5.3), so two devices doing the same
 *   split or the same "make this meal repeat" write the same row.
 */
import { sha1 } from '@noble/hashes/legacy'
import { utf8ToBytes } from '@noble/hashes/utils'
import { buildCustomRule, WEEKDAY_CODES, weekdayOf, type WeekdayCode } from './event-repeat'
import { addDays, ruleDays } from './task-schedule'
import { MAX_MEAL_REPEAT_WEEKS, MAX_SKIP_DATES, mealRepeatProblem } from './db/row-validator'
import type { MealSeriesRecord } from './db/rows'

// ---------------------------------------------------------------------------
// uuidv5 (RFC 4122 version 5), pinned to the byte
// ---------------------------------------------------------------------------

/** The OpenSlate namespace of every derived id. Fixed in 5.3; never change it. */
export const OPENSLATE_NAMESPACE = '3b5b670f-c470-4398-8ff3-d9ff6549c6da'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * RFC 4122 version 5: SHA-1 of the 16 namespace bytes followed by the UTF-8
 * bytes of `name`; the first 16 bytes of the digest, the high nibble of byte 6
 * set to 5 and the two high bits of byte 8 set to 10; lowercase 8-4-4-4-12.
 */
export function uuidv5(name: string, namespace: string = OPENSLATE_NAMESPACE): string {
  if (!UUID.test(namespace)) throw new Error('uuidv5 needs a namespace written as a UUID')
  const hex = namespace.replace(/-/g, '')
  const ns = new Uint8Array(16)
  for (let i = 0; i < 16; i++) ns[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  const nameBytes = utf8ToBytes(name)
  const input = new Uint8Array(16 + nameBytes.length)
  input.set(ns, 0)
  input.set(nameBytes, 16)
  const b = sha1(input).slice(0, 16)
  b[6] = (b[6] & 0x0f) | 0x50
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** The member split off on `day` in the lineage of `rootId`, whichever member was split. */
export const splitSeriesId = (rootId: string, day: string): string => uuidv5(`split|${rootId}|${day}`)

/** The series made from meal `mealId` ("make this meal repeat"); always a root. */
export const repeatSeriesId = (mealId: string): string => uuidv5(`repeat|${mealId}`)

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

/** What the repeat editor offers a meal: every day, or every 1 to 4 weeks on chosen weekdays. */
export interface MealRepeat {
  freq: 'DAILY' | 'WEEKLY'
  /** Weeks between repeats for WEEKLY (1 to 4); ignored for DAILY. */
  interval: number
  /** WEEKLY only; the start date's weekday is always added. */
  byDay: readonly WeekdayCode[]
}

export const REPEAT_SUBSET_MESSAGE = `A meal can repeat every day, or every 1 to ${MAX_MEAL_REPEAT_WEEKS} weeks on chosen weekdays.`

/** Why `rule` is not a rule a series starting on `startDate` may hold (5.3), or null. */
export function mealRuleProblem(rule: unknown, startDate: unknown): string | null {
  return mealRepeatProblem(rule, startDate)
}

/**
 * The stored rule for `repeat` on a series starting on `startDate`, built
 * through buildCustomRule with the start weekday forced into BYDAY. Throws
 * REPEAT_SUBSET_MESSAGE for anything outside the subset.
 */
export function buildMealRule(repeat: MealRepeat, startDate: string): string {
  if (repeat.freq === 'DAILY') {
    const rule = buildCustomRule({ freq: 'DAILY', interval: 1, byDay: [], end: { kind: 'never' } })
    if (mealRuleProblem(rule, startDate)) throw new Error(REPEAT_SUBSET_MESSAGE)
    return rule
  }
  const interval = repeat.interval
  if (repeat.freq !== 'WEEKLY' || !Number.isInteger(interval) || interval < 1 || interval > MAX_MEAL_REPEAT_WEEKS) {
    throw new Error(REPEAT_SUBSET_MESSAGE)
  }
  if (!repeat.byDay.every((d) => (WEEKDAY_CODES as readonly string[]).includes(d))) throw new Error(REPEAT_SUBSET_MESSAGE)
  const rule = buildCustomRule({
    freq: 'WEEKLY',
    interval,
    byDay: [...new Set([...repeat.byDay, weekdayOf(startDate)])],
    end: { kind: 'never' },
  })
  if (mealRuleProblem(rule, startDate)) throw new Error(REPEAT_SUBSET_MESSAGE)
  return rule
}

/** The editor's view of a stored rule, or null when it is outside the subset. */
export function parseMealRule(rule: string): MealRepeat | null {
  if (mealRuleProblem(rule, null) !== null) return null
  const parts = new Map(
    rule
      .slice('RRULE:'.length)
      .split(';')
      .map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)] as const)
  )
  if (parts.get('FREQ') === 'DAILY') return { freq: 'DAILY', interval: 1, byDay: [] }
  return {
    freq: 'WEEKLY',
    interval: Number(parts.get('INTERVAL') ?? '1'),
    byDay: (parts.get('BYDAY') ?? '').split(',') as WeekdayCode[],
  }
}

/** `rule` for a series that starts on `day`: the same repeat with `day`'s weekday in BYDAY. Throws outside the subset. */
export function withStartWeekday(rule: string, day: string): string {
  const parsed = parseMealRule(rule)
  if (!parsed) throw new Error(REPEAT_SUBSET_MESSAGE)
  return buildMealRule(parsed, day)
}

// ---------------------------------------------------------------------------
// Skipped days
// ---------------------------------------------------------------------------

/** Sorted, unique day keys inside [start, end] (end null: no upper bound). */
export function normaliseSkipDates(days: readonly string[], start: string, end: string | null): string[] {
  return [...new Set(days)].filter((d) => d >= start && (end === null || d <= end)).sort()
}

// ---------------------------------------------------------------------------
// Lineage and occurrences
// ---------------------------------------------------------------------------

/** The series columns the lineage rule and the expansion read. */
export type SeriesLike = Pick<
  MealSeriesRecord,
  'id' | 'split_from' | 'start_date' | 'end_date' | 'skip_dates' | 'recurrence' | 'created_at'
>

/** The root of a series' lineage: split_from, or the series itself on a root. */
export const lineageRoot = (s: Pick<SeriesLike, 'id' | 'split_from'>): string => s.split_from ?? s.id

const byStartThenId = (a: SeriesLike, b: SeriesLike) =>
  a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/** Every live member of the lineage of `root` among `rows`, ordered by start_date, then id. */
export function lineageOf<S extends SeriesLike>(rows: readonly S[], root: string): S[] {
  return rows.filter((r) => lineageRoot(r) === root).sort(byStartThenId)
}

/**
 * The last day `s` can occur on (inclusive), or null for no end: the earlier
 * of its end_date and the day before the next member of its lineage. A pure
 * function of the rows, the same on every device.
 */
export function effectiveEnd(s: SeriesLike, rows: readonly SeriesLike[]): string | null {
  const lineage = lineageOf(rows.some((r) => r.id === s.id) ? rows : [...rows, s], lineageRoot(s))
  const next = lineage[lineage.findIndex((r) => r.id === s.id) + 1]
  const cut = next ? addDays(next.start_date, -1) : null
  if (cut === null) return s.end_date
  if (s.end_date === null) return cut
  return s.end_date < cut ? s.end_date : cut
}

/** The member of a lineage that covers `day`: the last one (in lineage order) starting on or before it, or null. */
export function coveringMember<S extends SeriesLike>(lineage: readonly S[], day: string): S | null {
  let found: S | null = null
  for (const s of [...lineage].sort(byStartThenId)) if (s.start_date <= day) found = s
  return found
}

/** Whether `day` is a day the series' rule falls on, between its start and its effective end (skips ignored). */
export function isRuleDay(s: SeriesLike, rows: readonly SeriesLike[], day: string): boolean {
  const end = effectiveEnd(s, rows)
  if (day < s.start_date || (end !== null && day > end)) return false
  return ruleDays(s.recurrence, s.start_date, day, day).length === 1
}

/**
 * Whether the series shows on `day`: a rule day (isRuleDay) that is not
 * skipped. False on an emptied member's only day, so no change can start from
 * a day that shows nothing (and so bring an emptied member back).
 */
export function isShownDay(s: SeriesLike, rows: readonly SeriesLike[], day: string): boolean {
  return !s.skip_dates.includes(day) && isRuleDay(s, rows, day)
}

/** An emptied member (emptiedRow): its only day is its start, and that day is skipped. */
export const isEmptied = (s: Pick<SeriesLike, 'start_date' | 'end_date' | 'skip_dates'>): boolean =>
  s.end_date === s.start_date && s.skip_dates.includes(s.start_date)

/** The days in [from, to] the series shows on: its rule, inside [start, effective end], without skipped days. */
export function seriesDays(s: SeriesLike, rows: readonly SeriesLike[], from: string, to: string): string[] {
  const end = effectiveEnd(s, rows)
  const last = end !== null && end < to ? end : to
  if (mealRuleProblem(s.recurrence, s.start_date) !== null) return []
  const skipped = new Set(s.skip_dates)
  return ruleDays(s.recurrence, s.start_date, from, last).filter((d) => !skipped.has(d))
}

export interface SeriesOccurrence<S extends SeriesLike = SeriesLike> {
  series: S
  date: string
}

const byCreatedThenId = (a: SeriesLike, b: SeriesLike) =>
  a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/**
 * Every occurrence of every series in `rows` within [from, to], by date, then
 * oldest series first (created_at, then id), as a slot lists them (5.3).
 * Deterministic: the same rows give the same list on every device. `rows`
 * must hold every live member of each lineage that starts on or before `to`
 * (meal_series.listRange returns that).
 */
export function seriesOccurrences<S extends SeriesLike>(rows: readonly S[], from: string, to: string): SeriesOccurrence<S>[] {
  const out: SeriesOccurrence<S>[] = []
  // The root -> lineage map is built once, so each series' end is found
  // within its own lineage instead of by scanning every row for every row.
  const byRoot = new Map<string, S[]>()
  for (const s of rows) {
    const root = lineageRoot(s)
    const lineage = byRoot.get(root)
    if (lineage) lineage.push(s)
    else byRoot.set(root, [s])
  }
  for (const lineage of byRoot.values()) {
    for (const s of lineage) for (const date of seriesDays(s, lineage, from, to)) out.push({ series: s, date })
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byCreatedThenId(a.series, b.series)))
}

/** How far ahead "is there a later occurrence" looks: past a full list of skipped daily days, plus a year. */
const LOOKAHEAD_DAYS = MAX_SKIP_DATES + 366 * 2

/** Whether the lineage of `root` shows on any day after `day` (within about three years). */
export function lineageHasOccurrenceAfter(rows: readonly SeriesLike[], root: string, day: string): boolean {
  return nextOccurrenceAfter(rows, root, day) !== null
}

/**
 * The first day after `day` the lineage of `root` shows on, with the member
 * that shows it (within about three years), or null. That member is the one a
 * meal's own repeat edits from the meal's sheet (5.3, 10.2).
 */
export function nextOccurrenceAfter<S extends SeriesLike>(rows: readonly S[], root: string, day: string): SeriesOccurrence<S> | null {
  const lineage = lineageOf(rows, root)
  const from = addDays(day, 1)
  const to = addDays(day, LOOKAHEAD_DAYS)
  let best: SeriesOccurrence<S> | null = null
  for (const s of lineage) {
    const first = seriesDays(s, lineage, from, to)[0]
    if (first !== undefined && (best === null || first < best.date)) best = { series: s, date: first }
  }
  return best
}

// ---------------------------------------------------------------------------
// Changes to a repeat on day D (5.3). X is the member covering D, R its root.
// ---------------------------------------------------------------------------

/** One write a change asks for: a whole series row (upserted), or the id of a series to delete. */
export type SeriesWrite = { kind: 'upsert'; row: MealSeriesRecord } | { kind: 'delete'; id: string }

/** The content a "this and future days" edit may change. */
export type SeriesEdit = Partial<
  Pick<MealSeriesRecord, 'title' | 'recipe_id' | 'first_dish_id' | 'extra_dishes' | 'member_ids' | 'recurrence' | 'end_date'>
>

/**
 * "This and future days" from `day`. When `day` is X's start, X itself is
 * rewritten. Otherwise the one row written is the member
 * uuidv5("split|" + R + "|" + day): split_from R, start `day`, X's content with
 * the edit on top, the rule with `day`'s weekday kept in BYDAY, X's end date
 * (unless the edit sets one) and X's skipped days from `day` on. X is not
 * written. The new member keeps X's created_at, so it keeps X's place among a
 * slot's series and two devices doing the same split write the same row.
 */
export function splitRow(x: MealSeriesRecord, day: string, edit: SeriesEdit = {}): MealSeriesRecord {
  if (day < x.start_date) throw new Error('A repeat cannot change before its first day.')
  const merged = { ...x, ...edit }
  const end = merged.end_date
  if (day === x.start_date) {
    return {
      ...merged,
      recurrence: withStartWeekday(merged.recurrence, day),
      skip_dates: normaliseSkipDates(merged.skip_dates, merged.start_date, end),
    }
  }
  if (end !== null && end < day) throw new Error('A repeat cannot end before the day it changes from.')
  const root = lineageRoot(x)
  return {
    ...merged,
    id: splitSeriesId(root, day),
    split_from: root,
    // A first dish copied from X keeps its id, COALESCE(X.first_dish_id, X.id) (5.5).
    first_dish_id: 'first_dish_id' in edit ? (edit.first_dish_id ?? null) : (x.first_dish_id ?? x.id),
    start_date: day,
    end_date: end,
    recurrence: withStartWeekday(merged.recurrence, day),
    skip_dates: normaliseSkipDates(x.skip_dates, day, end),
  }
}

/** A member with no occurrence left that still ends the member before it: end_date = start_date, start skipped. */
export function emptiedRow(s: MealSeriesRecord): MealSeriesRecord {
  return { ...s, end_date: s.start_date, skip_dates: [s.start_date] }
}

/**
 * "Stop repeating from this day." X ends the day before `day` when it starts
 * before it. Every member of the lineage that starts on or after `day` (X
 * itself when `day` is its start) is emptied, never deleted; only a series
 * alone in its lineage is deleted when stopped on its first day.
 */
export function stopWrites(rows: readonly MealSeriesRecord[], x: MealSeriesRecord, day: string): SeriesWrite[] {
  const lineage = lineageOf(rows.some((r) => r.id === x.id) ? rows : [...rows, x], lineageRoot(x))
  if (lineage.length === 1 && x.start_date >= day) return [{ kind: 'delete', id: x.id }]
  const writes: SeriesWrite[] = []
  if (x.start_date < day) {
    const end = addDays(day, -1)
    if (x.end_date === null || x.end_date > end) {
      writes.push({ kind: 'upsert', row: { ...x, end_date: end, skip_dates: normaliseSkipDates(x.skip_dates, x.start_date, end) } })
    }
  }
  for (const s of lineage) {
    if (s.start_date < day) continue
    const emptied = emptiedRow(s)
    if (s.end_date === emptied.end_date && JSON.stringify(s.skip_dates) === JSON.stringify(emptied.skip_dates)) continue
    writes.push({ kind: 'upsert', row: emptied })
  }
  return writes
}

/**
 * "Skip this day": `day` added to X's skipped days. At the cap (MAX_SKIP_DATES)
 * a skip is never refused: first the skipped days that can no longer matter
 * (not a day of X's rule, or after X's effective end) are dropped; if X is
 * still full, a member starting on `day` with X's content is written (a split
 * with nothing changed, carrying only the skips from `day` on) and `day` is
 * skipped there. When that member would itself be full (every skip lies after
 * `day`, always the case when `day` is X's own first day), the member starts on
 * the first skipped day after `day` instead and takes every live skip, and X
 * keeps only `day` (no live skip of X lies before that member's start).
 */
export function skipWrites(rows: readonly MealSeriesRecord[], x: MealSeriesRecord, day: string): SeriesWrite[] {
  if (x.skip_dates.includes(day)) return []
  const add = (s: MealSeriesRecord, d: string): MealSeriesRecord => ({
    ...s,
    skip_dates: normaliseSkipDates([...s.skip_dates, d], s.start_date, s.end_date),
  })
  if (x.skip_dates.length < MAX_SKIP_DATES) return [{ kind: 'upsert', row: add(x, day) }]
  const live = x.skip_dates.filter((d) => isRuleDay(x, rows, d))
  if (live.length < MAX_SKIP_DATES) return [{ kind: 'upsert', row: add({ ...x, skip_dates: live }, day) }]
  const pruned = { ...x, skip_dates: live }
  const fromDay = live.filter((d) => d > day)
  if (fromDay.length < MAX_SKIP_DATES && day > x.start_date) return [{ kind: 'upsert', row: add(splitRow(pruned, day), day) }]
  // Every live skip lies after `day` (always so when `day` is X's first day):
  // the member starts on the first of them instead and takes them all, and X
  // keeps only `day` (no live skip of X lies before `at`).
  //
  // Growth is bounded: that member holds exactly MAX_SKIP_DATES skips, so a
  // later skip on it starts one more member, one new row per skip past the
  // cap and never more. Every such row has a derived id (split|R|D), so two
  // devices doing the same skips write the same rows and converge.
  const at = fromDay[0]
  return [
    { kind: 'upsert', row: splitRow(pruned, at) },
    { kind: 'upsert', row: { ...x, skip_dates: [day] } },
  ]
}

/** What "make this meal repeat" does for meal M (5.3). */
export type MakeRepeatPlan =
  /** R exists and its lineage still shows after M's date: M edits that lineage, nothing is written. */
  | { kind: 'existing'; rootId: string; member: MealSeriesRecord | null }
  /** R is written (upserted) and every other member of its lineage deleted, in one transaction. */
  | { kind: 'write'; row: MealSeriesRecord; deleteIds: string[] }

/** The meal columns a repeat copies. */
export type RepeatSource = Pick<
  MealSeriesRecord,
  'household_id' | 'meal_type' | 'title' | 'recipe_id' | 'first_dish_id' | 'extra_dishes' | 'member_ids'
> & { id: string; date: string }

/**
 * The skipped days of R when "make this meal repeat" writes it again over an
 * earlier lineage of M (#329 review, F1): M's own date, then every later day
 * the new rule falls on that is
 * - skipped by the old lineage (on R or on a member it deletes), or
 * - a day with a meal in M's slot (`mealDays`): a "this day only" meal or a
 *   Plan my week replace, whose skip a stop may have dropped (the repository
 *   keeps only the skips inside a series' days, spec 5.6) or that a deleted
 *   member held.
 * So a day the family changed never shows two menus. The first day of an
 * emptied member is skipped only to empty it (emptiedRow), so that skip alone
 * does not count. Every other day of the old lineage was the old repeat's own
 * menu, which the new repeat replaces. Capped at MAX_SKIP_DATES, keeping M's
 * date and the newest days. A function of the rows only, so two devices with
 * the same rows write the same row.
 */
export function remadeSkipDates(mealDate: string, rule: string, lineage: readonly SeriesLike[], mealDays: readonly string[] = []): string[] {
  const held = normaliseSkipDates(
    [...lineage.flatMap((s) => (isEmptied(s) ? s.skip_dates.filter((d) => d !== s.start_date) : s.skip_dates)), ...mealDays],
    addDays(mealDate, 1),
    null
  )
  if (held.length === 0) return [mealDate]
  const onRule = new Set(ruleDays(rule, mealDate, held[0], held[held.length - 1]))
  const kept = held.filter((d) => onRule.has(d))
  return [mealDate, ...kept.slice(Math.max(0, kept.length - (MAX_SKIP_DATES - 1)))]
}

/**
 * Make meal M repeat with `rule`. `rows` holds R's lineage as stored (R and
 * the series split from it). `createdAt` is the timestamp a new R takes; an
 * existing R keeps its own. `mealDays`: the days after M's that have a meal in
 * M's slot for R's members (remadeSkipDates); used only on a rewrite over an
 * earlier lineage, never on a first write.
 */
export function makeRepeatPlan(
  meal: RepeatSource,
  rule: string,
  rows: readonly MealSeriesRecord[],
  createdAt: string,
  mealDays: readonly string[] = []
): MakeRepeatPlan {
  const rootId = repeatSeriesId(meal.id)
  const lineage = lineageOf(rows, rootId)
  const next = lineage.some((s) => s.id === rootId) ? nextOccurrenceAfter(lineage, rootId, meal.date) : null
  if (next) return { kind: 'existing', rootId, member: next.series }
  const existing = lineage.find((s) => s.id === rootId)
  const recurrence = withStartWeekday(rule, meal.date)
  const row: MealSeriesRecord = {
    id: rootId,
    household_id: meal.household_id,
    meal_type: meal.meal_type,
    title: meal.title,
    recipe_id: meal.recipe_id,
    first_dish_id: meal.first_dish_id ?? meal.id,
    extra_dishes: meal.extra_dishes.map((d) => ({ ...d })),
    member_ids: [...meal.member_ids],
    recurrence,
    start_date: meal.date,
    end_date: null,
    // A first write skips M's date only (spec 5.3): a meal already planned on a later day shows with the repeat.
    skip_dates: remadeSkipDates(meal.date, recurrence, lineage, lineage.length > 0 ? mealDays : []),
    split_from: null,
    created_at: existing?.created_at ?? createdAt,
    updated_at: existing?.updated_at ?? createdAt,
  }
  return { kind: 'write', row, deleteIds: lineage.filter((s) => s.id !== rootId).map((s) => s.id) }
}
