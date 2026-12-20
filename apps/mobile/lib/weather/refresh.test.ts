import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => {},
  getItemAsync: async () => null,
}))

const { loadWeatherCache, saveWeatherCache, STALE_AFTER_MS } = await import('./cache')
const { saveWeatherSettings } = await import('./settings')
const { createWeatherRefresher } = await import('./refresh')
const { createWeatherStatus } = await import('./status')

const DAYS = [{ date: '2026-12-20', code: 0, high: 54, low: 38 }]
const PLACE = { name: 'Denver', lat: 39.74, lon: -104.98 }
const NOW = 5_000_000_000
const ZONE = { name: 'America/Denver', offsetSeconds: -25200 }

describe('R10 and R11 refresh', () => {
  let db: ReturnType<typeof openNodeDriver>
  let now: number
  const getForecast = vi.fn()
  const make = () => createWeatherRefresher({ d: db, client: { getForecast }, now: () => now, deviceUnit: 'f' })
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
    now = NOW
    getForecast.mockReset()
    getForecast.mockResolvedValue({ ok: true, days: DAYS, zone: ZONE })
  })
  afterEach(() => db.close())

  it('does nothing while weather is off, even with a place', async () => {
    await saveWeatherSettings(db, { enabled: false, unit: null, place: PLACE })
    expect(await make().refresh()).toEqual({ status: 'off' })
    expect(getForecast).not.toHaveBeenCalled()
  })

  it('does nothing while weather is on but no place is chosen', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: null, place: null })
    expect(await make().refresh()).toEqual({ status: 'off' })
    expect(getForecast).not.toHaveBeenCalled()
  })

  it('fetches when there is no cache, and saves it with the time and the device unit default', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: null, place: PLACE })
    expect(await make().refresh()).toEqual({ status: 'updated' })
    expect(getForecast).toHaveBeenCalledWith({ lat: 39.74, lon: -104.98 }, 'f', expect.any(Object))
    expect(await loadWeatherCache(db)).toEqual({ fetchedAt: NOW, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS, zone: ZONE })
  })

  it('uses the chosen unit over the device default', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'c', place: PLACE })
    await make().refresh()
    expect(getForecast).toHaveBeenCalledWith(expect.anything(), 'c', expect.anything())
  })

  it('does not fetch when the cache is under an hour old and fits', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW - STALE_AFTER_MS + 1, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS, zone: null })
    expect(await make().refresh()).toEqual({ status: 'fresh' })
    expect(getForecast).not.toHaveBeenCalled()
  })

  it('fetches when the cache is an hour old', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW - STALE_AFTER_MS, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS, zone: null })
    expect((await make().refresh()).status).toBe('updated')
    expect(getForecast).toHaveBeenCalledTimes(1)
  })

  it('fetches when the cache is for another place, even if it is fresh', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'c', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW, lat: 10, lon: 10, unit: 'c', days: DAYS, zone: null })
    expect((await make().refresh()).status).toBe('updated')
  })

  it('does not fetch for a fresh cache in the other unit (it is converted on the device)', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'c', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS, zone: null })
    expect((await make().refresh()).status).toBe('fresh')
    expect(getForecast).not.toHaveBeenCalled()
  })

  it('fetches under force even when fresh', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS, zone: null })
    expect((await make().refresh({ force: true })).status).toBe('updated')
  })

  it('keeps the old cache when the fetch fails, and says it failed', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    const old = { fetchedAt: NOW - 2 * STALE_AFTER_MS, lat: 39.74, lon: -104.98, unit: 'f' as const, days: DAYS, zone: null }
    await saveWeatherCache(db, old)
    getForecast.mockResolvedValue({ ok: false, code: 'offline', message: 'You appear to be offline.' })
    expect(await make().refresh()).toEqual({ status: 'failed', code: 'offline', message: 'You appear to be offline.' })
    expect(await loadWeatherCache(db)).toEqual(old)
  })

  it('reports a cancel as cancelled and keeps the cache', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    getForecast.mockResolvedValue({ ok: false, code: 'cancelled', message: 'Cancelled.' })
    expect((await make().refresh()).status).toBe('cancelled')
    expect(await loadWeatherCache(db)).toBeNull()
  })

  it('never throws when the database or client does', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    getForecast.mockRejectedValue(new Error('boom'))
    expect((await make().refresh()).status).toBe('failed')
  })

  it('two refreshes at once make one request', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    const r = make()
    const [a, b] = await Promise.all([r.refresh(), r.refresh()])
    expect(a).toEqual({ status: 'updated' })
    expect(b).toEqual({ status: 'updated' })
    expect(getForecast).toHaveBeenCalledTimes(1)
  })

  it('does not save a forecast that arrives after the settings changed to another place', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    getForecast.mockImplementation(async () => {
      await saveWeatherSettings(db, { enabled: true, unit: 'f', place: { name: 'Paris', lat: 48.85, lon: 2.35 } })
      return { ok: true, days: DAYS, zone: null }
    })
    expect((await make().refresh()).status).toBe('stale')
    expect(await loadWeatherCache(db)).toBeNull()
  })

  it('does not save a forecast that arrives after weather was turned off', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    getForecast.mockImplementation(async () => {
      await saveWeatherSettings(db, { enabled: false, unit: 'f', place: PLACE })
      return { ok: true, days: DAYS, zone: null }
    })
    expect((await make().refresh()).status).toBe('stale')
    expect(await loadWeatherCache(db)).toBeNull()
  })
})

