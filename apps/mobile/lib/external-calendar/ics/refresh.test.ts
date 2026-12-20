import { describe, expect, it } from 'vitest'
import { EMPTY_CALENDAR_MESSAGE, RETRY_AFTER_ERROR_MS, STALE_AFTER_MS, TRUNCATED_CALENDAR_MESSAGE, createRefresher, endsLikeCalendar, isStale } from './refresh'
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

describe('F5 the 30 minute timer finds the subscription stale', () => {
  it('refreshes on every 30 minute tick, even though a refresh takes a moment (ticks 0, 30, 60, 90)', async () => {
    let clock = 0
    let fetches = 0
    const store = makeFakeStore([makeSub()], { s1: { body: GOOGLE(), fetched_at: at(-999) } })
    const refresher = createRefresher({
      store,
      now: () => new Date(T0.getTime() + clock),
      fetch: async () => {
        fetches++
        clock += 1500 // the download itself takes a moment
        return { ok: true, notModified: true }
      },
    })
    const fetched: boolean[] = []
    for (const tick of [0, 30, 60, 90]) {
      clock = tick * MIN
      const before = fetches
      await refresher.refreshStale()
      fetched.push(fetches > before)
    }
    expect(fetched).toEqual([true, true, true, true])
  })

  it('records the time the attempt started, not when it finished', async () => {
    const { store, refresher, clock } = setup()
    const started = new Date(clock.now).toISOString()
    await refresher.refresh('s1')
    clock.now += 5000
    expect(store.rows.get('s1')!.last_success_at).toBe(started)
  })

  it('a timer that fires a minute early still refreshes, one that fires 2 minutes early does not', async () => {
    const { refresher, calls, clock } = setup([makeSub({ last_success_at: at(-29) })])
    await refresher.refreshStale()
    expect(calls).toHaveLength(1)
    clock.now = T0.getTime() + 100 * MIN
    const second = setup([makeSub({ last_success_at: at(-28) })])
    await second.refresher.refreshStale()
    expect(second.calls).toHaveLength(0)
  })

  it('isStale without slack is still exact', () => {
    expect(isStale(at(-29.5), T0)).toBe(false)
    expect(isStale(at(-29.5), T0, 60_000)).toBe(true)
  })
})

describe('F9 a download is checked before it replaces the saved copy', () => {
  const OLD = { s1: { body: GOOGLE(), fetched_at: at(-120) } }
  const stale = () => makeSub({ last_success_at: at(-120), etag: '"e0"' })

  it('keeps the last good copy and records the error for a download that was cut off', async () => {
    const cut = GOOGLE().slice(0, GOOGLE().indexOf('END:VCALENDAR'))
    const { store, refresher } = setup([stale()], OLD, [goodFeed({ text: cut })])
    expect(await refresher.refresh('s1')).toEqual({ id: 's1', ok: false, message: TRUNCATED_CALENDAR_MESSAGE })
    expect(store.cache.get('s1')!.body).toBe(GOOGLE())
    expect(store.rows.get('s1')).toMatchObject({ last_error: TRUNCATED_CALENDAR_MESSAGE, last_success_at: at(-120), etag: '"e0"' })
  })

  it('refuses a download with no events when the saved copy had events', async () => {
    const empty = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'
    const { store, refresher } = setup([stale()], OLD, [goodFeed({ text: empty })])
    expect(await refresher.refreshStale()).toEqual([{ id: 's1', ok: false, message: EMPTY_CALENDAR_MESSAGE }])
    expect(store.cache.get('s1')!.body).toBe(GOOGLE())
    expect(store.rows.get('s1')!.last_error).toBe(EMPTY_CALENDAR_MESSAGE)
  })

  it('a manual refresh accepts a genuinely empty calendar, and replaces the saved copy with it', async () => {
    const empty = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'
    for (const call of ['refresh', 'refreshAll'] as const) {
      const { store, refresher } = setup([stale()], OLD, [goodFeed({ text: empty })])
      const out = call === 'refresh' ? await refresher.refresh('s1') : (await refresher.refreshAll())[0]
      expect(out).toEqual({ id: 's1', ok: true })
      expect(store.cache.get('s1')!.body).toBe(empty)
      expect(store.rows.get('s1')!.last_error).toBeNull()
    }
  })

  it('every subscription of one automatic run records the start of the run, however long the feeds take', async () => {
    const { store, refresher, clock } = setup(
      [makeSub({ id: 'a' }), makeSub({ id: 'b' }), makeSub({ id: 'c' })],
      {},
      [
        () => {
          clock.now += 40_000 // each download takes 40 s
          return goodFeed()
        },
      ]
    )
    await refresher.refreshStale()
    for (const id of ['a', 'b', 'c']) expect(store.rows.get(id)!.last_success_at).toBe(T0.toISOString())
    // Thirty minutes after the run began, all three are stale again.
    const next = new Date(T0.getTime() + STALE_AFTER_MS)
    for (const id of ['a', 'b', 'c']) expect(isStale(store.rows.get(id)!.last_success_at, next, 60_000)).toBe(true)
  })

  it('accepts a calendar with no events when the saved copy had none either (or there was no copy)', async () => {
    const empty = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'
    const had = setup([stale()], { s1: { body: empty, fetched_at: at(-120) } }, [goodFeed({ text: empty })])
    expect(await had.refresher.refresh('s1')).toEqual({ id: 's1', ok: true })
    const none = setup([makeSub()], {}, [goodFeed({ text: empty })])
    expect(await none.refresher.refresh('s1')).toEqual({ id: 's1', ok: true })
  })

  it('endsLikeCalendar needs END:VCALENDAR at the end, ignoring trailing blank space and case', () => {
    expect(endsLikeCalendar('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n\r\n')).toBe(true)
    expect(endsLikeCalendar('begin:vcalendar\nend:vcalendar')).toBe(true)
    expect(endsLikeCalendar('BEGIN:VCALENDAR\r\nEND:VCALENDAR' + ' \r\n\0\0 '.repeat(100))).toBe(true)
    expect(endsLikeCalendar('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' + 'x'.repeat(5000))).toBe(false)
    expect(endsLikeCalendar('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:cut')).toBe(false)
  })
})

