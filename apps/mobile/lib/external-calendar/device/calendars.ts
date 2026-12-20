/**
 * The iPad's calendars (R2): normalising what EventKit returns, grouping by
 * account and ordering. The colour is the calendar's own and is data, not a
 * theme colour.
 */
import * as Calendar from 'expo-calendar'
import { isEventColor } from '../../event-colors'

export interface DeviceCalendar {
  id: string
  title: string
  /** The calendar's own colour (six digit hex), or null when unusable. Data, not a theme colour. */
  color: string | null
  /** The account's id; the source type and name when the system gives none. */
  sourceId: string
  sourceName: string
  sourceType: string
  allowsModifications: boolean
}

export interface CalendarGroup {
  id: string
  name: string
  calendars: DeviceCalendar[]
}

/** A six digit hex colour as given (trimmed), else null. */
export function normalizeColor(value: unknown): string | null {
  return typeof value === 'string' && isEventColor(value) ? value.trim() : null
}

export function normalizeCalendars(raw: readonly Calendar.Calendar[]): DeviceCalendar[] {
  const out: DeviceCalendar[] = []
  for (const c of raw) {
    if (!c || typeof c.id !== 'string' || c.id === '') continue
    if (c.entityType === 'reminder') continue
    const sourceName = typeof c.source?.name === 'string' ? c.source.name : ''
    const sourceType = c.source?.type == null ? '' : String(c.source.type)
    out.push({
      id: c.id,
      title: typeof c.title === 'string' && c.title.trim() ? c.title : 'Untitled calendar',
      color: normalizeColor(c.color),
      sourceId: c.source?.id ?? `${sourceType}:${sourceName}`,
      sourceName,
      sourceType,
      allowsModifications: c.allowsModifications === true,
    })
  }
  return out
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })
const isICloud = (name: string) => name.trim().toLowerCase() === 'icloud'

/** Accounts alphabetically with iCloud first; calendars alphabetically inside an account. */
export function groupBySource(calendars: readonly DeviceCalendar[]): CalendarGroup[] {
  const groups = new Map<string, CalendarGroup>()
  for (const c of calendars) {
    let g = groups.get(c.sourceId)
    if (!g) {
      g = { id: c.sourceId, name: c.sourceName || 'Other', calendars: [] }
      groups.set(c.sourceId, g)
    }
    g.calendars.push(c)
  }
  const list = [...groups.values()]
  for (const g of list) g.calendars.sort((a, b) => byName(a.title, b.title))
  return list.sort((a, b) => {
    if (isICloud(a.name) !== isICloud(b.name)) return isICloud(a.name) ? -1 : 1
    return byName(a.name, b.name)
  })
}

/** Every event calendar on the iPad. Empty when access is missing or the system call fails. */
export async function loadDeviceCalendars(): Promise<DeviceCalendar[]> {
  try {
    return normalizeCalendars(await Calendar.getCalendarsAsync('event'))
  } catch {
    return []
  }
}
