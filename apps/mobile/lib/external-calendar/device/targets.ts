/** The choices of the event form's Calendar field (R5.1). */
import type { DeviceCalendar } from './calendars'
import { LOCAL_TARGET } from './constants'
import type { DeviceCalendarSettings } from './settings'

export { LOCAL_TARGET }

export const LOCAL_TARGET_LABEL = 'OpenSlate (this device)'

export interface CalendarTarget {
  id: string
  label: string
  /** The account name, for VoiceOver; empty for OpenSlate. */
  sourceName: string
  /** The calendar's own colour (data), or null. */
  color: string | null
}

/** OpenSlate first, then every selected calendar that allows modifications. */
export function calendarTargets(calendars: readonly DeviceCalendar[], settings: DeviceCalendarSettings): CalendarTarget[] {
  const targets: CalendarTarget[] = [{ id: LOCAL_TARGET, label: LOCAL_TARGET_LABEL, sourceName: '', color: null }]
  for (const c of calendars) {
    if (c.allowsModifications && settings.selected.includes(c.id)) {
      targets.push({ id: c.id, label: c.title, sourceName: c.sourceName, color: c.color })
    }
  }
  return targets
}

/** The name VoiceOver reads: the calendar and its account. */
export function targetLabel(target: CalendarTarget): string {
  return target.sourceName ? `${target.label}, ${target.sourceName}` : target.label
}

/** The calendar a new event starts on: the user's choice while it is still selected and writable, else OpenSlate. */
export function defaultTargetId(calendars: readonly DeviceCalendar[], settings: DeviceCalendarSettings): string {
  const t = calendars.find((c) => c.id === settings.target)
  return t && t.allowsModifications && settings.selected.includes(t.id) ? t.id : LOCAL_TARGET
}