describe('R11 backoff after a failure (the hour rule holds on failures too)', () => {
  let db: ReturnType<typeof openNodeDriver>
  let now: number
  const getForecast = vi.fn()
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
    now = NOW
    getForecast.mockReset()
    getForecast.mockResolvedValue({ ok: true, days: DAYS, zone: ZONE })
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
  })
  afterEach(() => db.close())
  const make = (status?: ReturnType<typeof createWeatherStatus>) => createWeatherRefresher({ d: db, client: { getForecast }, now: () => now, deviceUnit: 'f', status })
  const FAILURES = [
    ['a 5xx', { ok: false, code: 'server_error', message: 'The weather service had a problem. Try again later.' }],
    ['a 429', { ok: false, code: 'rate_limited', message: 'Too many.' }],
    ['a timeout', { ok: false, code: 'timeout', message: 'Too long.' }],
  ] as const

  it.each(FAILURES)('after %s, foreground and timer ticks within the hour make no request', async (_n, failure) => {
    getForecast.mockResolvedValue(failure)
    const r = make()
    expect((await r.refresh()).status).toBe('failed')
    for (const minutes of [1, 30, 59]) {
      now = NOW + minutes * 60_000
      expect(await r.refresh()).toEqual({ status: 'backoff' })
    }
    expect(getForecast).toHaveBeenCalledTimes(1)
    now = NOW + STALE_AFTER_MS
    expect((await r.refresh()).status).toBe('failed')
    expect(getForecast).toHaveBeenCalledTimes(2)
  })

  it('a pull to refresh (force) asks at once, and a change of place or unit asks at once', async () => {
    getForecast.mockResolvedValue(FAILURES[0][1])
    const r = make()
    await r.refresh()
    now += 1000
    await r.refresh({ force: true })
    expect(getForecast).toHaveBeenCalledTimes(2)
    await r.refresh({ ignoreBackoff: true })
    expect(getForecast).toHaveBeenCalledTimes(3)
    await saveWeatherSettings(db, { enabled: true, unit: 'c', place: PLACE })
    await r.refresh()
    expect(getForecast).toHaveBeenCalledTimes(4) // a different unit is a different key
  })

  it('a cancelled request is not an attempt', async () => {
    getForecast.mockResolvedValueOnce({ ok: false, code: 'cancelled', message: 'Cancelled.' })
    const r = make()
    expect((await r.refresh()).status).toBe('cancelled')
    expect((await r.refresh()).status).toBe('updated')
  })

  it('keeps the last failure in memory and clears it after a success', async () => {
    const status = createWeatherStatus()
    getForecast.mockResolvedValueOnce(FAILURES[0][1])
    const r = make(status)
    await r.refresh()
    expect(status.get()).toMatchObject({ code: 'server_error', place: '39.74,-104.98' })
    await r.refresh({ force: true })
    expect(status.get()).toBeNull()
  })
})

