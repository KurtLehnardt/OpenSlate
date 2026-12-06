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
 */
import type { EventRecord } from './db/rows'
import type { Repos } from './db/repos/types'
import { occurrenceId, parseOccurrenceId, shiftWallClock, splitRule, wallClockDiffMs } from './recurrence'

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
] as const

export type EventFields = Partial<Pick<EventRecord, (typeof EVENT_FIELDS)[number]>>

/** Fields an occurrence inherits from its master. */
const INHERITED = [
  'title',
  'description',
  'all_day',
  'location',
  'color_override',
  'reminder_minutes',
  'member_id',
] as const

const MIN_WALL_CLOCK = '0001-01-01T00:00:00'

type Target =
  | { kind: 'single'; row: EventRecord }
  | { kind: 'occurrence'; master: EventRecord; occurrenceStart: string }
  | { kind: 'override'; row: EventRecord; master: EventRecord }

async function resolveTarget(r: Repos, id: string, occurrenceStart?: string): Promise<Target> {
  const occ = parseOccurrenceId(id)
  if (occ) {
    const master = await r.events.get(occ.seriesId)
    if (!master) throw new Error('Event not found')
    if (!master.recurrence_rule) return { kind: 'single', row: master }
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

function inherit(master: EventRecord): EventFields {
  const out: Record<string, unknown> = {}
  for (const k of INHERITED) out[k] = master[k]
  return out as EventFields
}

const occurrenceEnd = (master: EventRecord, occStart: string) =>
  master.end_time ? shiftWallClock(occStart, wallClockDiffMs(master.end_time, master.start_time)) : null

/** True when `fields` carries a recurrence rule different from `rule`. */
const ruleChanged = (fields: EventFields, rule: string | null) =>
  'recurrence_rule' in fields && (fields.recurrence_rule ?? null) !== rule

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
 * Apply `fields` to the whole series. `occStart` is the occurrence the user
 * edited: moving it by some amount moves every occurrence (and the series'
 * exdates and override slots) by the same amount, so editing "all" from a
 * later occurrence never drags the series start to that day.
 */
async function updateSeries(r: Repos, master: EventRecord, occStart: string, fields: EventFields): Promise<string> {
  const delta = fields.start_time ? wallClockDiffMs(fields.start_time, occStart) : 0
  const start_time = shiftWallClock(master.start_time, delta)
  let end_time = master.end_time ? shiftWallClock(master.end_time, delta) : null
  if ('end_time' in fields) {
    end_time = fields.end_time ? shiftWallClock(start_time, wallClockDiffMs(fields.end_time, fields.start_time ?? occStart)) : null
  }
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
  await r.events.update(master.id, { ...fields, start_time, end_time, recurrence_rule: rule, exdates })
  return rule ? occurrenceId(master.id, shiftWallClock(occStart, delta)) : master.id
}

/** "This and following": end the series before `occStart`, start a new one there. */
async function updateFollowing(r: Repos, master: EventRecord, occStart: string, fields: EventFields): Promise<string> {
  if (occStart <= master.start_time) return updateSeries(r, master, occStart, fields)
  const split = splitRule(master.recurrence_rule!, master.start_time, occStart)
  const changed = ruleChanged(fields, master.recurrence_rule)
  const newRule = changed ? (fields.recurrence_rule ?? null) : split.after
  const newStart = fields.start_time ?? occStart
  const delta = wallClockDiffMs(newStart, occStart)
  const newEnd = 'end_time' in fields ? (fields.end_time ?? null) : occurrenceEnd(master, newStart)

  const created = await r.events.create({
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

  const following = (await r.events.listSeriesOverrides(master.id)).filter(
    (o) => o.original_start !== null && o.original_start >= occStart
  )
  if (newRule && !changed) {
    for (const o of following) {
      await r.events.update(o.id, {
        recurrence_parent_id: created.id,
        original_start: shiftWallClock(o.original_start!, delta),
      })
    }
  }
  // Whatever was not moved belongs to occurrences that no longer exist.
  await r.events.removeSeriesOverridesFrom(master.id, occStart)
  if (!split.before) {
    // Nothing of the old series comes before the split.
    await r.events.remove(master.id)
    return newRule ? occurrenceId(created.id, newStart) : created.id
  }
  await r.events.update(master.id, {
    recurrence_rule: split.before,
    exdates: master.exdates.filter((x) => x < occStart),
  })
  return newRule ? occurrenceId(created.id, newStart) : created.id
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
      if (!args.editMode || args.editMode === 'this') {
        // An override is one occurrence; it cannot become a series itself.
        await r.events.update(target.row.id, { ...fields, recurrence_rule: null })
        return { id: target.row.id }
      }
      const occStart = target.row.original_start!
      return {
        id:
          args.editMode === 'all'
            ? await updateSeries(r, target.master, occStart, fields)
            : await updateFollowing(r, target.master, occStart, fields),
      }
    }

    const { master, occurrenceStart: occStart } = target
    if (args.editMode === 'this') {
      const existing = (await r.events.listSeriesOverrides(master.id)).find((o) => o.original_start === occStart)
      if (existing) {
        await r.events.update(existing.id, { ...fields, recurrence_rule: null })
        return { id: existing.id }
      }
      const created = await r.events.create({
        ...inherit(master),
        start_time: occStart,
        end_time: occurrenceEnd(master, occStart),
        ...fields,
        household_id: master.household_id,
        title: fields.title ?? master.title,
        recurrence_rule: null,
        recurrence_parent_id: master.id,
        original_start: occStart,
        exdates: [],
      })
      return { id: created.id }
    }
    if (args.editMode === 'thisAndFollowing') return { id: await updateFollowing(r, master, occStart, fields) }
    return { id: await updateSeries(r, master, occStart, fields) }
  })
}

/** End the series before `occStart` (or delete it when that is its start). */
async function deleteFollowing(r: Repos, master: EventRecord, occStart: string): Promise<void> {
  const split = splitRule(master.recurrence_rule!, master.start_time, occStart)
  if (!split.before) {
    await r.events.remove(master.id)
    return
  }
  await r.events.removeSeriesOverridesFrom(master.id, occStart)
  await r.events.update(master.id, {
    recurrence_rule: split.before,
    exdates: master.exdates.filter((x) => x < occStart),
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

/** What app/event/[id] shows: the row, or the occurrence with its own times. */
export type EventDetail = EventRecord & { series_id: string | null; occurrence_start: string | null }

/**
 * Load the entry behind a calendar id. An occurrence id resolves to its
 * master with the occurrence's start/end (and the occurrence id as `id`);
 * null when the id is unknown or the occurrence was deleted.
 */
export async function loadEventDetail(repos: Repos, id: string): Promise<EventDetail | null> {
  const occ = parseOccurrenceId(id)
  if (!occ) {
    const row = await repos.events.get(id)
    if (!row) return null
    const isOverride = !row.recurrence_rule && !!row.recurrence_parent_id && !!row.original_start
    return {
      ...row,
      series_id: row.recurrence_rule ? row.id : isOverride ? row.recurrence_parent_id : null,
      occurrence_start: row.recurrence_rule ? row.start_time : isOverride ? row.original_start : null,
    }
  }
  const master = await repos.events.get(occ.seriesId)
  if (!master) return null
  if (!master.recurrence_rule) return { ...master, series_id: null, occurrence_start: null }
  if (master.exdates.includes(occ.occurrenceStart)) return null
  const override = (await repos.events.listSeriesOverrides(master.id)).find(
    (o) => o.original_start === occ.occurrenceStart
  )
  if (override) return { ...override, series_id: master.id, occurrence_start: occ.occurrenceStart }
  return {
    ...master,
    id,
    start_time: occ.occurrenceStart,
    end_time: occurrenceEnd(master, occ.occurrenceStart),
    series_id: master.id,
    occurrence_start: occ.occurrenceStart,
  }
}
