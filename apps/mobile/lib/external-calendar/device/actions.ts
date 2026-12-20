/**
 * What the event detail screen does with a device event, apart from the
 * screen: it reads the event again at the moment of the write, so a form that
 * was opened a while ago can never overwrite a change made since (in this app,
 * in the Calendar app, or on another device), and a deleted event is reported
 * instead of written to.
 */
import type { EditMode } from '../../event-series'
import { encodeEventRef } from './event-ref'
import { loadDeviceEventDetail, type DetailDeps, type DeviceEventDetail } from './detail'
import { deleteDeviceEvent, updateDeviceEvent, type DeviceEventInput } from './write'

export const GONE = 'This event is no longer on the calendar.'
export const CHANGED = 'This event changed after you opened it. Close this form and open the event again to edit the latest version.'

/** The values the form shows, which must still be the event's values for the form's save to be safe. */
function signature(d: DeviceEventDetail): string {
  return JSON.stringify([
    d.title,
    d.start_time,
    d.end_time,
    d.all_day,
    d.location ?? '',
    d.description ?? '',
    d.recurrence_rule,
    d.repeatLocked,
    d.reminder_minutes,
    d.alarms,
    d.availability,
  ])
}

export async function saveDeviceEdit(args: {
  /** The detail the form was opened with. */
  base: DeviceEventDetail
  input: DeviceEventInput
  editMode?: EditMode
  deps: DetailDeps
  tz: string
}): Promise<string> {
  const fresh = await loadDeviceEventDetail(encodeEventRef(args.base.ref), args.deps)
  if (!fresh) throw new Error(GONE)
  if (signature(fresh) !== signature(args.base)) throw new Error(CHANGED)
  return updateDeviceEvent({ ref: args.base.ref, input: args.input, tz: args.tz, original: fresh, editMode: args.editMode })
}

export async function removeDeviceEvent(args: { base: DeviceEventDetail; editMode?: EditMode; deps: DetailDeps }): Promise<void> {
  const fresh = await loadDeviceEventDetail(encodeEventRef(args.base.ref), args.deps)
  if (!fresh) throw new Error(GONE)
  await deleteDeviceEvent({ ref: args.base.ref, original: fresh, editMode: args.editMode })
}
