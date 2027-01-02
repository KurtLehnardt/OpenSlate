/**
 * Events repository. Stores and range-filters wall-clock strings as-is (see
 * the time-format notes in types.ts); recurrence expansion happens in the
 * caller (lib/recurrence.ts expandEventRows).
 */
import type { Driver, SqlValue } from '../driver'
import { emit } from '../bus'
import { decodeRow, encodeRow, parseJson, type EventRecord } from '../rows'
import { assertWallClock, isWallClock } from '../../wallclock'
import { generateId } from '../../utils'
import { categoriesOf, categoryName } from '../../meal-plan/categories'
import { isMealSlot, mealEventTimes, mealEventTitle, mealSlotTime } from '../../meal-event-time'
import {
  EVENT_ASSIGNEES as A,
  assignedMembersSql,
  decodeAssigned,
  followEventMembers,
  hasMemberSql,
  memberSetFromInput,
  normaliseMemberIds,
  reconcileLegacy,
  writeMembers,
} from './assignees'
import type { EventMember, EventView, EventWithMembers, EventsRepo, Patch } from './types'

type Raw = Record<string, unknown>

/** Validate every wall-clock field present on an event create/patch. */
function assertEventTimes(input: Partial<EventRecord>): void {
  if (input.start_time !== undefined) assertWallClock(input.start_time, 'events.start_time')
  if (input.end_time !== undefined && input.end_time !== null) assertWallClock(input.end_time, 'events.end_time')
  if (input.original_start !== undefined && input.original_start !== null) {
    assertWallClock(input.original_start, 'events.original_start')
  }
  if (input.exdates !== undefined) {
    if (!Array.isArray(input.exdates)) throw new Error('events.exdates must be an array of wall-clock strings')
    input.exdates.forEach((x, i) => assertWallClock(x, `events.exdates[${i}]`))
  }
}

const normaliseExdates = (xs: readonly string[]) => [...new Set(xs)].sort()

/** Range filter: overlaps [start, end), a zero-length event when start <= start_time < end. */
const OVERLAPS = `(e.start_time < ? AND (e.start_time >= ? OR (e.end_time IS NOT NULL AND e.end_time > ?)))`

/** Every event column plus its members (one correlated subquery, so a list stays one query). */
const SELECT_WITH_MEMBERS = `SELECT p.*, ${assignedMembersSql(A)} AS assigned FROM events p`

/** Every column of the event views (toView, viewsOf): the event, its primary member, its members and its meal's category, day and dishes. */
const SELECT_VIEW = `SELECT e.*, m.id AS m_id, m.name AS m_name, m.color AS m_color, ${assignedMembersSql(A, 'e')} AS assigned,
                ml.meal_type AS ml_meal_type, ml.date AS ml_date,
                ml.title AS ml_title, ml.extra_dishes AS ml_extra_dishes
           FROM events e
           LEFT JOIN members m ON m.id = e.member_id
           LEFT JOIN meals ml ON ml.id = e.meal_id`

/**
 * An event as the app reads it. The schema checks only the shape of a time, so sync or a restore can bring one that
 * names no real day: such an end, or place in a series, reads as none. The row keeps what it has.
 */
function readEvent(raw: Raw): EventRecord {
  const event = decodeRow('events', raw)
  return {
    ...event,
    end_time: isWallClock(event.end_time) ? event.end_time : null,
    original_start: isWallClock(event.original_start) ? event.original_start : null,
  }
}

function withMembers(raw: Raw): EventWithMembers {
  return { ...readEvent(raw), memberIds: decodeAssigned(raw.assigned, raw.member_id as string | null).map((m) => m.id) }
}

function toView(raw: Raw): EventView {
  const member: EventMember | null =
    raw.m_id == null ? null : { id: raw.m_id as string, name: raw.m_name as string, color: raw.m_color as string }
  const members = decodeAssigned(raw.assigned, raw.member_id as string | null, member)
  return { ...readEvent(raw), member, memberIds: members.map((m) => m.id), members }
}

/**
 * The events of a list. One whose start names no real day (readEvent) is on no day, so it is left out.
 *
 * With the linked meal's category (meal planner depth 10.4): the calendar hides a hidden category's meal events. And
 * with its day and dishes: an event can be changed on the calendar, and Today's dinner tile shows the meal.
 */
const viewsOf = (raws: Raw[]): EventView[] =>
  raws.filter((raw) => isWallClock(raw.start_time)).map((raw) => ({
    ...toView(raw),
    mealType: (raw.ml_meal_type as string | null | undefined) ?? null,
    mealDate: (raw.ml_date as string | null | undefined) ?? null,
    mealDishes:
      raw.ml_meal_type == null ? null : { title: raw.ml_title as string, extra_dishes: parseJson(raw.ml_extra_dishes as string | null, []) },
  }))

