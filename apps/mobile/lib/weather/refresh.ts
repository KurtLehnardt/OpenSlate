/**
 * Refreshing the cached forecast. The clock and the client are injected so the rules are tested on
 * Node.
 *
 * - Nothing happens while weather is off or no place is chosen.
 * - Nothing is requested while the cache is for the place and under an hour old (the unit does not
 *   matter: the numbers are converted on the device).
 * - A failed fetch keeps the old cache, and is the backoff: the time of the last attempt is kept in
 *   memory for the place and unit, and a refresh that is not asked for by the user (a foreground or a
 *   timer tick) does nothing for an hour after it. It is skipped, not queued. Only `force` (the user
 *   pulled to refresh or tapped Try again) and `ignoreBackoff` (the place or unit was just changed)
 *   ask sooner. Starting the app again forgets the attempt.
 * - Two refreshes for the same place and unit at once share one request, if that request is still
 *   wanted. A request that was cancelled, or is for another place or unit, is never joined: the new
 *   refresh waits for it to settle and then makes its own request. The request is cancelled only
 *   when every caller that shares it has cancelled.
 * - A forecast that arrives after the settings changed (a different place, or weather turned off) is
 *   dropped, not saved.
 */
import type { Driver } from '../db/driver'
import { cacheFits, isFresh, loadWeatherCache, saveWeatherCache, STALE_AFTER_MS } from './cache'
import type { WeatherClient, WeatherErrorCode } from './client'
import { roundCoord } from './place'
import { effectiveUnit, loadWeatherSettings } from './settings'
import { placeKey, type WeatherStatus } from './status'
import type { TempUnit } from './units'

export type RefreshResult =
  | { status: 'off' }
  | { status: 'fresh' }
  | { status: 'backoff' }
  | { status: 'updated' }
  | { status: 'stale' }
  | { status: 'cancelled' }
  | { status: 'failed'; code: WeatherErrorCode | 'error'; message: string }

export interface RefresherDeps {
  d: Driver
  client: Pick<WeatherClient, 'getForecast'>
  now: () => number
  /** The unit for the device region, used when the user has not chosen one. */
  deviceUnit: TempUnit
  /** Where the last failure is kept for the screens (memory only). */
  status?: WeatherStatus
}

export interface RefreshOptions {
  /** The user asked (pull to refresh, Try again): fetch even when the cache is fresh or an attempt failed lately. */
  force?: boolean
  /** The place or unit was just changed: ask even if an attempt for it failed lately. A fresh cache still counts. */
  ignoreBackoff?: boolean
  signal?: AbortSignal
}

const FAILED_RESULT: RefreshResult = { status: 'failed', code: 'error', message: 'The weather could not be updated.' }

interface Entry {
  /** lat,lon,unit the request is for. */
  key: string
  controller: AbortController
  /** Callers that still want the answer (a caller without a signal always does). */
  live: number
  forced: boolean
  /** True once the request is on its way (the cache and backoff checks are behind it). */
  fetching: boolean
  promise: Promise<RefreshResult>
  /** Removes the abort listeners `attach` added, once the request has settled. */
  detach: Array<() => void>
}