describe('F15 a cancelled request is not a failure', () => {
  function gated() {
    const store = makeFakeStore([makeSub()], { s1: { body: GOOGLE(), fetched_at: at(-120) } })
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const seen: AbortSignal[] = []
    const refresher = createRefresher({
      store,
      now: () => T0,
      fetch: async (_url, opts) => {
        seen.push(opts.signal!)
        await Promise.race([gate, new Promise<void>((r) => opts.signal!.addEventListener('abort', () => r()))])
        return opts.signal!.aborted ? { ok: false, code: 'cancelled', message: 'cancelled' } : goodFeed()
      },
    })
    return { store, refresher, release, seen }
  }

  it('an abort from an unmount records no error and does not start the retry pause', async () => {
    const { store, refresher, release } = gated()
    const abort = new AbortController()
    const pending = refresher.refreshStale({ signal: abort.signal })
    await new Promise((r) => setTimeout(r, 5))
    abort.abort()
    const results = await pending
    expect(results[0]).toMatchObject({ ok: false, cancelled: true })
    expect(store.rows.get('s1')!.last_error).toBeNull()
    // The next trigger is not held back by a retry pause.
    release()
    const second = await refresher.refreshStale()
    expect(second.length).toBe(1)
  })

  it('a manual refresh that shares the request is not told "cancelled" when the other caller goes away', async () => {
    const { store, refresher, release, seen } = gated()
    const abort = new AbortController()
    const auto = refresher.refresh('s1', { signal: abort.signal })
    const manual = refresher.refresh('s1')
    await new Promise((r) => setTimeout(r, 5))
    abort.abort()
    expect(await auto).toMatchObject({ ok: false, cancelled: true })
    expect(seen[0].aborted).toBe(false) // the manual caller still waits for it
    release()
    expect(await manual).toEqual({ id: 's1', ok: true })
    expect(store.rows.get('s1')!.last_error).toBeNull()
  })

  it('the request stops when every caller has cancelled', async () => {
    const { refresher, seen } = gated()
    const a = new AbortController()
    const b = new AbortController()
    const p = Promise.all([refresher.refresh('s1', { signal: a.signal }), refresher.refresh('s1', { signal: b.signal })])
    await new Promise((r) => setTimeout(r, 5))
    a.abort()
    expect(seen[0].aborted).toBe(false)
    b.abort()
    expect(seen[0].aborted).toBe(true)
    expect((await p).every((r) => !r.ok && r.cancelled)).toBe(true)
  })
})

describe('F4 R4.9 after a restore', () => {
  it('refreshStale downloads a restored subscription at once, as a full fetch with no validators', async () => {
    // A restored subscription has no fetch state at all: no last success, no validators, no copy.
    const { refresher, calls, store } = setup([makeSub({ last_success_at: null, etag: null, last_modified: null, fetched_at: null })])
    expect(await refresher.refreshStale()).toEqual([{ id: 's1', ok: true }])
    expect(calls).toHaveLength(1)
    expect(calls[0].cache).toBeNull()
    expect(store.cache.get('s1')!.body).toBe(GOOGLE())
  })
})
