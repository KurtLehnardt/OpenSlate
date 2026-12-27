import { useCallback, useEffect, useMemo, useRef } from 'react'
import { AppState } from 'react-native'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { getDb } from '../lib/db/client'
import { loadDeviceCalendars, type DeviceCalendar } from '../lib/external-calendar/device/calendars'
import { getCalendarAccess, requestCalendarAccess, type CalendarAccess } from '../lib/external-calendar/device/permission'
import {
  DEFAULT_DEVICE_SETTINGS,
  loadDeviceSettings,
  patchDeviceSettings,
  resolveDeviceSettings,
  type DeviceCalendarSettings,
  type DeviceSettingsPatch,
} from '../lib/external-calendar/device/settings'
import { calendarTargets, defaultTargetId, type CalendarTarget } from '../lib/external-calendar/device/targets'
import { EXTERNAL_EVENTS_KEY, isForegroundTransition } from '../lib/external-calendar/refresh'
import { useHousehold } from '../contexts/HouseholdContext'

/** Query keys; the db bus invalidates the prefix when kv changes (hooks/useLocalInvalidation.ts). */
export const DEVICE_CALENDARS_KEY = 'device-calendars'

/**
 * The calendars are read again after the app was away, when the permission may
 * have changed in iPad Settings. The events on screen are read by
 * useExternalRefresh, so they are asked for here only when the permission did
 * change, which also decides whether there is anything to read at all.
 */
async function rereadAfterForeground(queryClient: QueryClient): Promise<void> {
  const access = () => queryClient.getQueryData([DEVICE_CALENDARS_KEY, 'access'])
  const before = access()
  // A range no screen is on is only marked: what changed in Apple Calendar is read when it is shown again.
  void queryClient.invalidateQueries({ queryKey: [EXTERNAL_EVENTS_KEY], type: 'inactive', refetchType: 'none' })
  await queryClient.invalidateQueries({ queryKey: [DEVICE_CALENDARS_KEY] })
  if (access() !== before) await queryClient.invalidateQueries({ queryKey: [EXTERNAL_EVENTS_KEY] })
}

/**
 * The calendar permission (R1). Read again when the app returns to the
 * foreground, so a change made in iPad Settings shows without a restart.
 */
export function useCalendarAccess(): { access: CalendarAccess | null; request: () => Promise<CalendarAccess> } {
  const queryClient = useQueryClient()
  const { data } = useQuery({ queryKey: [DEVICE_CALENDARS_KEY, 'access'], queryFn: getCalendarAccess })
  const previous = useRef(AppState.currentState)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (isForegroundTransition(previous.current, next)) {
        void rereadAfterForeground(queryClient)
      }
      previous.current = next
    })
    return () => sub.remove()
  }, [queryClient])
  const request = useCallback(async () => {
    const next = await requestCalendarAccess()
    queryClient.setQueryData([DEVICE_CALENDARS_KEY, 'access'], next)
    void queryClient.invalidateQueries({ queryKey: [DEVICE_CALENDARS_KEY, 'list'] })
    void queryClient.invalidateQueries({ queryKey: [EXTERNAL_EVENTS_KEY] })
    return next
  }, [queryClient])
  return { access: data ?? null, request }
}

/** The iPad's calendars, empty until access is granted. */
export function useDeviceCalendars(access: CalendarAccess | null): { calendars: DeviceCalendar[]; loading: boolean } {
  const { data, isLoading } = useQuery({
    queryKey: [DEVICE_CALENDARS_KEY, 'list', access],
    queryFn: loadDeviceCalendars,
    enabled: access === 'granted',
  })
  return { calendars: data ?? [], loading: isLoading }
}

/** The stored settings (R8) and a way to change them. */
export function useDeviceCalendarSettings(): {
  settings: DeviceCalendarSettings
  loading: boolean
  update: (patch: DeviceSettingsPatch) => Promise<DeviceCalendarSettings>
} {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: [DEVICE_CALENDARS_KEY, 'settings'],
    queryFn: async () => loadDeviceSettings(await getDb()),
  })
  const update = useCallback(
    async (patch: DeviceSettingsPatch) => {
      const saved = await patchDeviceSettings(await getDb(), patch)
      queryClient.setQueryData([DEVICE_CALENDARS_KEY, 'settings'], saved)
      return saved
    },
    [queryClient]
  )
  return { settings: data ?? DEFAULT_DEVICE_SETTINGS, loading: isLoading, update }
}

/**
 * The choices of the event form's Calendar field and the one it starts on
 * (R5.1). Just OpenSlate unless access is granted and a writable calendar is
 * selected.
 */
export function useCalendarTargets(): { targets: CalendarTarget[]; defaultId: string; calendars: DeviceCalendar[] } {
  const { members } = useHousehold()
  const { access } = useCalendarAccess()
  const { calendars } = useDeviceCalendars(access)
  const { settings } = useDeviceCalendarSettings()
  return useMemo(() => {
    const resolved = resolveDeviceSettings(settings, calendars, members.map((m) => m.id))
    return {
      targets: calendarTargets(calendars, resolved),
      defaultId: defaultTargetId(calendars, resolved),
      calendars,
    }
  }, [settings, calendars, members])
}