describe('joining an in-flight request', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())
  const B = { name: 'Paris', lat: 48.85, lon: 2.35 }

  /** A client whose first call hangs until aborted (like a slow network) and whose later calls answer. */
  function slowThenFast() {
    const calls: { lat: number; unit: string }[] = []
    const getForecast = vi.fn(async (p: { lat: number; lon: number }, unit: string, o?: { signal?: AbortSignal }) => {
      calls.push({ lat: p.lat, unit })
      if (calls.length === 1) {
        return new Promise((resolve) => o?.signal?.addEventListener('abort', () => resolve({ ok: false, code: 'cancelled', message: 'Cancelled.' })))
      }
      return { ok: true as const, days: DAYS, zone: ZONE }
    })
    return { calls, getForecast }
  }
  const tick = () => new Promise((r) => setTimeout(r, 5))

  it('settings change during a fetch, then abort: the new place is fetched, not the cancelled promise joined', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: null, place: PLACE })
    const { calls, getForecast } = slowThenFast()
    const r = createWeatherRefresher({ d: db, client: { getForecast } as never, now: () => NOW, deviceUnit: 'f' })
    const abort1 = new AbortController()
    const p1 = r.refresh({ signal: abort1.signal })
    await tick()
    await saveWeatherSettings(db, { enabled: true, unit: null, place: B })
    abort1.abort()
    const p2 = r.refresh({ signal: new AbortController().signal, ignoreBackoff: true })
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1.status).toBe('cancelled')
    expect(r2.status).toBe('updated')
    expect(calls.map((c) => c.lat)).toEqual([39.74, 48.85])
    expect(await loadWeatherCache(db)).toMatchObject({ lat: 48.85, lon: 2.35 })
  })

  it('a refresh for the new place started before the abort waits for the old request and then fetches its own', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: null, place: PLACE })
    const { calls, getForecast } = slowThenFast()
    const r = createWeatherRefresher({ d: db, client: { getForecast } as never, now: () => NOW, deviceUnit: 'f' })
    const abort1 = new AbortController()
    const p1 = r.refresh({ signal: abort1.signal })
    await tick()
    await saveWeatherSettings(db, { enabled: true, unit: null, place: B })
    const p2 = r.refresh({ ignoreBackoff: true })
    await tick()
    abort1.abort()
    expect((await p2).status).toBe('updated')
    expect((await p1).status).toBe('cancelled')
    expect(calls.map((c) => c.lat)).toEqual([39.74, 48.85])
  })

  it('callers for the same place and unit share one request, which is cancelled only when all have cancelled', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    let seen: AbortSignal | undefined
    const getForecast = vi.fn(async (_p: unknown, _u: string, o?: { signal?: AbortSignal }) => {
      seen = o?.signal
      return new Promise((resolve) => o?.signal?.addEventListener('abort', () => resolve({ ok: false, code: 'cancelled', message: 'Cancelled.' })))
    })
    const r = createWeatherRefresher({ d: db, client: { getForecast } as never, now: () => NOW, deviceUnit: 'f' })
    const a = new AbortController()
    const b = new AbortController()
    const pa = r.refresh({ signal: a.signal })
    await tick()
    const pb = r.refresh({ signal: b.signal })
    await tick()
    a.abort()
    expect((await pa).status).toBe('cancelled')
    expect(seen?.aborted).toBe(false)
    b.abort()
    expect((await pb).status).toBe('cancelled')
    expect(seen?.aborted).toBe(true)
    expect(getForecast).toHaveBeenCalledTimes(1)
  })

  it('a forced refresh is not answered by a request that is only checking the cache', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    await saveWeatherCache(db, { fetchedAt: NOW, lat: 39.74, lon: -104.98, unit: 'f', days: DAYS, zone: null })
    const getForecast = vi.fn(async () => ({ ok: true as const, days: DAYS, zone: ZONE }))
    const r = createWeatherRefresher({ d: db, client: { getForecast }, now: () => NOW, deviceUnit: 'f' })
    const [a, b] = await Promise.all([r.refresh(), r.refresh({ force: true })])
    expect(a.status).toBe('fresh')
    expect(b.status).toBe('updated')
    expect(getForecast).toHaveBeenCalledTimes(1)
  })
})

describe('refresh round 2', () => {
  let db: ReturnType<typeof openNodeDriver>
  let now: number
  const getForecast = vi.fn()
  const make = () => createWeatherRefresher({ d: db, client: { getForecast }, now: () => now, deviceUnit: 'f' })
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
    now = NOW
    getForecast.mockReset()
    getForecast.mockResolvedValue({ ok: true, days: DAYS, zone: ZONE })
  })
  afterEach(() => db.close())

  it('keeps no abort listeners on a long-lived signal after many refreshes', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    const signal = new AbortController().signal
    let active = 0
    const add = signal.addEventListener.bind(signal)
    const remove = signal.removeEventListener.bind(signal)
    signal.addEventListener = ((t: string, l: never, o?: never) => {
      if (t === 'abort') active++
      add(t, l, o)
    }) as typeof signal.addEventListener
    signal.removeEventListener = ((t: string, l: never, o?: never) => {
      if (t === 'abort') active--
      remove(t, l, o)
    }) as typeof signal.removeEventListener
    const r = make()
    for (let i = 0; i < 25; i++) {
      now += STALE_AFTER_MS + 1
      expect((await r.refresh({ signal, force: true })).status).toBe('updated')
    }
    await Promise.resolve()
    expect(active).toBeLessThanOrEqual(0)
  })

  it('checks the settings and writes the cache in one transaction', async () => {
    await saveWeatherSettings(db, { enabled: true, unit: 'f', place: PLACE })
    const inside: string[] = []
    const spy = new Proxy(db, {
      get(target, prop, recv) {
        if (prop === 'tx') {
          return (fn: (t: typeof db) => Promise<unknown>) =>
            target.tx(async (t) => {
              const wrapped = new Proxy(t, {
                get(tt, p) {
                  const v = Reflect.get(tt, p)
                  return typeof v === 'function' && (p === 'get' || p === 'run') ? (sql: string, ...rest: never[]) => (inside.push(`${String(p)} ${sql.slice(0, 20)}`), v.call(tt, sql, ...rest)) : v
                },
              })
              return fn(wrapped as typeof db)
            })
        }
        return Reflect.get(target, prop, recv)
      },
    })
    const r = createWeatherRefresher({ d: spy as typeof db, client: { getForecast }, now: () => now, deviceUnit: 'f' })
    expect(await r.refresh()).toEqual({ status: 'updated' })
    expect(inside.some((x) => x.startsWith('get'))).toBe(true)
    expect(inside.some((x) => x.startsWith('run'))).toBe(true)
    expect(await loadWeatherCache(db)).not.toBeNull()
  })
})
