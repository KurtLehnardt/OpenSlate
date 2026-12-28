/**
 * Event create/update/delete including recurring-series edits, over the
 * repositories (every multi-row change runs in one repos.tx).
 *
 * The id handed to update/delete is whatever the calendar showed:
 *   - a plain event id;
 *   - an occurrence id `${seriesId}~${yyyymmddThhmmss}` (lib/recurrence
 *     occurrenceId) for an expanded occurrence of a recurring master;
 *   - a master id (the occurrence is then `occurrenceStart`, or the master's
 *     own start);
 *   - an override row's id (a single occurrence edited earlier).
 *
 * Edit modes (EventForm): 'this' touches one occurrence, 'thisAndFollowing'
 * splits the series at the occurrence, 'all' changes the whole series.
 *
 * Time edits are measured against the entry the user edited: moving an
 * occurrence (or an already-edited occurrence) from 11:00 to 12:00 with
 * "all events" moves every occurrence by one hour.
 */
import type { EventWithMembers, Repos } from './db/repos/types'
import { sameRule } from './event-repeat'
import {
  deletedFromMark,
  isSeriesOccurrence,
  occurrenceId,
  parseOccurrenceId,
  shiftWallClock,
  splitRule,
  splitSeriesId,
  wallClockDiffMs,
} from './recurrence'

export type EditMode = 'this' | 'thisAndFollowing' | 'all'

/** The event columns a caller may set. */
export const EVENT_FIELDS = [
  'title',
  'description',
  'start_time',
  'end_time',
  'all_day',
  'location',
  'color_override',
  'recurrence_rule',
  'reminder_minutes',
  'member_id',
  // Schema v4: the whole member set; the repo derives member_id from it.
  'memberIds',
  // Schema v13: "Show countdown" (#248).
  'countdown',
] as const

export type EventFields = Partial<Pick<EventWithMembers, (typeof EVENT_FIELDS)[number]>>

/** NOT NULL columns: an undefined value there means "unchanged", never null. */
const NOT_NULL = new Set<string>(['title', 'start_time', 'all_day', 'countdown'])

/**
 * The event fields of an EventForm payload (or any values object). A key that
 * is present with value `undefined` (how EventForm reports a cleared optional
 * field, e.g. Repeat 'None') becomes null so the column is really cleared;
 * absent keys and unknown keys are left out.
 */
export function eventFieldsFromForm(values: Record<string, unknown>): EventFields {
  const picked: Record<string, unknown> = {}
  for (const key of EVENT_FIELDS) {
    if (!(key in values)) continue
    if (values[key] !== undefined) picked[key] = values[key]
    else if (!NOT_NULL.has(key)) picked[key] = null
  }
  return picked as EventFields
}

/** Fields an occurrence inherits from its master. */
const INHERITED = [
  'title',
  'description',
  'all_day',
  'location',
  'color_override',
  'reminder_minutes',
  'member_id',
  'memberIds',
  // Schema v13: a series split in two, and a day edited on its own, stay a countdown.
  'countdown',
] as const

const MIN_WALL_CLOCK = '0001-01-01T00:00:00'

/** The entry the user edited: where it was shown (its own start/end), and its "Show countdown". */
interface Shown {
  start: string
  end: string | null
  countdown: boolean
}

type Target =
  | { kind: 'single'; row: EventWithMembers }
  | { kind: 'occurrence'; master: EventWithMembers; occurrenceStart: string }
  | { kind: 'override'; row: EventWithMembers; master: EventWithMembers }

async function resolveTarget(r: Repos, id: string, occurrenceStart?: string): Promise<Target> {
  const occ = parseOccurrenceId(id)
  if (occ) {
    const master = await r.events.get(occ.seriesId)
    if (!master) throw new Error('Event not found')
    if (!master.recurrence_rule) return { kind: 'single', row: master }
    if (!isSeriesOccurrence(master, occ.occurrenceStart)) throw new Error('Event not found')
    return { kind: 'occurrence', master, occurrenceStart: occ.occurrenceStart }
  }
  const row = await r.events.get(id)
  if (!row) throw new Error('Event not found')
  if (row.recurrence_rule) return { kind: 'occurrence', master: row, occurrenceStart: occurrenceStart ?? row.start_time }
  if (row.recurrence_parent_id && row.original_start) {
    const master = await r.events.get(row.recurrence_parent_id)
    if (master?.recurrence_rule) return { kind: 'override', row, master }
  }
  return { kind: 'single', row }
}

function inherit(master: EventWithMembers): EventFields {
  const out: Record<string, unknown> = {}
  for (const k of INHERITED) out[k] = master[k]
  return out as EventFields
}

