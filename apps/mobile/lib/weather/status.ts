/**
 * The last failed forecast request, kept in memory only (never written to the database, never sent
 * anywhere), so the forecast sheet can say why the forecast is old and the calendar chip can show a
 * muted state. It is a tiny external store so React can subscribe to it (useSyncExternalStore).
 * A fixed message from lib/weather/client.ts is all it holds: no address, coordinates or response.
 */
import { roundCoord } from './place'

export interface WeatherFailureInfo {
  /** Which place the failed request was for (placeKey), so a failure for an old place is not shown. */
  place: string
  code: string
  message: string
  /** Epoch milliseconds of the attempt. */
  at: number
}

export interface WeatherStatus {
  get(): WeatherFailureInfo | null
  set(f: WeatherFailureInfo): void
  clear(): void
  subscribe(fn: () => void): () => void
}

/** A key for a place's rounded coordinates. */
export const placeKey = (lat: number, lon: number): string => `${roundCoord(lat)},${roundCoord(lon)}`

export function createWeatherStatus(): WeatherStatus {
  let current: WeatherFailureInfo | null = null
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((fn) => fn())
  return {
    get: () => current,
    set(f) {
      current = f
      emit()
    },
    clear() {
      if (current === null) return
      current = null
      emit()
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
  }
}
