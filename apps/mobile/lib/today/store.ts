/**
 * The Today screen's settings in kv, never synced (docs/specs/today-screen.md 6). 'today.device' and 'today.notice' are
 * this device's own: not in BACKUP_KV_KEYS, so a backup does not carry them and a restore keeps this device's answer.
 * 'today.tiles' says what the family wants to see, so it is in BACKUP_KV_KEYS.
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvGetAll, kvSet, kvSetQuietly } from '../db/kv'
import { defaultDeviceMode, parseDeviceMode } from '../device-mode'
import { effectiveDeviceMode } from '../device-mode-store'
import { logError } from '../logger'
import {
  OPEN_ON_CALENDAR,
  parseTodaySettings,
  parseTodayTiles,
  startsOnToday,
  todayOffered,
  WITHOUT_TODAY,
  type TileName,
  type TodayDevice,
  type TodayDeviceSettings,
  type TodayTileSettings,
} from './settings'

export async function loadTodaySettings(d: Driver): Promise<TodayDeviceSettings> {
  return parseTodaySettings(await kvGet(d, KV_KEYS.todayDevice))
}

/** Changes what `changes` names and keeps the rest, in one transaction. */
export async function saveTodaySettings(d: Driver, changes: TodayDeviceSettings): Promise<void> {
  await d.tx(async (t) => {
    await kvSet(t, KV_KEYS.todayDevice, JSON.stringify({ ...(await loadTodaySettings(t)), ...changes }))
  })
}

/** What decides about the device itself: `os` is Platform.OS. */
export interface ThisDevice {
  isPad: boolean
  os: string
}

/**
 * Everything that decides about Today on this device. It only reads, and nothing where Today is not offered. On an iPhone, where nearly nobody turns Today on,
 * that is one statement: HouseholdContext runs it at each change of kv.
 */
export async function loadTodayDevice(d: Driver, { isPad, os }: ThisDevice): Promise<TodayDevice> {
  if (!todayOffered(os)) return { ...WITHOUT_TODAY, offered: false }
  if (!isPad) {
    const kv = await kvGetAll(d, [KV_KEYS.todayDevice, KV_KEYS.deviceMode, KV_KEYS.todayNotice])
    return {
      offered: true,
      isPad,
      mode: parseDeviceMode(kv[KV_KEYS.deviceMode]) ?? defaultDeviceMode(isPad),
      settings: parseTodaySettings(kv[KV_KEYS.todayDevice]),
      noticeSeen: KV_KEYS.todayNotice in kv,
    }
  }
  const [settings, mode, notice] = await Promise.all([loadTodaySettings(d), effectiveDeviceMode(d, { isPad }), kvGet(d, KV_KEYS.todayNotice)])
  return { offered: true, isPad, mode, settings, noticeSeen: notice !== null }
}

/** loadTodayDevice for the start of the app, which must not fail over it: null opens the calendar. */
export async function todayDeviceAtStart(d: Driver, opts: ThisDevice): Promise<TodayDevice | null> {
  try {
    return await loadTodayDevice(d, opts)
  } catch (err) {
    logError('today', err, { op: 'start' })
    return null
  }
}

/** Whether the app opens on Today, read now: for a restore, after which the settings on screen may be older. */
export async function readStartsOnToday(d: Driver, opts: ThisDevice): Promise<boolean> {
  return startsOnToday((await todayDeviceAtStart(d, opts)) ?? WITHOUT_TODAY)
}

/** The notice was answered, and is not shown again. "Keep Today" chooses nothing, so the start still follows the device mode. */
export async function answerTodayNotice(d: Driver, answer: 'today' | 'calendar'): Promise<void> {
  await d.tx(async (t) => {
    await kvSet(t, KV_KEYS.todayNotice, '1')
    if (answer === 'calendar') await kvSet(t, KV_KEYS.todayDevice, JSON.stringify({ ...(await loadTodaySettings(t)), ...OPEN_ON_CALENDAR }))
  })
}

/** An install that is being set up now never opened on another screen, so nothing is new to it. */
export async function skipTodayNotice(d: Driver): Promise<void> {
  await kvSetQuietly(d, KV_KEYS.todayNotice, '1')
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