const occurrenceEnd = (master: EventWithMembers, occStart: string) =>
  master.end_time ? shiftWallClock(occStart, wallClockDiffMs(master.end_time, master.start_time)) : null

/**
 * True when `fields` carries a recurrence rule that means something else than
 * `rule`. Rules that only differ in spelling (case, INTERVAL=1, weekday order)
 * are the same: a series is not rewritten, and its exceptions not wiped, for it.
 */
const ruleChanged = (fields: EventFields, rule: string | null) =>
  'recurrence_rule' in fields && !sameRule(fields.recurrence_rule, rule)

/** `fields` without recurrence_rule: for writing to an override row, which never recurs. */
function withoutRule(fields: EventFields): EventFields {
  const rest = { ...fields }
  delete rest.recurrence_rule
  return rest
}

/**
 * The new end for an entry whose slot ends at `slotEnd` (null when the series
 * has no end time) and now starts at `newStart`, given that the user edited
 * an entry shown at `shown`. Keeps the slot's duration unless the user
 * changed the edited entry's end.
 */
function movedEnd(fields: EventFields, shown: Shown, slotEnd: string | null, newStart: string, startDelta: number): string | null {
  if (!('end_time' in fields)) return slotEnd ? shiftWallClock(slotEnd, startDelta) : null
  if (!fields.end_time) return null
  let end =
    slotEnd && shown.end
      ? shiftWallClock(slotEnd, wallClockDiffMs(fields.end_time, shown.end))
      : shiftWallClock(newStart, wallClockDiffMs(fields.end_time, fields.start_time ?? shown.start))
  if (end <= newStart) end = shiftWallClock(newStart, wallClockDiffMs(fields.end_time, fields.start_time ?? shown.start))
  return end
}

export async function createEvent(repos: Repos, householdId: string, fields: EventFields): Promise<string> {
  if (!fields.title || !fields.start_time) throw new Error('An event needs a title and a start time')
  const created = await repos.events.create({
    ...fields,
    household_id: householdId,
    title: fields.title,
    start_time: fields.start_time,
  })
  return created.id
}

/**
 * `fields` for a whole series: without `countdown` when the form still has the
 * value it showed. That is the edited day's own, so renaming the series from a
 * day whose switch is off must not switch off the series.
 */
function ifSwitched(fields: EventFields, shown: Shown): EventFields {
  if (fields.countdown !== shown.countdown) return fields
  const rest = { ...fields }
  delete rest.countdown
  return rest
}

/**
 * "Show countdown" switched on or off for several occurrences covers the days
 * edited on their own too: they are what the calendar shows for their dates,
 * and most were edited before the switch was used. An edit that leaves the
 * switch alone (ifSwitched) leaves them alone.
 */
async function switchCountdown(r: Repos, seriesId: string, fields: EventFields): Promise<void> {
  if (fields.countdown === undefined) return
  for (const o of await r.events.listSeriesOverrides(seriesId)) {
    if (o.countdown !== fields.countdown) await r.events.update(o.id, { countdown: fields.countdown })
  }
}

/**
 * Apply `fields` to the whole series. `occStart` is the slot of the entry the
 * user edited and `shown` where that entry was shown; moving it moves every
 * occurrence (and the series' exdates and override slots) by the same amount,
 * so editing "all" from a later occurrence never drags the series start to
 * that day. Resolves the edited slot's new start, or null when the series no
 * longer recurs.
 */
async function updateSeries(
  r: Repos,
  master: EventWithMembers,
  occStart: string,
  shown: Shown,
  edit: EventFields
): Promise<string | null> {
  const fields = ifSwitched(edit, shown)
  const delta = fields.start_time ? wallClockDiffMs(fields.start_time, shown.start) : 0
  const start_time = shiftWallClock(master.start_time, delta)
  const end_time = movedEnd(fields, shown, master.end_time, start_time, delta)
  const changed = ruleChanged(fields, master.recurrence_rule)
  const rule = changed ? (fields.recurrence_rule ?? null) : master.recurrence_rule
  let exdates = master.exdates
  if (changed) {
    exdates = []
    await r.events.removeSeriesOverridesFrom(master.id, MIN_WALL_CLOCK)
  } else if (delta !== 0) {
    exdates = master.exdates.map((x) => shiftWallClock(x, delta))
    for (const o of await r.events.listSeriesOverrides(master.id)) {
      if (o.original_start) await r.events.update(o.id, { original_start: shiftWallClock(o.original_start, delta) })
    }
  }
  await switchCountdown(r, master.id, fields)
  await r.events.update(master.id, { ...fields, start_time, end_time, recurrence_rule: rule, exdates })
  return rule ? shiftWallClock(occStart, delta) : null
}

