import { describe, expect, it } from 'vitest'
import { RETRY_AFTER_ERROR_MS, STALE_AFTER_MS, createRefresher, isStale } from './refresh'
import type { FetchFeedResult } from './fetch-feed'
import { GOOGLE } from './testing/fixtures'
import { makeFakeStore, makeSub } from './testing/fake-store'

const MIN = 60_000
const T0 = new Date('2026-12-10T12:00:00.000Z')
const at = (offsetMin: number) => new Date(T0.getTime() + offsetMin * MIN).toISOString()

const goodFeed = (over: Partial<Extract<FetchFeedResult, { ok: true; notModified: false }>> = {}): FetchFeedResult => ({
  ok: true,
  notModified: false,
  text: GOOGLE(),
  etag: '"e1"',
  lastModified: null,
  ...over,
})

function setup(subs = [makeSub()], caches = {}, replies: (FetchFeedResult | ((url: string) => FetchFeedResult))[] = [goodFeed()]) {
  const store = makeFakeStore(subs, caches)
  const clock = { now: T0.getTime() }
  const calls: { url: string; cache: unknown }[] = []
  let active = 0
  let maxActive = 0
  const refresher = createRefresher({
    store,
    now: () => new Date(clock.now),
    fetch: async (url, opts) => {
      calls.push({ url, cache: opts.cache })
      active++
      maxActive = Math.max(maxActive, active)
      await new Promise((r) => setTimeout(r, 1))
      active--
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)]
      return typeof reply === 'function' ? reply(url) : reply
    },
  })
  return { store, refresher, calls, clock, maxActive: () => maxActive }
}

describe('R6.1 the 30 minute rule', () => {
  it('is stale with no success, or a success older than 30 minutes', () => {
    expect(STALE_AFTER_MS).toBe(30 * MIN)
    expect(isStale(null, T0)).toBe(true)
    expect(isStale(at(-29), T0)).toBe(false)
    expect(isStale(at(-30), T0)).toBe(true)
    expect(isStale(at(-90), T0)).toBe(true)
    expect(isStale('garbage', T0)).toBe(true)
  })

  it('a success in the future (clock moved back) is not stale', () => {
    expect(isStale(at(+10), T0)).toBe(false)
  })
})

