/**
 * The Today screen's settings (docs/specs/today-screen.md 5.2 and 6), each a JSON object in kv: 'today.device', what
 * this device does, where a field that is missing means "not chosen" and follows the device mode; and 'today.tiles',
 * what the screen shows, where a field that is missing means on. Pure; lib/today/store.ts reads and writes them.
 */
import type { DeviceMode } from '../device-mode'

export interface TodayDeviceSettings {
  /** Show the Today tab. */
  show?: boolean
  /** Open the app on Today. */
  start?: boolean
  /** Go back to Today when nobody has used the display for a while (section 7). */
  goBack?: boolean
}

const DEVICE_FIELDS = ['show', 'start', 'goBack'] as const

/** What decides where and when Today appears on this device. */
export interface TodayDevice {
  /** False where the app has no Today screen (todayOffered). */
  offered: boolean
  isPad: boolean
  mode: DeviceMode
  settings: TodayDeviceSettings
  /** The notice about the new first screen was answered, or this install never knew another one. */
  noticeSeen: boolean
}

/** A personal iPhone whose owner never chose, and any device until its settings are read. */
export const WITHOUT_TODAY: TodayDevice = { offered: true, isPad: false, mode: 'personal', settings: {}, noticeSeen: true }

/** Whether the app has the Today screen on this system: on iPads and iPhones. An Android device keeps its five tabs. */
export const todayOffered = (os: string): boolean => os === 'ios'

/** Whether nothing changed, so that nobody has to be told. */
export const sameTodayDevice = (a: TodayDevice | undefined, b: TodayDevice): boolean => JSON.stringify(a) === JSON.stringify(b)

/** The stored JSON, or null when it is missing or broken. */
function stored(raw: string | null | undefined): unknown {
  try {
    return JSON.parse(raw ?? 'null')
  } catch {
    return null
  }
}

/** The fields of `names` that are booleans. Any other value counts as not chosen, and an unknown name is left out. */
function booleans<Name extends string>(raw: string | null | undefined, names: readonly Name[]): Partial<Record<Name, boolean>> {
  const value = stored(raw)
  const fields: Partial<Record<Name, boolean>> = {}
  if (!value || typeof value !== 'object') return fields
  for (const name of names) {
    const on = (value as Record<string, unknown>)[name]
    if (typeof on === 'boolean') fields[name] = on
  }
  return fields
}

export const parseTodaySettings = (raw: string | null | undefined): TodayDeviceSettings => booleans(raw, DEVICE_FIELDS)

/** Whether the Today tab shows: on every iPad and on a shared iPhone, unless somebody chose. */
export function showsToday({ offered, isPad, mode, settings }: TodayDevice): boolean {
  return offered && (settings.show ?? (isPad || mode === 'shared'))
}

/** Whether More is a button on Today and has no tab: on an iPhone that shows Today, whose bar has room for five. */
export function moreIsOnToday(device: TodayDevice): boolean {
  return !device.isPad && showsToday(device)
}

/** Whether the app opens on Today: on a shared display, unless somebody chose. Without its tab, never. */
export function startsOnToday(device: TodayDevice): boolean {
  return showsToday(device) && (device.settings.start ?? device.mode === 'shared')
}

/** Whether the app goes back to Today under the screensaver or sleep mode: on a shared iPad, unless somebody chose. */
export function goesBackToToday(device: TodayDevice): boolean {
  return showsToday(device) && (device.settings.goBack ?? (device.isPad && device.mode === 'shared'))
}

/** Whether to say that the app now opens on Today: only where that is the default, until it is answered or chosen. */
export function owesTodayNotice(device: TodayDevice): boolean {
  return startsOnToday(device) && device.settings.start === undefined && !device.noticeSeen
}

/** What the notice says: where the thing went that stood in Today's place. */
export const todayNoticeText = (moreOnToday: boolean): string =>
  moreOnToday ? 'New: Today. More is now the button at the top.' : 'New: Today. The calendar is the next tab.'

/** The notice's "Open on Calendar". Today keeps its tab. */
export const OPEN_ON_CALENDAR: TodayDeviceSettings = { start: false, goBack: false }

/** The tiles, in the order the screen shows them. */
export const TILE_NAMES = ['dinner', 'chores', 'groceries', 'countdowns'] as const
export type TileName = (typeof TILE_NAMES)[number]

export type TodayTileSettings = Partial<Record<TileName, boolean>>

export const parseTodayTiles = (raw: string | null | undefined): TodayTileSettings => booleans(raw, TILE_NAMES)

export const tileOn = (tiles: TodayTileSettings, name: TileName): boolean => tiles[name] !== false