/**
 * "This and following": the edited slot and every later one move to a new
 * series; the old series ends before the earlier of the slot and its new
 * start (so moving the occurrence to an earlier day does not duplicate the
 * days in between). Resolves the new series' id and its first start.
 */
async function updateFollowing(
  r: Repos,
  master: EventWithMembers,
  occStart: string,
  shown: Shown,
  edit: EventFields
): Promise<{ seriesId: string; start: string; recurring: boolean }> {
  const fields = ifSwitched(edit, shown)
  const delta = fields.start_time ? wallClockDiffMs(fields.start_time, shown.start) : 0
  const newStart = shiftWallClock(occStart, delta)
  const newEnd = movedEnd(fields, shown, occurrenceEnd(master, occStart), newStart, delta)
  const cut = newStart < occStart ? newStart : occStart
  const rule = master.recurrence_rule!
  const before = splitRule(rule, master.start_time, cut).before
  const changed = ruleChanged(fields, master.recurrence_rule)
  // A rule the user changed starts at the edited slot: a COUNT in it counts from there.
  const newRule = changed ? (fields.recurrence_rule ?? null) : splitRule(rule, master.start_time, occStart).after
  // Says which series it came from, for a device that changed that one at the same time (docs/specs/household-sync.md 8.11).
  const id = splitSeriesId(master, occStart)

  const created = await r.events.create({
    ...((await r.events.get(id)) ? {} : { id }),
    ...inherit(master),
    ...fields,
    household_id: master.household_id,
    title: fields.title ?? master.title,
    start_time: newStart,
    end_time: newEnd,
    recurrence_rule: newRule,
    recurrence_parent_id: null,
    original_start: null,
    exdates: newRule && !changed ? master.exdates.filter((x) => x >= occStart).map((x) => shiftWallClock(x, delta)) : [],
  })

  if (newRule && !changed) {
    const following = (await r.events.listSeriesOverrides(master.id)).filter(
      (o) => o.original_start !== null && o.original_start >= occStart
    )
    for (const o of following) {
      await r.events.update(o.id, {
        recurrence_parent_id: created.id,
        original_start: shiftWallClock(o.original_start!, delta),
      })
    }
    await switchCountdown(r, created.id, fields)
  }
  // Whatever was not moved belongs to occurrences that no longer exist.
  await r.events.removeSeriesOverridesFrom(master.id, cut)
  if (!before) {
    // Nothing of the old series comes before the split.
    await r.events.remove(master.id)
  } else {
    await r.events.update(master.id, { recurrence_rule: before, exdates: master.exdates.filter((x) => x < cut) })
  }
  return { seriesId: created.id, start: newStart, recurring: !!newRule }
}

/**
 * Update an event. Resolves the id the edited entry now has (an override
 * row, a new series' occurrence, ...) so the detail screen can follow it.
 */
export async function updateEvent(
  repos: Repos,
  args: { id: string; editMode?: EditMode; occurrenceStart?: string; fields: EventFields }
): Promise<{ id: string }> {
  return repos.tx(async (r) => {
    const target = await resolveTarget(r, args.id, args.occurrenceStart)
    const { fields } = args

    if (target.kind === 'single') {
      await r.events.update(target.row.id, fields)
      return { id: target.row.id }
    }

    if (target.kind === 'override') {
      const { row, master } = target
      // An edited occurrence has no rule of its own: Repeat 'None' (or no
      // rule at all) from its form means "unchanged", never "stop repeating".
      const seriesFields = fields.recurrence_rule ? fields : withoutRule(fields)
      if (args.editMode === 'all' || args.editMode === 'thisAndFollowing') {
        const shown = { start: row.start_time, end: row.end_time, countdown: row.countdown }
        let slot: string | null
        let seriesId = master.id
        if (args.editMode === 'all') {
          slot = await updateSeries(r, master, row.original_start!, shown, seriesFields)
        } else {
          const res = await updateFollowing(r, master, row.original_start!, shown, seriesFields)
          seriesId = res.seriesId
          slot = res.recurring ? res.start : null
        }
        // The edited entry itself carries the edit too (it may have moved
        // to the new series, or been dropped by a rule change).
        if (await r.events.get(row.id)) {
          await r.events.update(row.id, { ...withoutRule(fields), recurrence_rule: null })
          return { id: row.id }
        }
        return { id: slot ? occurrenceId(seriesId, slot) : seriesId }
      }
      await r.events.update(row.id, { ...withoutRule(fields), recurrence_rule: null })
      return { id: row.id }
    }

    const { master, occurrenceStart: occStart } = target
    const shown = { start: occStart, end: occurrenceEnd(master, occStart), countdown: master.countdown }
    if (args.editMode === 'this') {
      const existing = (await r.events.listSeriesOverrides(master.id)).find((o) => o.original_start === occStart)
      if (existing) {
        await r.events.update(existing.id, { ...withoutRule(fields), recurrence_rule: null })
        return { id: existing.id }
      }
      const created = await r.events.create({
        ...inherit(master),
        start_time: occStart,
        end_time: shown.end,
        ...withoutRule(fields),
        household_id: master.household_id,
        title: fields.title ?? master.title,
        recurrence_rule: null,
        recurrence_parent_id: master.id,
        original_start: occStart,
        exdates: [],
      })
      return { id: created.id }
    }
    if (args.editMode === 'thisAndFollowing' && occStart > master.start_time) {
      const res = await updateFollowing(r, master, occStart, shown, fields)
      return { id: res.recurring ? occurrenceId(res.seriesId, res.start) : res.seriesId }
    }
    const slot = await updateSeries(r, master, occStart, shown, fields)
    return { id: slot ? occurrenceId(master.id, slot) : master.id }
  })
}