describe('R6.4 success and failure bookkeeping', () => {
  it('a success stores the copy, validators and time, and clears the error', async () => {
    const { store, refresher } = setup([makeSub({ last_error: 'old problem' })])
    expect(await refresher.refresh('s1')).toEqual({ id: 's1', ok: true })
    expect(store.cache.get('s1')).toEqual({ body: GOOGLE(), fetched_at: T0.toISOString() })
    expect(store.rows.get('s1')).toMatchObject({ etag: '"e1"', last_success_at: T0.toISOString(), last_error: null })
  })

  it('a failure keeps the copy and the old success time and records the reason', async () => {
    const sub = makeSub({ last_success_at: at(-120), etag: '"e0"' })
    const { store, refresher } = setup([sub], { s1: { body: 'OLD', fetched_at: at(-120) } }, [{ ok: false, code: 'offline', message: 'you appear to be offline' }])
    expect(await refresher.refresh('s1')).toEqual({ id: 's1', ok: false, message: 'you appear to be offline' })
    expect(store.cache.get('s1')!.body).toBe('OLD')
    expect(store.rows.get('s1')).toMatchObject({ last_success_at: at(-120), last_error: 'you appear to be offline', etag: '"e0"' })
  })

  it('a 304 keeps the copy, and moves the success time', async () => {
    const { store, refresher, calls } = setup(
      [makeSub({ etag: '"e0"', last_modified: 'Wed, 02 Dec 2026 10:00:00 GMT', last_success_at: at(-60) })],
      { s1: { body: 'KEPT', fetched_at: at(-60) } },
      [{ ok: true, notModified: true }]
    )
    expect(await refresher.refresh('s1')).toEqual({ id: 's1', ok: true })
    expect(calls[0].cache).toEqual({ etag: '"e0"', lastModified: 'Wed, 02 Dec 2026 10:00:00 GMT' })
    expect(store.cache.get('s1')!.body).toBe('KEPT')
    expect(store.rows.get('s1')!.last_success_at).toBe(T0.toISOString())
  })

  it('sends no validators when there is no cached copy, even if the row has some (a restored backup)', async () => {
    const { calls, refresher } = setup([makeSub({ etag: '"stale"', last_modified: 'x' })])
    await refresher.refresh('s1')
    expect(calls[0].cache).toBeNull()
  })

  it('a 304 when there is no cached copy is a failure, because there is nothing to show', async () => {
    const { store, refresher } = setup([makeSub()], {}, [{ ok: true, notModified: true }])
    expect(await refresher.refresh('s1')).toMatchObject({ id: 's1', ok: false })
    expect(store.cache.has('s1')).toBe(false)
    expect(store.rows.get('s1')!.last_success_at).toBeNull()
  })

  it('a download that is not a calendar is a failure and keeps the old copy', async () => {
    const { store, refresher } = setup([makeSub()], { s1: { body: 'OLD', fetched_at: at(-5) } }, [goodFeed({ text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR' }), goodFeed({ text: '<html>x</html>' })])
    expect((await refresher.refresh('s1')).ok).toBe(true) // an empty but valid calendar is fine
    store.cache.set('s1', { body: 'OLD', fetched_at: at(-5) })
    const bad = await refresher.refresh('s1')
    expect(bad).toMatchObject({ ok: false })
    expect(store.cache.get('s1')!.body).toBe('OLD')
    expect(store.rows.get('s1')!.last_error).toBe('that address did not return a valid calendar')
  })

  it('an unknown or deleted subscription is a quiet failure', async () => {
    const { refresher } = setup([])
    expect(await refresher.refresh('nope')).toMatchObject({ ok: false })
  })

  it('a failure never puts the address into the stored error', async () => {
    const { store, refresher } = setup([makeSub()], {}, [{ ok: false, code: 'not_found', message: 'that calendar address was not found' }])
    await refresher.refresh('s1')
    expect(JSON.stringify([...store.rows.values()].map((r) => r.last_error))).not.toContain('SECRETTOKEN')
  })
})

describe('R6.3 one request at a time per subscription', () => {
  it('concurrent refreshes of one subscription share a single request', async () => {
    const { refresher, calls } = setup()
    const [a, b, c] = await Promise.all([refresher.refresh('s1'), refresher.refresh('s1'), refresher.refresh('s1')])
    expect(calls).toHaveLength(1)
    expect(a).toEqual(b)
    expect(b).toEqual(c)
  })

  it('a refresh after the first one finished makes a new request', async () => {
    const { refresher, calls } = setup()
    await refresher.refresh('s1')
    await refresher.refresh('s1')
    expect(calls).toHaveLength(2)
  })
})

describe('R2.8 / R6.2 refreshing many', () => {
  const subs = () => [makeSub({ id: 'a', url: 'https://example.com/a.ics' }), makeSub({ id: 'b', url: 'https://example.com/b.ics' }), makeSub({ id: 'c', url: 'https://example.com/c.ics' })]

  it('refresh all goes one at a time, in order, and one failure does not stop the rest', async () => {
    const { refresher, calls, maxActive, store } = setup(subs(), {}, [
      (url) => (url.endsWith('b.ics') ? { ok: false, code: 'not_found', message: 'not found' } : goodFeed()),
    ])
    const results = await refresher.refreshAll()
    expect(results).toEqual([
      { id: 'a', ok: true },
      { id: 'b', ok: false, message: 'not found' },
      { id: 'c', ok: true },
    ])
    expect(calls.map((c) => c.url)).toEqual(['https://example.com/a.ics', 'https://example.com/b.ics', 'https://example.com/c.ics'])
    expect(maxActive()).toBe(1)
    expect(store.rows.get('c')!.last_success_at).toBe(T0.toISOString())
  })

  it('refresh all skips disabled subscriptions', async () => {
    const { refresher, calls } = setup([makeSub({ id: 'a' }), makeSub({ id: 'b', enabled: false })])
    await refresher.refreshAll()
    expect(calls).toHaveLength(1)
  })

  it('refresh stale refreshes only enabled subscriptions with no success or an old one', async () => {
    const { refresher, calls } = setup([
      makeSub({ id: 'fresh', url: 'https://example.com/fresh.ics', last_success_at: at(-10) }),
      makeSub({ id: 'old', url: 'https://example.com/old.ics', last_success_at: at(-31) }),
      makeSub({ id: 'never', url: 'https://example.com/never.ics' }),
      makeSub({ id: 'off', url: 'https://example.com/off.ics', enabled: false }),
    ])
    const results = await refresher.refreshStale()
    expect(results.map((r) => r.id)).toEqual(['old', 'never'])
    expect(calls).toHaveLength(2)
  })

  it('does not retry a failing subscription more often than every 5 minutes, but a manual refresh always runs', async () => {
    expect(RETRY_AFTER_ERROR_MS).toBe(5 * MIN)
    const { refresher, calls, clock } = setup([makeSub()], {}, [{ ok: false, code: 'offline', message: 'offline' }])
    await refresher.refreshStale()
    expect(calls).toHaveLength(1)
    clock.now += 2 * MIN
    await refresher.refreshStale()
    expect(calls).toHaveLength(1)
    clock.now += 4 * MIN // 6 minutes after the failure
    await refresher.refreshStale()
    expect(calls).toHaveLength(2)
    clock.now += 1 * MIN
    await refresher.refresh('s1') // manual
    expect(calls).toHaveLength(3)
  })

  it('a successful refresh does not start the retry throttle', async () => {
    const { refresher, calls, clock } = setup([makeSub({ last_success_at: at(-60) })])
    await refresher.refreshStale()
    clock.now += 31 * MIN
    await refresher.refreshStale()
    expect(calls).toHaveLength(2)
  })
})
