/**
 * The reminder the event form edits is one plain "N minutes before" alarm.
 * An event can carry more alarms (several offsets, an absolute time, a
 * location), and EventKit replaces the whole list on save, so an edit starts
 * from the event's own alarms and changes only that one.
 */
import type { Alarm } from 'expo-calendar'

const isPlainReminder = (a: Alarm) => typeof a.relativeOffset === 'number' && a.relativeOffset < 0

/** The first plain "N minutes before" alarm, as N. */
export function reminderMinutes(alarms: readonly Alarm[] | undefined): number | null {
  const offset = alarms?.find(isPlainReminder)?.relativeOffset
  return offset === undefined ? null : Math.round(-offset)
}

/**
 * The alarms to save: `original` unchanged, except that the plain reminder is
 * replaced (or removed, or added) when `minutes` differs from the one read.
 */
export function mergeAlarms(original: readonly Alarm[], minutes: number | null | undefined): Alarm[] {
  const alarms = original.map((a) => ({ ...a }))
  const wanted = minutes || null
  if (wanted === reminderMinutes(original)) return alarms
  const index = alarms.findIndex(isPlainReminder)
  if (wanted === null) {
    if (index >= 0) alarms.splice(index, 1)
    return alarms
  }
  const next: Alarm = { relativeOffset: -wanted }
  if (index >= 0) alarms[index] = next
  else alarms.push(next)
  return alarms
}