/** End the series before `occStart` (or delete it when that is its start). */
async function deleteFollowing(r: Repos, master: EventWithMembers, occStart: string): Promise<void> {
  const split = splitRule(master.recurrence_rule!, master.start_time, occStart)
  if (!split.before) {
    await r.events.remove(master.id)
    return
  }
  await r.events.removeSeriesOverridesFrom(master.id, occStart)
  await r.events.update(master.id, {
    recurrence_rule: split.before,
    // The mark tells the end of a deletion from that of a split (docs/specs/household-sync.md 8.11).
    exdates: [...master.exdates.filter((x) => x < occStart), deletedFromMark(occStart)],
  })
}

export async function deleteEvent(
  repos: Repos,
  args: { id: string; editMode?: EditMode; occurrenceStart?: string }
): Promise<void> {
  await repos.tx(async (r) => {
    const target = await resolveTarget(r, args.id, args.occurrenceStart)
    if (target.kind === 'single') {
      await r.events.remove(target.row.id)
      return
    }
    const master = target.master
    const occStart = target.kind === 'override' ? target.row.original_start! : target.occurrenceStart
    const mode = args.editMode ?? (target.kind === 'override' ? 'this' : 'all')
    if (mode === 'this') {
      // Also deletes the override stored for that occurrence, if any.
      await r.events.addExdate(master.id, occStart)
      return
    }
    if (mode === 'thisAndFollowing') {
      await deleteFollowing(r, master, occStart)
      return
    }
    await r.events.remove(master.id)
  })
}

/**
 * What app/event/[id] shows: the row, or the occurrence with its own times.
 * Every entry of a series carries the series' recurrence_rule (an edited
 * occurrence included), so the form shows the real Repeat value.
 */
export type EventDetail = EventWithMembers & { series_id: string | null; occurrence_start: string | null }

/**
 * Load the entry behind a calendar id. An occurrence id resolves to its
 * master with the occurrence's start/end (and the occurrence id as `id`);
 * null when the id is unknown, the occurrence was deleted, or the id names
 * no slot of the series.
 */
export async function loadEventDetail(repos: Repos, id: string): Promise<EventDetail | null> {
  const occ = parseOccurrenceId(id)
  if (!occ) {
    const row = await repos.events.get(id)
    if (!row) return null
    if (row.recurrence_rule) return { ...row, series_id: row.id, occurrence_start: row.start_time }
    if (row.recurrence_parent_id && row.original_start) {
      const master = await repos.events.get(row.recurrence_parent_id)
      if (master?.recurrence_rule) {
        return { ...row, recurrence_rule: master.recurrence_rule, series_id: master.id, occurrence_start: row.original_start }
      }
    }
    return { ...row, series_id: null, occurrence_start: null }
  }
  const master = await repos.events.get(occ.seriesId)
  if (!master) return null
  if (!master.recurrence_rule) return { ...master, series_id: null, occurrence_start: null }
  if (master.exdates.includes(occ.occurrenceStart)) return null
  const override = (await repos.events.listSeriesOverrides(master.id)).find(
    (o) => o.original_start === occ.occurrenceStart
  )
  if (override) {
    return { ...override, recurrence_rule: master.recurrence_rule, series_id: master.id, occurrence_start: occ.occurrenceStart }
  }
  if (!isSeriesOccurrence(master, occ.occurrenceStart)) return null
  return {
    ...master,
    id,
    start_time: occ.occurrenceStart,
    end_time: occurrenceEnd(master, occ.occurrenceStart),
    series_id: master.id,
    occurrence_start: occ.occurrenceStart,
  }
}
