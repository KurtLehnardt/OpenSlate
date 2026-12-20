/**
 * The device calendar settings (R2, R3, R8): which calendars show, which
 * members each belongs to, and where a new event goes by default. Three small
 * kv values, all in BACKUP_KV_KEYS. Parsing never throws: junk reads as the
 * defaults. Ids that do not exist on this iPad are ignored when the settings
 * are resolved against the real calendars, never rewritten.
 */
import type { Driver } from '../../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../../db/kv'
import type { DeviceCalendar } from './calendars'
import { LOCAL_TARGET } from './constants'

export { LOCAL_TARGET }

export interface DeviceCalendarSettings {
  /** Ids of the calendars that show. */
  selected: string[]
  /** Calendar id to member ids. A calendar with no entry belongs to "Family". */
  members: Record<string, string[]>
  /** 'local' (OpenSlate) or a calendar id. */
  target: string
}

export const DEFAULT_DEVICE_SETTINGS: DeviceCalendarSettings = { selected: [], members: {}, target: LOCAL_TARGET }

function parseJson(text: string | null): unknown {
  if (text === null) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && v !== ''))]
}

export function parseDeviceSettings(raw: {
  selected: string | null
  members: string | null
  target: string | null
}): DeviceCalendarSettings {
  const members: Record<string, string[]> = {}
  const parsed = parseJson(raw.members)
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const [id, value] of Object.entries(parsed)) {
      const ids = stringList(value)
      if (id && ids.length > 0) members[id] = ids
    }
  }
  const target = raw.target?.trim()
  return { selected: stringList(parseJson(raw.selected)), members, target: target ? target : LOCAL_TARGET }
}

export async function loadDeviceSettings(d: Driver): Promise<DeviceCalendarSettings> {
  return parseDeviceSettings({
    selected: await kvGet(d, KV_KEYS.deviceCalendarSelected),
    members: await kvGet(d, KV_KEYS.deviceCalendarMembers),
    target: await kvGet(d, KV_KEYS.deviceCalendarTarget),
  })
}

export type DeviceSettingsPatch =
  | Partial<DeviceCalendarSettings>
  | ((current: DeviceCalendarSettings) => Partial<DeviceCalendarSettings>)

/**
 * Apply a patch (or a function of the stored settings) and save. The read and
 * the writes are one transaction, so two quick changes cannot overwrite each
 * other. A value that did not change is not written.
 */
export async function patchDeviceSettings(d: Driver, patch: DeviceSettingsPatch): Promise<DeviceCalendarSettings> {
  return d.tx(async (t) => {
    const current = await loadDeviceSettings(t)
    const change = typeof patch === 'function' ? patch(current) : patch
    const next: DeviceCalendarSettings = {
      selected: change.selected ? stringList(change.selected) : current.selected,
      members: change.members ?? current.members,
      target: change.target?.trim() || (change.target === undefined ? current.target : LOCAL_TARGET),
    }
    if (JSON.stringify(next.selected) !== JSON.stringify(current.selected)) {
      await kvSet(t, KV_KEYS.deviceCalendarSelected, JSON.stringify(next.selected))
    }
    if (JSON.stringify(next.members) !== JSON.stringify(current.members)) {
      await kvSet(t, KV_KEYS.deviceCalendarMembers, JSON.stringify(next.members))
    }
    if (next.target !== current.target) await kvSet(t, KV_KEYS.deviceCalendarTarget, next.target)
    return next
  })
}

/** Add the calendar when absent, remove it when present. Never mutates. */
export function toggleCalendar(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]
}

/** Set the members of a calendar; an empty list removes the entry (the calendar is "Family"). Never mutates. */
export function setCalendarMembers(
  members: Readonly<Record<string, readonly string[]>>,
  calendarId: string,
  memberIds: readonly string[]
): Record<string, string[]> {
  const next: Record<string, string[]> = {}
  for (const [id, ids] of Object.entries(members)) if (id !== calendarId) next[id] = [...ids]
  if (memberIds.length > 0) next[calendarId] = [...memberIds]
  return next
}

/**
 * The settings as they apply on this iPad: only calendars that exist, only
 * active members, and a default calendar that is still selected and writable
 * (else OpenSlate).
 */
export function resolveDeviceSettings(
  settings: DeviceCalendarSettings,
  calendars: readonly DeviceCalendar[],
  activeMemberIds: readonly string[]
): DeviceCalendarSettings {
  const byId = new Map(calendars.map((c) => [c.id, c]))
  const active = new Set(activeMemberIds)
  const selected = settings.selected.filter((id) => byId.has(id))
  const members: Record<string, string[]> = {}
  for (const [id, ids] of Object.entries(settings.members)) {
    if (!byId.has(id)) continue
    const keep = ids.filter((m) => active.has(m))
    if (keep.length > 0) members[id] = keep
  }
  const t = byId.get(settings.target)
  const target = t && t.allowsModifications && selected.includes(t.id) ? t.id : LOCAL_TARGET
  return { selected, members, target }
}