/** The columns of a create/patch, without the member set (which is not a column). */
function columnsOnly<T extends { memberIds?: unknown }>(input: T): Omit<T, 'memberIds'> {
  const rest = { ...input }
  delete rest.memberIds
  return rest
}

/** households.settings of a household as an object, or null (unreadable or missing). */
async function householdSettings(d: Driver, householdId: string): Promise<unknown> {
  const hh = await d.get<{ settings: string | null }>('SELECT settings FROM households WHERE id = ?', [householdId])
  return parseJson<unknown>(hh?.settings ?? null, null)
}

/**
 * The title the linked event of meal `mealId` should have (mealEventTitle over
 * its dishes and the household's category name), or null when the meal does not exist.
 */
export async function mealEventTitleFor(d: Driver, mealId: string): Promise<string | null> {
  const meal = await d.get<Raw>('SELECT household_id, meal_type, title, extra_dishes FROM meals WHERE id = ?', [mealId])
  if (!meal) return null
  const settings = await householdSettings(d, meal.household_id as string)
  return mealEventTitle(
    { title: meal.title, meal_type: meal.meal_type, extra_dishes: parseJson(meal.extra_dishes, []) },
    categoryName(categoriesOf(settings), meal.meal_type)
  )
}

/**
 * Set the title of meal `mealId`'s linked event to the one its dishes give
 * (spec 8): one UPDATE, never an INSERT, so a meal without an event stays
 * without one. Resolves whether a row changed. Runs on the driver it is given
 * (the caller's transaction); the caller emits 'events'.
 */
export async function retitleMealEvent(d: Driver, mealId: string): Promise<boolean> {
  const title = await mealEventTitleFor(d, mealId)
  if (title === null) return false
  const res = await d.run('UPDATE events SET title = ? WHERE meal_id = ? AND title IS NOT ?', [title, mealId, title])
  return res.changes > 0
}

