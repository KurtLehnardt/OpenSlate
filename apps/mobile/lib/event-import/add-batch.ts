/**
 * Adds the ticked events, and takes the batch away again on Undo. Pure: the
 * database and the device calendar are passed in, so this runs under vitest.
 * Nothing here runs until the person taps "Add".
 */
import type { ReviewItem, ReviewValues } from './review'

/** The id of the calendar choice that means OpenSlate's own database. */
export type CalendarChoice = string

export interface AddDeps {
  /** Saves all of them in one transaction: every event is saved, or none is. Returns their ids in order. */
  createLocalBatch(values: ReviewValues[]): Promise<string[]>
  createDevice(calendarId: string, values: ReviewValues): Promise<string>
  deleteLocal(id: string): Promise<void>
  /** `recurring` events are removed from their first start onward, so every repeat goes. */
  deleteDevice(calendarId: string, id: string, startTime: string, allDay: boolean, recurring: boolean): Promise<void>
}

export type CreatedRef =
  | { kind: 'local'; id: string }
  | { kind: 'device'; calendarId: string; id: string; startTime: string; allDay: boolean; recurring: boolean }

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
  /** The reminder from Settings (when reminders are on), for events whose form set none. */
  defaultReminderMinutes?: number | null
}

/**
 * The values to save: the batch's members unless the event form set its own, and the Settings reminder unless the
 * form set one. A form that chose "None" saves 0, which means no reminder.
 */
export function finalValues(item: ReviewItem, memberIds: readonly string[], defaultReminderMinutes?: number | null): ReviewValues {
  const ownMembers = item.values.memberIds && item.values.memberIds.length > 0 ? item.values.memberIds : null
  const ids = ownMembers ?? [...memberIds]
  const own = item.values.reminder_minutes
  const reminder = own === 0 ? null : (own ?? defaultReminderMinutes ?? null)
  return {
    ...item.values,
    memberIds: ids,
    member_id: ids[0] ?? item.values.member_id ?? null,
    reminder_minutes: reminder,
  }
}

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'It could not be saved.')

/**
 * Adds the ticked items. OpenSlate's own calendar takes the whole batch in one transaction, so a failure leaves nothing
 * half added. A device calendar takes them one at a time and one that fails does not stop the others.
 */
export async function addBatch(items: readonly ReviewItem[], options: AddOptions, deps: AddDeps): Promise<AddResult> {
  const result: AddResult = { created: [], failed: [] }
  const chosen = items.filter((i) => i.checked).map((i) => finalValues(i, options.memberIds, options.defaultReminderMinutes))
  if (chosen.length === 0) return result
  if (options.calendarId === options.localTarget) {
    try {
      const ids = await deps.createLocalBatch(chosen)
      ids.forEach((id) => result.created.push({ kind: 'local', id }))
    } catch (err) {
      for (const v of chosen) result.failed.push({ title: v.title, message: messageOf(err) })
    }
    return result
  }
  for (const values of chosen) {
    try {
      const id = await deps.createDevice(options.calendarId, values)
      result.created.push({
        kind: 'device', calendarId: options.calendarId, id, startTime: values.start_time, allDay: !!values.all_day,
        recurring: !!values.recurrence_rule,
      })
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
      else await deps.deleteDevice(ref.calendarId, ref.id, ref.startTime, ref.allDay, ref.recurring)
      removed++
    } catch {
      failed++
    }
  }
  return { removed, failed }
}
