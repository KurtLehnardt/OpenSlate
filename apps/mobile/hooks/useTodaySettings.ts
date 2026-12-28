import { useCallback } from 'react'
import { Alert } from 'react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import { logError } from '../lib/logger'
import { showsToday, TODAY_DEFAULTS, type TileName, type TodayDeviceSettings, type TodayTileSettings } from '../lib/today/settings'
import { loadTodaySettings, loadTodayTiles, saveTodaySettings, saveTodayTile } from '../lib/today/store'
import { isPadDevice } from './useDeviceMode'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const TODAY_DEVICE_KEY = ['today-device'] as const

/**
 * Whether this device shows the Today tab (docs/specs/today-screen.md 6; kv, this device only). Until the first read has
 * finished `show` is false and `loading` true. On a device that is not offered Today nothing is read.
 */
export function useTodaySettings(): { show: boolean; loading: boolean } {
  const offered = isPadDevice()
  // A caller that reads only `show` is not drawn again when the first read says what the placeholder said.
  const query = useQuery({
    queryKey: TODAY_DEVICE_KEY,
    queryFn: async () => loadTodaySettings(await getDb()),
    enabled: offered,
    placeholderData: TODAY_DEFAULTS,
    select: (settings) => showsToday(settings, { isPad: offered }),
  })
  return {
    show: query.data ?? false,
    get loading() {
      return offered && query.isPlaceholderData
    },
  }
}

/**
 * Whether the Today tab shows, as last read, for a handler that wants to lead back there. Reads and subscribes to nothing,
 * so a screen that asks behaves as before while Today is off.
 */
export function useTodayShownNow(): () => boolean {
  const queryClient = useQueryClient()
  return useCallback(
    () => showsToday(queryClient.getQueryData<TodayDeviceSettings>(TODAY_DEVICE_KEY) ?? TODAY_DEFAULTS, { isPad: isPadDevice() }),
    [queryClient]
  )
}

/** Turns the Today tab of this device on or off. */
export function useSetShowToday(): (show: boolean) => Promise<void> {
  const queryClient = useQueryClient()
  return useCallback(
    async (show: boolean) => {
      // Show it at once; the write follows and the bus confirms it.
      queryClient.setQueryData(TODAY_DEVICE_KEY, { show })
      try {
        await saveTodaySettings(await getDb(), { show })
      } catch (err) {
        logError('today', err, { op: 'save' })
        await queryClient.invalidateQueries({ queryKey: TODAY_DEVICE_KEY })
        Alert.alert('Could not save', err instanceof Error ? err.message : 'Please try again.')
      }
    },
    [queryClient]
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
