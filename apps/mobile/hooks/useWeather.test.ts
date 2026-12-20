/**
 * useWeatherAutoRefresh and useWeather, with the real refresher, a real (in-memory) database and a
 * scripted client. No React renderer is installed, so react's hooks are replaced by a tiny harness
 * (like hooks/useBoardClock.test.ts): slots per call, effects run after a render when their deps
 * changed, and cleanups run before the next effect.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../lib/db/migrations'
import { openNodeDriver } from '../lib/db/testing/node-driver'

const h = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: unknown[]; cleanup?: (() => void) | void }
  const state = { slots: [] as Slot[], index: 0, pending: [] as Array<() => void> }
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  const api = {
    useMemo<T>(fn: () => T, deps: unknown[]) {
      const slot = (state.slots[state.index++] ??= {})
      if (!same(slot.deps, deps)) {
        slot.value = fn()
        slot.deps = deps
      }
      return slot.value as T
    },
    useCallback<T>(fn: T) {
      return fn
    },
    useSyncExternalStore<T>(_subscribe: unknown, get: () => T) {
      state.index++
      return get()
    },
    useEffect(fn: () => (() => void) | void, deps: unknown[]) {
      const slot = (state.slots[state.index++] ??= {})
      if (same(slot.deps, deps)) return
      slot.deps = deps
      state.pending.push(() => {
        slot.cleanup?.()
        slot.cleanup = fn()
      })
    },
  }
  const appState = { current: 'active', listeners: [] as Array<(s: string) => void> }
  const env = { db: null as unknown, selects: [] as Array<((d: unknown) => unknown) | undefined>, query: { settings: null as unknown, cache: null as unknown } }
  return { state, api, appState, env }
})

vi.mock('react', () => h.api)
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return h.appState.current
    },
    addEventListener: (_: string, cb: (s: string) => void) => {
      h.appState.listeners.push(cb)
      return { remove: () => void (h.appState.listeners = h.appState.listeners.filter((l) => l !== cb)) }
    },
  },
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: (o: { select?: (d: unknown) => unknown }) => {
    h.env.selects.push(o.select)
    return { data: o.select ? o.select(h.env.query) : h.env.query }
  },
}))
vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => {}, getItemAsync: async () => null }))
vi.mock('../lib/db/client', () => ({ getDb: async () => h.env.db }))
vi.mock('../lib/logger', () => ({ logError: () => undefined }))

const client = vi.hoisted(() => ({ getForecast: vi.fn() }))
vi.mock('../components/weather/weatherRuntime', async () => {
  const { createWeatherRefresher } = await import('../lib/weather/refresh')
  const { createWeatherStatus } = await import('../lib/weather/status')
  const status = createWeatherStatus()
  let refresher: { d: unknown; r: ReturnType<typeof createWeatherRefresher> } | null = null
  return {
    weatherStatus: status,
    deviceTempUnit: () => 'f',
    getWeatherRefresher: (d: never) => {
      if (!refresher || refresher.d !== d) refresher = { d, r: createWeatherRefresher({ d, client, now: () => Date.now(), deviceUnit: 'f', status }) }
      return refresher.r
    },
  }
})

const { useWeather, useWeatherAutoRefresh, WEATHER_CHECK_MS } = await import('./useWeather')
const { saveWeatherSettings, loadWeatherSettings } = await import('../lib/weather/settings')
const { loadWeatherCache, saveWeatherCache, STALE_AFTER_MS } = await import('../lib/weather/cache')
const { weatherStatus } = await import('../components/weather/weatherRuntime')

const A = { name: 'Denver', lat: 39.74, lon: -104.98 }
const B = { name: 'Paris', lat: 48.85, lon: 2.35 }
const DAYS = [{ date: '2026-12-20', code: 0, high: 54, low: 38 }]
const OK = { ok: true, days: DAYS, zone: { name: 'America/Denver', offsetSeconds: -25200 } }
const BAD = { ok: false, code: 'server_error', message: 'The weather service had a problem. Try again later.' }

let db: ReturnType<typeof openNodeDriver>

/** Render useWeatherAutoRefresh with the settings now in the database, and run the effects it queued. */
async function render(ready = true) {
  h.env.query = { settings: await loadWeatherSettings(db), cache: await loadWeatherCache(db) }
  h.state.index = 0
  useWeatherAutoRefresh(ready)
  for (const run of h.state.pending.splice(0)) run()
}
const unmount = () => {
  for (const slot of h.state.slots) slot?.cleanup?.()
  h.state.slots = []
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0)
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-20T15:00:00.000Z'))
  db = openNodeDriver()
  await runMigrations(db)
  h.env.db = db
  h.state.slots = []
  h.appState.current = 'active'
  h.appState.listeners = []
  client.getForecast.mockReset()
  weatherStatus.clear()
})
afterEach(() => {
  unmount()
  vi.useRealTimers()
  db.close()
})

describe('useWeatherAutoRefresh: only the settings are read', () => {
  it('selects the settings, so a forecast save leaves the selected value unchanged', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: null, place: A })
    h.env.selects = []
    await render()
    const select = h.env.selects[0]
    expect(select).toBeTypeOf('function')
    const settings = await loadWeatherSettings(db)
    const before = { settings, cache: null }
    const after = { settings, cache: { fetchedAt: 1, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS, zone: null } }
    // react-query keeps the previous result when a selected value is unchanged, so no re-render follows a cache-only change.
    expect(select?.(after)).toBe(select?.(before))
  })
})

