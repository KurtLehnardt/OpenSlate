/**
 * Loading and saving the calendar display settings in kv (this device's own,
 * never synced; in BACKUP_KV_KEYS, so backups carry them). One JSON object.
 */
import { parseCalendarDisplay, type CalendarDisplay } from './calendar-display'
import type { Driver } from './db/driver'
import { KV_KEYS, kvGet, kvSet } from './db/kv'

export async function loadCalendarDisplay(d: Driver): Promise<CalendarDisplay> {
  return parseCalendarDisplay(await kvGet(d, KV_KEYS.calendarDisplay))
}

/** Save the settings. An unknown value is stored as its default, never as junk. */
export async function saveCalendarDisplay(d: Driver, display: CalendarDisplay): Promise<void> {
  await kvSet(d, KV_KEYS.calendarDisplay, JSON.stringify(parseCalendarDisplay(JSON.stringify(display))))
}
