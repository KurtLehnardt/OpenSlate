/**
 * The Today screen's settings (docs/specs/today-screen.md 6), each a JSON object in kv: 'today.device', what this
 * device does, where a field that is missing means "not chosen"; and 'today.tiles', what the screen shows, where a
 * field that is missing means on. Pure; lib/today/store.ts reads and writes them.
 */
export interface TodayDeviceSettings {
  /** Show the Today tab. */
  show?: boolean
}

export const TODAY_DEFAULTS: TodayDeviceSettings = {}

/** The stored JSON, or null when it is missing or broken. */
function stored(raw: string | null | undefined): unknown {
  try {
    return JSON.parse(raw ?? 'null')
  } catch {
    return null
  }
}

/** Each field is checked on its own, and a broken value counts as not chosen. */
export function parseTodaySettings(raw: string | null | undefined): TodayDeviceSettings {
  const value = stored(raw)
  const show = value && typeof value === 'object' ? (value as { show?: unknown }).show : undefined
  return typeof show === 'boolean' ? { show } : TODAY_DEFAULTS
}

/** Whether the Today tab shows. For now it is offered on iPads only, and only to those who turn it on. */
export function showsToday(settings: TodayDeviceSettings, device: { isPad: boolean }): boolean {
  return device.isPad && settings.show === true
}

/** The tiles, in the order the screen shows them. */
export const TILE_NAMES = ['dinner', 'chores', 'groceries', 'countdowns'] as const
export type TileName = (typeof TILE_NAMES)[number]

export type TodayTileSettings = Partial<Record<TileName, boolean>>

/** A field that is no boolean, and a name this version does not know, are left out. */
export function parseTodayTiles(raw: string | null | undefined): TodayTileSettings {
  const value = stored(raw)
  const tiles: TodayTileSettings = {}
  if (!value || typeof value !== 'object') return tiles
  for (const name of TILE_NAMES) {
    const on = (value as Record<string, unknown>)[name]
    if (typeof on === 'boolean') tiles[name] = on
  }
  return tiles
}

export const tileOn = (tiles: TodayTileSettings, name: TileName): boolean => tiles[name] !== false
