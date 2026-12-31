import { useCallback } from 'react'
import { Alert, Platform } from 'react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import type { TodayBand } from '../lib/screensaver/settings'
import { bandDefault } from '../lib/screensaver/today-band'
import {
  goesBackToToday,
  moreIsOnToday,
  OPEN_ON_CALENDAR,
  owesTodayNotice,
  showsToday,
  startsOnToday,
  WITHOUT_TODAY,
  type TileName,
  type TodayDevice,
  type TodayDeviceSettings,
  type TodayTileSettings,
} from '../lib/today/settings'
import { answerTodayNotice, loadTodayDevice, loadTodayTiles, saveTodaySettings, saveTodayTile } from '../lib/today/store'
import { isPadDevice } from './useDeviceMode'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const TODAY_DEVICE_KEY = ['today-device'] as const

const shown = (device: TodayDevice) => ({
  show: showsToday(device),
  moreOnToday: moreIsOnToday(device),
  start: startsOnToday(device),
  goBack: goesBackToToday(device),
  notice: owesTodayNotice(device),
  band: bandDefault(device),
})

interface TodaySettings {
  show: boolean
  /** More is a button on Today and has no tab. */
  moreOnToday: boolean
  start: boolean
  goBack: boolean
  notice: boolean
  band: TodayBand
  loading: boolean
}

/**
 * Whether this device shows the Today tab, opens on it, goes back to it and still owes the notice about the start, and
 * what its screensaver shows of Today until somebody chooses (`band`)
 * (docs/specs/today-screen.md 5 to 7; kv, this device only). HouseholdContext reads it before the first screen. Until then all are false (the band is off) and
 * `loading` is true. Nothing is read here while `enabled` is false, nor on an iPhone: there HouseholdContext reads it
 * once for everybody, so that a phone without Today reads no more than before it could have it.
 */
export function useTodaySettings(enabled = true): TodaySettings {
  const reads = isPadDevice()
  // The selected object keeps its identity while its values do, so a caller is drawn again only when one of them changes.
  const query = useQuery({
    queryKey: TODAY_DEVICE_KEY,
    queryFn: async () => loadTodayDevice(await getDb(), { isPad: reads, os: Platform.OS }),
    enabled: reads && enabled,
    placeholderData: WITHOUT_TODAY,
    select: shown,
  })
  const { show, moreOnToday, start, goBack, notice, band } = query.data ?? shown(WITHOUT_TODAY)
  return {
    show,
    moreOnToday,
    start,
    goBack,
    notice,
    band,
    get loading() {
      return query.isPlaceholderData
    },
  }
}

/**
 * Whether the Today tab shows, as last read, for a handler that wants to lead back there. Reads and subscribes to nothing,
 * so a screen that asks behaves as before while Today is off.
 */
export function useTodayShownNow(): () => boolean {
  const queryClient = useQueryClient()
  return useCallback(() => {
    return showsToday(queryClient.getQueryData<TodayDevice>(TODAY_DEVICE_KEY) ?? WITHOUT_TODAY)
  }, [queryClient])
}

/** Shows `change` at once and then writes it; the bus confirms it. What could not be written is taken back, and said. */
function useChangeTodayDevice() {
  const queryClient = useQueryClient()
  return useCallback(
    async (change: (device: TodayDevice) => TodayDevice, write: () => Promise<void>) => {
      const before = queryClient.getQueryData<TodayDevice>(TODAY_DEVICE_KEY)
      queryClient.setQueryData<TodayDevice>(TODAY_DEVICE_KEY, (was) => was && change(was))
      try {
        await write()
        // Nothing was known to change, and a value that was stored already tells nobody: then it is read here.
        if (!before) queryClient.setQueryData(TODAY_DEVICE_KEY, await loadTodayDevice(await getDb(), { isPad: isPadDevice(), os: Platform.OS }))
      } catch (err) {
        logError('today', err, { op: 'save' })
        // An iPhone does not read it again by itself (useTodaySettings).
        queryClient.setQueryData(TODAY_DEVICE_KEY, before)
        await queryClient.invalidateQueries({ queryKey: TODAY_DEVICE_KEY })
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
      }
    },
    [queryClient]
  )
}

/** Turns the Today tab of this device, or the start on it, on or off. */
export function useSetTodayDevice(): (changes: TodayDeviceSettings) => Promise<void> {
  const change = useChangeTodayDevice()
  return useCallback(
    (changes) =>
      change(
        (was) => ({ ...was, settings: { ...was.settings, ...changes } }),
        async () => saveTodaySettings(await getDb(), changes)
      ),
    [change]
  )
}

/** Answers the notice that the app now opens on Today: keep that, or open on the calendar from now on. */
export function useAnswerTodayNotice(): (answer: 'today' | 'calendar') => Promise<void> {
  const change = useChangeTodayDevice()
  return useCallback(
    (answer) =>
      change(
        (was) => ({ ...was, noticeSeen: true, settings: answer === 'calendar' ? { ...was.settings, ...OPEN_ON_CALENDAR } : was.settings }),
        async () => answerTodayNotice(await getDb(), answer)
      ),
    [change]
  )
}

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const TODAY_TILES_KEY = ['today-tiles'] as const

const EVERY_TILE: TodayTileSettings = {}

/**
 * Which tiles the Today screen shows (kv; carried by backups); undefined until read, so that a tile that is switched
 * off is never read. A read that failed shows every tile rather than an empty screen.
 */
export function useTodayTiles(enabled: boolean): TodayTileSettings | undefined {
  const { data, isError } = useQuery({
    queryKey: TODAY_TILES_KEY,
    queryFn: async () => loadTodayTiles(await getDb()),
    enabled,
  })
  return data ?? (isError ? EVERY_TILE : undefined)
}

/** Turns one tile of the Today screen on or off. */
export function useSetTodayTile(): (name: TileName, on: boolean) => Promise<void> {
  const queryClient = useQueryClient()
  return useCallback(
    async (name: TileName, on: boolean) => {
      // Show it at once; the write follows and the bus confirms it.
      queryClient.setQueryData<TodayTileSettings>(TODAY_TILES_KEY, (was) => ({ ...was, [name]: on }))
      try {
        await saveTodayTile(await getDb(), name, on)
      } catch (err) {
        logError('today', err, { op: 'save-tile' })
        await queryClient.invalidateQueries({ queryKey: TODAY_TILES_KEY })
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
      }
    },
    [queryClient]
  )
}
