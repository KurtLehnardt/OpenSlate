/**
 * Adds the ticked events, and takes the batch away again on Undo. Pure: the
 * database and the device calendar are passed in, so this runs under vitest.
 * Nothing here runs until the person taps "Add".
 */
import type { ReviewItem, ReviewValues } from './review'

/** The id of the calendar choice that means OpenSlate's own database. */
export type CalendarChoice = string

export interface AddDeps {
  createLocal(values: ReviewValues): Promise<string>
  createDevice(calendarId: string, values: ReviewValues): Promise<string>
  deleteLocal(id: string): Promise<void>
  deleteDevice(calendarId: string, id: string, startTime: string, allDay: boolean): Promise<void>
}

export type CreatedRef =
  | { kind: 'local'; id: string }
  | { kind: 'device'; calendarId: string; id: string; startTime: string; allDay: boolean }

export interface AddResult {
  created: CreatedRef[]
  failed: { title: string; message: string }[]
}

export interface AddOptions {
  /** The calendar target id; `localTarget` means OpenSlate. */
  calendarId: CalendarChoice
  localTarget: string
  /** Members for events that were not given their own in the event form. */
  memberIds: readonly string[]
}

/** The values to save: the batch's members unless the event form set its own. */
export function finalValues(item: ReviewItem, memberIds: readonly string[]): ReviewValues {
  const own = item.values.memberIds && item.values.memberIds.length > 0 ? item.values.memberIds : null
  const ids = own ?? [...memberIds]
  return {
    ...item.values,
    memberIds: ids,
    member_id: ids[0] ?? item.values.member_id ?? null,
  }
}

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'It could not be saved.')

/** Adds the ticked items one at a time. One that fails does not stop the others. */
export async function addBatch(items: readonly ReviewItem[], options: AddOptions, deps: AddDeps): Promise<AddResult> {
  const result: AddResult = { created: [], failed: [] }
  for (const item of items) {
    if (!item.checked) continue
    const values = finalValues(item, options.memberIds)
    try {
      if (options.calendarId === options.localTarget) {
        result.created.push({ kind: 'local', id: await deps.createLocal(values) })
      } else {
        const id = await deps.createDevice(options.calendarId, values)
        result.created.push({ kind: 'device', calendarId: options.calendarId, id, startTime: values.start_time, allDay: !!values.all_day })
      }
    } catch (err) {
      result.failed.push({ title: values.title, message: messageOf(err) })
    }
  }
  return result
}

/** Deletes exactly the events a batch created. Counts what was removed and what could not be. */
export async function undoBatch(created: readonly CreatedRef[], deps: AddDeps): Promise<{ removed: number; failed: number }> {
  let removed = 0
  let failed = 0
  for (const ref of created) {
    try {
      if (ref.kind === 'local') await deps.deleteLocal(ref.id)
      else await deps.deleteDevice(ref.calendarId, ref.id, ref.startTime, ref.allDay)
      removed++
    } catch {
      failed++
    }
  }
  return { removed, failed }
}
