import { useEffect, useState } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { deviceTimeZone, refreshDeviceTimeZone } from '../lib/wallclock'

/**
 * The device's zone, read again when the app comes back to the front: it may have travelled, or the person changed it
 * in Settings. For a screen that holds Dates whose local fields name a day (lib/calendar-day-link.ts dayKeyDate): in
 * another zone they name another day, so they have to be made again from their keys.
 */
export function useDeviceTimeZone(): string {
  const [zone, setZone] = useState(deviceTimeZone)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state !== 'active') return
      // The cache in lib/wallclock.ts is dropped at the same event, maybe after this listener.
      refreshDeviceTimeZone()
      setZone(deviceTimeZone())
    })
    return () => sub.remove()
  }, [])
  return zone
}
