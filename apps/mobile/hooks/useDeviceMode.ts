import { useCallback } from 'react'
import { Platform } from 'react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import { acknowledgeDeviceModeNotice, loadDeviceMode, saveDeviceMode } from '../lib/device-mode-store'
import type { DeviceMode, DeviceModeState } from '../lib/device-mode'

/** Query key; the db bus invalidates it when kv changes (hooks/useLocalInvalidation.ts). */
export const DEVICE_MODE_KEY = ['device-mode'] as const

/** Whether this is an iPad (the default shared display). */
export const isPadDevice = (): boolean => Platform.OS === 'ios' && Platform.isPad === true

/**
 * The shared display setting (issue #366; kv, this device only). `mode` is
 * 'personal' until the first read finishes. For completions that is the
 * stricter rule: a tap during that moment never completes a chore for someone
 * else without the PIN. For star values and for deleting an event of the
 * device's own calendars it is the LOOSER one, because only a shared display
 * gates those. TaskForm therefore reads the stored mode when it saves
 * (storedDeviceMode); the event delete uses this value, which has long
 * settled by the time someone has opened an event and confirmed.
 * The first read migrates an existing install (lib/device-mode-store.ts).
 */
export function useDeviceMode(): {
  mode: DeviceMode
  shared: boolean
  /** The one-time notice for an existing install is owed. */
  notice: boolean
  loading: boolean
  setMode: (mode: DeviceMode) => Promise<void>
  acknowledgeNotice: () => Promise<void>
} {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: DEVICE_MODE_KEY,
    queryFn: async () => loadDeviceMode(await getDb(), { isPad: isPadDevice() }),
  })
  const setMode = useCallback(
    async (mode: DeviceMode) => {
      const saved = await saveDeviceMode(await getDb(), mode)
      queryClient.setQueryData<DeviceModeState>(DEVICE_MODE_KEY, { mode: saved, notice: false })
    },
    [queryClient]
  )
  const acknowledgeNotice = useCallback(async () => {
    await acknowledgeDeviceModeNotice(await getDb())
    queryClient.setQueryData<DeviceModeState>(DEVICE_MODE_KEY, (prev) => (prev ? { ...prev, notice: false } : prev))
  }, [queryClient])
  const mode = data?.mode ?? 'personal'
  return { mode, shared: mode === 'shared', notice: data?.notice ?? false, loading: isLoading, setMode, acknowledgeNotice }
}