export function createEventsRepo(d: Driver): EventsRepo {
  const get = async (id: string): Promise<EventWithMembers | null> => {
    const raw = await d.get<Raw>(`${SELECT_WITH_MEMBERS} WHERE p.id = ?`, [id])
    return raw ? withMembers(raw) : null
  }

  return {
    get,

    async create(input) {
      assertEventTimes(input)
      if (input.memberIds != null) normaliseMemberIds(input.memberIds)
      const exdates = input.exdates ? normaliseExdates(input.exdates) : undefined
      const members = memberSetFromInput(input, input.member_id, undefined)
      const fields = columnsOnly(input)
      // The legacy column is written in the INSERT itself (the primary
      // member), so writeMembers only adds join rows: no extra 'U' is logged
      // and a caller-supplied updated_at is kept.
      if (members !== undefined) (fields as Partial<EventRecord>).member_id = members[0] ?? null
      const row = encodeRow('events', { ...fields, exdates, id: input.id ?? generateId() } as Partial<EventRecord>)
      const cols = Object.keys(row)
      await d.tx(async (t) => {
        await t.run(
          `INSERT INTO events (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
          cols.map((c) => row[c])
        )
        if (members !== undefined && members.length > 0) await writeMembers(t, A, row.id as string, members)
      })
      emit('events')
      if (members !== undefined && members.length > 0) emit('event_members')
      return (await get(row.id as string))!
    },

    async update(id, patch: Patch<EventWithMembers>) {
      assertEventTimes(patch)
      if (patch.memberIds != null) normaliseMemberIds(patch.memberIds)
      const rest: Partial<EventRecord> = columnsOnly(patch)
      delete (rest as { id?: string }).id
      delete (rest as { created_at?: string }).created_at
      delete rest.updated_at
      if (rest.exdates) rest.exdates = normaliseExdates(rest.exdates)
      const touchesMembers = patch.memberIds != null || patch.member_id !== undefined
      // writeMembers owns the legacy column whenever the set is written.
      const legacy = rest.member_id
      delete rest.member_id
      const row = encodeRow('events', rest)
      const cols = Object.keys(row)
      if (cols.length === 0 && !touchesMembers) return get(id)
      const outcome = await d.tx(async (t) => {
        const current = await t.get<{ member_id: string | null }>('SELECT member_id FROM events WHERE id = ?', [id])
        if (!current) return null
        let rowChanged = false
        if (cols.length > 0) {
          await t.run(`UPDATE events SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
            ...cols.map((c) => row[c]),
            id,
          ])
          rowChanged = true
        }
        const members = touchesMembers ? memberSetFromInput(patch, legacy, current.member_id) : undefined
        // No new set: persist the read-side reconciliation (a legacy member
        // with no join row, e.g. set by an app build from before v4).
        const membersChanged =
          members !== undefined ? await writeMembers(t, A, id, members) : await reconcileLegacy(t, A, id)
        return { rowChanged, membersChanged }
      })
      if (!outcome) return null
      if (outcome.rowChanged || outcome.membersChanged) emit('events')
      if (outcome.membersChanged) emit('event_members')
      return get(id)
    },

    async setMembers(id, memberIds) {
      const ids = normaliseMemberIds(memberIds)
      const changed = await d.tx(async (t) => {
        if (!(await t.get('SELECT 1 FROM events WHERE id = ?', [id]))) return null
        return writeMembers(t, A, id, ids)
      })
      if (changed === null) return null
      if (changed) {
        emit('events')
        emit('event_members')
      }
      return get(id)
    },

    async remove(id) {
      // Overrides go with their master (recurrence_parent_id ON DELETE CASCADE),
      // and member rows with their event (event_members ON DELETE CASCADE).
      const res = await d.run('DELETE FROM events WHERE id = ?', [id])
      if (res.changes > 0) {
        emit('events')
        emit('event_members')
      }
      return res.changes > 0
    },

    async list(householdId, opts) {
      const memberId = opts?.memberId
      const raws = await d.all<Raw>(
        `${SELECT_WITH_MEMBERS} WHERE p.household_id = ?${
          memberId === undefined ? '' : ` AND ${hasMemberSql(A)}`
        } ORDER BY p.created_at DESC, p.id`,
        memberId === undefined ? [householdId] : [householdId, memberId, memberId]
      )
      return raws.map(withMembers)
    },

    async listRange(householdId, start, end) {
      assertWallClock(start, 'listRange start')
      assertWallClock(end, 'listRange end')
      // Masters: any recurring row that starts before the range ends.
      // Overrides: every override of such a master (it may hide an occurrence
      // in range even when it moved out), plus any override that itself lies
      // in range. Singles: rows overlapping [start, end).
      const params: SqlValue[] = [
        householdId,
        end, start, start, // singles
        end, // masters
        householdId, end, // overrides of those masters
        end, start, start, // overrides in range
      ]
      const raws = await d.all<Raw>(
        `${SELECT_VIEW}
          WHERE e.household_id = ?
            AND (
              (e.recurrence_rule IS NULL AND e.recurrence_parent_id IS NULL AND ${OVERLAPS})
              OR (e.recurrence_rule IS NOT NULL AND e.start_time < ?)
              OR (e.recurrence_rule IS NULL AND e.recurrence_parent_id IS NOT NULL AND (
                    e.recurrence_parent_id IN (
                      SELECT id FROM events
                       WHERE household_id = ? AND recurrence_rule IS NOT NULL AND start_time < ?)
                    OR ${OVERLAPS}))
            )
          ORDER BY e.start_time, e.id`,
        params
      )
      return viewsOf(raws)
    },

    async listCountdowns(householdId, from) {
      assertWallClock(from, 'listCountdowns from')
      const raws = await d.all<Raw>(
        `${SELECT_VIEW}
          WHERE e.household_id = ?
            AND (
              (e.countdown = 1 AND (e.recurrence_rule IS NOT NULL OR e.start_time >= ? OR e.end_time > ?))
              OR e.recurrence_parent_id IN (
                   SELECT id FROM events WHERE household_id = ? AND recurrence_rule IS NOT NULL AND countdown = 1)
            )
          ORDER BY e.start_time, e.id`,
        [householdId, from, from, householdId]
      )
      return viewsOf(raws)
    },

    async addExdate(masterId, occurrenceStart) {
      assertWallClock(occurrenceStart, 'addExdate occurrenceStart')
      let overrideRemoved = false
      const result = await d.tx(async (t) => {
        const raw = await t.get<Raw>('SELECT * FROM events WHERE id = ?', [masterId])
        if (!raw) return null
        const master = decodeRow('events', raw)
        if (!master.recurrence_rule) return null
        if (!master.exdates.includes(occurrenceStart)) {
          await t.run('UPDATE events SET exdates = ? WHERE id = ?', [
            JSON.stringify(normaliseExdates([...master.exdates, occurrenceStart])),
            masterId,
          ])
        }
        const overrides = await t.run('DELETE FROM events WHERE recurrence_parent_id = ? AND original_start = ?', [
          masterId,
          occurrenceStart,
        ])
        overrideRemoved = overrides.changes > 0
        const updated = await t.get<Raw>(`${SELECT_WITH_MEMBERS} WHERE p.id = ?`, [masterId])
        return withMembers(updated!)
      })
      if (result) emit('events')
      if (result && overrideRemoved) emit('event_members') // member rows cascade with the override
      return result
    },

    async listSeriesOverrides(seriesId) {
      const raws = await d.all<Raw>(`${SELECT_WITH_MEMBERS} WHERE p.recurrence_parent_id = ? ORDER BY p.original_start, p.id`, [
        seriesId,
      ])
      return raws.map(withMembers)
    },

    async removeSeriesOverridesFrom(seriesId, fromWallClock) {
      assertWallClock(fromWallClock, 'removeSeriesOverridesFrom fromWallClock')
      const res = await d.run('DELETE FROM events WHERE recurrence_parent_id = ? AND original_start >= ?', [
        seriesId,
        fromWallClock,
      ])
      if (res.changes > 0) {
        emit('events')
        emit('event_members') // member rows cascade with their override
      }
      return res.changes
    },

    async listForMeals(mealIds) {
      const ids = [...new Set(mealIds)]
      const out: EventWithMembers[] = []
      // Chunked: stay far under SQLite's bound-variable limit.
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500)
        const raws = await d.all<Raw>(
          `${SELECT_WITH_MEMBERS} WHERE p.meal_id IN (${chunk.map(() => '?').join(', ')})`,
          chunk
        )
        out.push(...raws.map(withMembers))
      }
      return out
    },

    async retitleForMeal(mealId) {
      const changed = await d.tx((t) => retitleMealEvent(t, mealId))
      if (changed) emit('events')
      const raw = await d.get<Raw>(`${SELECT_WITH_MEMBERS} WHERE p.meal_id = ?`, [mealId])
      return raw ? withMembers(raw) : null
    },

    async upsertForMeal(mealId) {
      let changed = false
      let membersChanged = false
      const result = await d.tx(async (t) => {
        const meal = await t.get<Raw>('SELECT household_id, date, meal_type, title, extra_dishes, member_ids FROM meals WHERE id = ?', [mealId])
        if (!meal) return null
        if (!isMealSlot(meal.meal_type)) return null
        const hh = await t.get<{ settings: string | null; timezone: string | null }>(
          'SELECT settings, timezone FROM households WHERE id = ?',
          [meal.household_id as string]
        )
        let settings: unknown = null
        try {
          settings = hh?.settings ? JSON.parse(hh.settings) : null
        } catch {
          settings = null
        }
        const { start, end } = mealEventTimes(
          meal.date as string,
          mealSlotTime(settings, meal.meal_type),
          hh?.timezone ?? undefined
        )
        const before = await t.get<Raw>('SELECT * FROM events WHERE meal_id = ?', [mealId])
        // The conflict target repeats the partial index's WHERE (events_meal).
        // Only the title is updated: a replan must keep times the user edited.
        // The title is made of the meal's dishes (spec 8); a blank first one becomes the slot name.
        const title = mealEventTitle(
          { title: meal.title, meal_type: meal.meal_type, extra_dishes: parseJson(meal.extra_dishes, []) },
          categoryName(categoriesOf(settings), meal.meal_type)
        )
        await t.run(
          `INSERT INTO events (id, household_id, title, start_time, end_time, reminder_minutes, meal_id)
           VALUES (?, ?, ?, ?, ?, NULL, ?)
           ON CONFLICT (meal_id) WHERE meal_id IS NOT NULL
           DO UPDATE SET title = excluded.title`,
          [generateId(), meal.household_id as string, title, start, end, mealId]
        )
        // A new event is for the meal's members (existing members only, spec 8). An existing one keeps its own:
        // members changed on the calendar stay until the meal's members change (meals.update).
        if (!before) membersChanged = await followEventMembers(t, mealId, parseJson<string[]>(meal.member_ids, []))
        const raw = await t.get<Raw>('SELECT * FROM events WHERE meal_id = ?', [mealId])
        // updated_at moves only when a column really changed (the sync trigger's guard).
        changed = !before || JSON.stringify(before) !== JSON.stringify(raw)
        return withMembers((await t.get<Raw>(`${SELECT_WITH_MEMBERS} WHERE p.id = ?`, [raw!.id as string]))!)
      })
      if (result && changed) emit('events')
      if (result && membersChanged) emit('event_members')
      return result
    },
  }
}
