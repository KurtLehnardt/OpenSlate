/**
 * Events repository. Stores and range-filters wall-clock strings as-is (see
 * the time-format notes in types.ts); recurrence expansion happens in the
 * caller (lib/recurrence.ts expandEventRows).
 */
import type { Driver, SqlValue } from '../driver'
import { emit } from '../bus'
import { decodeRow, decodeRows, encodeRow, type EventRecord } from '../rows'
import { assertWallClock } from '../../wallclock'
import { generateId } from '../../utils'
import { dateKeyDiffDays, isMealSlot, mealEventTimes, mealSlotTime } from '../../meal-event-time'
import { shiftWallClock } from '../../recurrence'
import type { EventMember, EventView, EventsRepo, Patch } from './types'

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

function toView(raw: Raw): EventView {
  const member: EventMember | null =
    raw.m_id == null ? null : { id: raw.m_id as string, name: raw.m_name as string, color: raw.m_color as string }
  return { ...decodeRow('events', raw), member }
}

export function createEventsRepo(d: Driver): EventsRepo {
  const get = async (id: string): Promise<EventRecord | null> => {
    const raw = await d.get<Raw>('SELECT * FROM events WHERE id = ?', [id])
    return raw ? decodeRow('events', raw) : null
  }

  return {
    get,

    async create(input) {
      assertEventTimes(input)
      const exdates = input.exdates ? normaliseExdates(input.exdates) : undefined
      const row = encodeRow('events', { ...input, exdates, id: input.id ?? generateId() } as Partial<EventRecord>)
      const cols = Object.keys(row)
      await d.run(
        `INSERT INTO events (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        cols.map((c) => row[c])
      )
      emit('events')
      return (await get(row.id as string))!
    },

    async update(id, patch: Patch<EventRecord>) {
      assertEventTimes(patch)
      const rest: Partial<EventRecord> = { ...patch }
      delete (rest as { id?: string }).id
      delete (rest as { created_at?: string }).created_at
      delete rest.updated_at
      if (rest.exdates) rest.exdates = normaliseExdates(rest.exdates)
      const row = encodeRow('events', rest)
      const cols = Object.keys(row)
      if (cols.length === 0) return get(id)
      const res = await d.run(`UPDATE events SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
        ...cols.map((c) => row[c]),
        id,
      ])
      if (res.changes === 0) return null
      emit('events')
      return get(id)
    },

    async remove(id) {
      // Overrides go with their master (recurrence_parent_id ON DELETE CASCADE).
      const res = await d.run('DELETE FROM events WHERE id = ?', [id])
      if (res.changes > 0) emit('events')
      return res.changes > 0
    },

    async list(householdId) {
      const raws = await d.all<Raw>('SELECT * FROM events WHERE household_id = ? ORDER BY created_at DESC, id', [
        householdId,
      ])
      return decodeRows('events', raws)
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
        `SELECT e.*, m.id AS m_id, m.name AS m_name, m.color AS m_color
           FROM events e
           LEFT JOIN members m ON m.id = e.member_id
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
      return raws.map(toView)
    },

    async addExdate(masterId, occurrenceStart) {
      assertWallClock(occurrenceStart, 'addExdate occurrenceStart')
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
        await t.run('DELETE FROM events WHERE recurrence_parent_id = ? AND original_start = ?', [
          masterId,
          occurrenceStart,
        ])
        const updated = await t.get<Raw>('SELECT * FROM events WHERE id = ?', [masterId])
        return decodeRow('events', updated!)
      })
      if (result) emit('events')
      return result
    },

    async listSeriesOverrides(seriesId) {
      const raws = await d.all<Raw>(
        'SELECT * FROM events WHERE recurrence_parent_id = ? ORDER BY original_start, id',
        [seriesId]
      )
      return decodeRows('events', raws)
    },

    async removeSeriesOverridesFrom(seriesId, fromWallClock) {
      assertWallClock(fromWallClock, 'removeSeriesOverridesFrom fromWallClock')
      const res = await d.run('DELETE FROM events WHERE recurrence_parent_id = ? AND original_start >= ?', [
        seriesId,
        fromWallClock,
      ])
      if (res.changes > 0) emit('events')
      return res.changes
    },

    async upsertForMeal(mealId) {
      let changed = false
      const result = await d.tx(async (t) => {
        const meal = await t.get<Raw>('SELECT household_id, date, meal_type, title FROM meals WHERE id = ?', [mealId])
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
        if (before) {
          // The meal moved to another day: the event follows by the same number
          // of days and keeps the time of day the user may have edited.
          const days = dateKeyDiffDays((before.start_time as string).slice(0, 10), meal.date as string)
          if (days !== 0) {
            const ms = days * 86_400_000
            await t.run('UPDATE events SET start_time = ?, end_time = ? WHERE id = ?', [
              shiftWallClock(before.start_time as string, ms),
              before.end_time == null ? null : shiftWallClock(before.end_time as string, ms),
              before.id as string,
            ])
          }
        }
        // The conflict target repeats the partial index's WHERE (events_meal).
        // Only the title is updated: a replan must keep times the user edited.
        await t.run(
          `INSERT INTO events (id, household_id, title, start_time, end_time, reminder_minutes, meal_id)
           VALUES (?, ?, ?, ?, ?, NULL, ?)
           ON CONFLICT (meal_id) WHERE meal_id IS NOT NULL
           DO UPDATE SET title = excluded.title`,
          [generateId(), meal.household_id as string, meal.title as string, start, end, mealId]
        )
        const raw = await t.get<Raw>('SELECT * FROM events WHERE meal_id = ?', [mealId])
        // updated_at moves only when a column really changed (the sync trigger's guard).
        changed = !before || JSON.stringify(before) !== JSON.stringify(raw)
        return decodeRow('events', raw!)
      })
      if (result && changed) emit('events')
      return result
    },
  }
}