export function createWeatherRefresher(deps: RefresherDeps) {
  let inFlight: Entry | null = null
  /** The last network attempt, for the backoff. In memory only. */
  let lastAttempt: { key: string; at: number } | null = null

  /** Counts a caller as wanting the answer until its signal aborts. Cancels the request when nobody does. */
  function attach(e: Entry, signal?: AbortSignal): void {
    if (!signal) {
      e.live++
      return
    }
    if (signal.aborted) return
    e.live++
    const onAbort = () => {
      e.live--
      if (e.live <= 0) e.controller.abort()
    }
    signal.addEventListener('abort', onAbort, { once: true })
    e.detach.push(() => signal.removeEventListener('abort', onAbort))
  }

  /** The entry's answer, or 'cancelled' if this caller's own signal aborts first. */
  function wait(e: Entry, signal?: AbortSignal): Promise<RefreshResult> {
    if (!signal) return e.promise
    if (signal.aborted) return Promise.resolve({ status: 'cancelled' })
    return new Promise((resolve) => {
      const onAbort = () => resolve({ status: 'cancelled' })
      signal.addEventListener('abort', onAbort, { once: true })
      void e.promise.then((r) => {
        signal.removeEventListener('abort', onAbort)
        resolve(r)
      })
    })
  }

  async function run(e: Entry, lat: number, lon: number, unit: TempUnit, o: RefreshOptions): Promise<RefreshResult> {
    const place = { lat, lon }
    const force = o.force === true
    if (!force) {
      const cache = await loadWeatherCache(deps.d)
      if (cache && cacheFits(cache, place) && isFresh(cache, deps.now())) return { status: 'fresh' }
    }
    if (!force && !o.ignoreBackoff && lastAttempt && lastAttempt.key === e.key) {
      const age = deps.now() - lastAttempt.at
      if (age >= 0 && age < STALE_AFTER_MS) return { status: 'backoff' }
    }
    const previous = lastAttempt
    lastAttempt = { key: e.key, at: deps.now() }
    e.fetching = true
    const r = await deps.client.getForecast(place, unit, { signal: e.controller.signal })
    if (!r.ok) {
      if (r.code === 'cancelled') {
        // Not an attempt that counts: nothing was learned about the service.
        lastAttempt = previous
        return { status: 'cancelled' }
      }
      deps.status?.set({ place: placeKey(lat, lon), code: r.code, message: r.message, at: deps.now() })
      return { status: 'failed', code: r.code, message: r.message }
    }
    // The settings may have changed while the request was out. The unit may differ: the cache says which unit it is in.
    // The check and the write are one transaction, so an Erase cannot land between them.
    const saved = await deps.d.tx(async (t) => {
      const now = await loadWeatherSettings(t)
      if (!now.enabled || !now.place || roundCoord(now.place.lat) !== lat || roundCoord(now.place.lon) !== lon) return false
      await saveWeatherCache(t, { fetchedAt: deps.now(), lat, lon, unit, days: r.days, zone: r.zone })
      return true
    })
    if (!saved) return { status: 'stale' }
    deps.status?.clear()
    return { status: 'updated' }
  }

  async function refreshInner(o: RefreshOptions): Promise<RefreshResult> {
    for (;;) {
      const settings = await loadWeatherSettings(deps.d)
      if (!settings.enabled || !settings.place) {
        deps.status?.clear()
        return { status: 'off' }
      }
      if (o.signal?.aborted) return { status: 'cancelled' }
      const lat = roundCoord(settings.place.lat)
      const lon = roundCoord(settings.place.lon)
      const unit = effectiveUnit(settings, deps.deviceUnit)
      const key = `${lat},${lon},${unit}`
      const current = inFlight
      if (!current) {
        // No await between the check above and the assignment below, so two callers cannot both start.
        const e: Entry = { key, controller: new AbortController(), live: 0, forced: o.force === true, fetching: false, promise: null as never, detach: [] }
        attach(e, o.signal)
        e.promise = run(e, lat, lon, unit, o)
          .catch((): RefreshResult => FAILED_RESULT)
          .finally(() => {
            if (inFlight === e) inFlight = null
            for (const f of e.detach.splice(0)) f()
          })
        inFlight = e
        return wait(e, o.signal)
      }
      // Join only a request for the same place and unit that is still wanted, and, for a forced
      // refresh, one that is forced or already out (a request still checking the cache could answer "fresh").
      if (current.key === key && !current.controller.signal.aborted && (!o.force || current.forced || current.fetching)) {
        attach(current, o.signal)
        return wait(current, o.signal)
      }
      // Another place or unit, or a cancelled request: let it settle, then look again.
      await wait(current, o.signal)
      if (o.signal?.aborted) return { status: 'cancelled' }
    }
  }

  return {
    /** Never throws. */
    async refresh(o: RefreshOptions = {}): Promise<RefreshResult> {
      try {
        return await refreshInner(o)
      } catch {
        return FAILED_RESULT
      }
    },
  }
}

export type WeatherRefresher = ReturnType<typeof createWeatherRefresher>
