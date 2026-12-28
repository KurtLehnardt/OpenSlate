/**
 * The Today screen's settings in kv, never synced (docs/specs/today-screen.md 6). 'today.device' is this device's own:
 * not in BACKUP_KV_KEYS, so a backup does not carry it and a restore keeps this device's answer. 'today.tiles' says
 * what the family wants to see, so it is in BACKUP_KV_KEYS.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { parseTodaySettings, parseTodayTiles, type TileName, type TodayDeviceSettings, type TodayTileSettings } from './settings'

export async function loadTodaySettings(d: Driver): Promise<TodayDeviceSettings> {
  return parseTodaySettings(await kvGet(d, KV_KEYS.todayDevice))
}

export async function saveTodaySettings(d: Driver, settings: TodayDeviceSettings): Promise<void> {
  await kvSet(d, KV_KEYS.todayDevice, JSON.stringify(settings))
}

export async function loadTodayTiles(d: Driver): Promise<TodayTileSettings> {
  return parseTodayTiles(await kvGet(d, KV_KEYS.todayTiles))
}

/** Read and written in one transaction, so that two quick taps on the switches cannot overwrite each other. */
export async function saveTodayTile(d: Driver, name: TileName, on: boolean): Promise<void> {
  await d.tx(async (t) => {
    await kvSet(t, KV_KEYS.todayTiles, JSON.stringify({ ...(await loadTodayTiles(t)), [name]: on }))
  })
}