describe('useWeatherAutoRefresh: a settings change during a fetch', () => {
  it('A in flight, settings change to B, effect cleanup aborts, and the refresh fetches B', async () => {
    const seen: number[] = []
    client.getForecast.mockImplementation(async (p: { lat: number }, _u: string, o: { signal: AbortSignal }) => {
      seen.push(p.lat)
      if (seen.length === 1) return new Promise((resolve) => o.signal.addEventListener('abort', () => resolve({ ok: false, code: 'cancelled', message: 'Cancelled.' })))
      return OK
    })
    await saveWeatherSettings(db, { enabled: true, unit: null, place: A })
    await render()
    await settle()
    expect(seen).toEqual([39.74])

    await saveWeatherSettings(db, { enabled: true, unit: null, place: B })
    await render() // the deps changed: the cleanup aborts A's request, the new effect refreshes
    await settle()
    expect(seen).toEqual([39.74, 48.85])
    expect(await loadWeatherCache(db)).toMatchObject({ lat: 48.85, lon: 2.35 })
  })

  it('a change of unit during a fetch fetches the new unit', async () => {
    const units: string[] = []
    client.getForecast.mockImplementation(async (_p: unknown, unit: string, o: { signal: AbortSignal }) => {
      units.push(unit)
      if (units.length === 1) return new Promise((resolve) => o.signal.addEventListener('abort', () => resolve({ ok: false, code: 'cancelled', message: 'Cancelled.' })))
      return OK
    })
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: A })
    await render()
    await settle()
    await saveWeatherSettings(db, { enabled: true, unit: 'c', place: A })
    await render()
    await settle()
    expect(units).toEqual(['f', 'c'])
  })
})

describe('useWeatherAutoRefresh: the hour rule on failures', () => {
  it.each([
    ['a 5xx', BAD],
    ['a 429', { ok: false, code: 'rate_limited', message: 'Too many.' }],
    ['a timeout', { ok: false, code: 'timeout', message: 'Too long.' }],
  ])('after %s, foreground and 30 minute ticks make no new request until an hour has passed', async (_n, failure) => {
    client.getForecast.mockResolvedValue(failure)
    await saveWeatherSettings(db, { enabled: true, unit: null, place: A })
    await render()
    await settle()
    expect(client.getForecast).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(WEATHER_CHECK_MS) // 30 minutes: a timer tick
    expect(client.getForecast).toHaveBeenCalledTimes(1)
    h.appState.listeners.forEach((l) => l('background'))
    h.appState.listeners.forEach((l) => l('active')) // a foreground
    await settle()
    expect(client.getForecast).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(WEATHER_CHECK_MS) // 60 minutes since the attempt
    expect(client.getForecast.mock.calls.length).toBe(2)
    expect(STALE_AFTER_MS).toBe(2 * WEATHER_CHECK_MS)
  })

  it('does nothing while weather is off, not ready, or the app is in the background', async () => {
    client.getForecast.mockResolvedValue(OK)
    await saveWeatherSettings(db, { enabled: false, unit: null, place: A })
    await render()
    await settle()
    unmount()
    await saveWeatherSettings(db, { enabled: true, unit: null, place: A })
    await render(false)
    await settle()
    unmount()
    h.appState.current = 'background'
    await render()
    await vi.advanceTimersByTimeAsync(WEATHER_CHECK_MS * 3)
    expect(client.getForecast).not.toHaveBeenCalled()
  })

  it('stops the timer and cancels the request on unmount', async () => {
    let signal: AbortSignal | undefined
    client.getForecast.mockImplementation(async (_p: unknown, _u: string, o: { signal: AbortSignal }) => {
      signal = o.signal
      return new Promise(() => undefined)
    })
    await saveWeatherSettings(db, { enabled: true, unit: null, place: A })
    await render()
    await settle()
    unmount()
    expect(signal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(h.appState.listeners).toHaveLength(0)
  })
})

describe('useWeather', () => {
  const view = async () => {
    h.env.query = { settings: await loadWeatherSettings(db), cache: await loadWeatherCache(db) }
    h.state.index = 0
    return useWeather()
  }

  it('converts a forecast saved in the other unit on the device, and does not need a connection', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'c', place: A })
    await saveWeatherCache(db, { fetchedAt: 1, lat: 39.74, lon: -104.98, unit: 'f', days: [{ date: '2026-12-20', code: 0, high: 54, low: 14 }], zone: null })
    const v = await view()
    expect(v.unit).toBe('c')
    expect(v.days).toEqual([{ date: '2026-12-20', code: 0, high: 12, low: -10 }])
  })

  it('returns one stable empty array when there is no forecast, and the failure only for the chosen place', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: A })
    const a = await view()
    const b = await view()
    expect(a.days).toBe(b.days)
    expect(a.days).toHaveLength(0)
    weatherStatus.set({ place: '1,1', code: 'x', message: 'old place', at: 1 })
    expect((await view()).failure).toBeNull()
    weatherStatus.set({ place: '39.74,-104.98', code: 'server_error', message: 'm', at: 1 })
    expect((await view()).failure?.message).toBe('m')
  })
})
