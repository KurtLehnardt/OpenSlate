/**
 * When sync runs (docs/specs/household-sync.md 8.8) and the G1 gate: with
 * sync off, app start, foreground, local writes and timers never call the
 * transport.
 */
import { describe, expect, it, vi } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, seedHousehold } from './testing/device'
import { createSyncScheduler, FOREGROUND_INTERVAL_MS, FOREGROUND_MIN_GAP_MS, LOCAL_WRITE_DELAY_MS, DIMMED_INTERVAL_MS, MAX_BACKOFF_MS } from './scheduler'
import { turnOffSync, writeStatus } from './state'
import type { CycleResult } from './engine'

/** A manual timer queue. */
function timers() {
  const queue: { fn: () => void; ms: number; id: number }[] = []
  let next = 0
  return {
    queue,
    setTimer: (fn: () => void, ms: number) => {
      const id = ++next
      queue.push({ fn, ms, id })
      return id
    },
    clearTimer: (h: unknown) => {
      const i = queue.findIndex((t) => t.id === h)
      if (i >= 0) queue.splice(i, 1)
    },
    /** Fire every pending timer once; resolves after their runs settle. */
    async fireAll(settle: () => Promise<unknown>) {
      for (const t of queue.splice(0)) t.fn()
      await settle()
    },
    /** Wait until a run that started by itself (the foreground) has set the next timer. */
    async untilScheduled() {
      for (let i = 0; i < 50 && queue.length === 0; i++) await new Promise((r) => setTimeout(r, 0))
    },
  }
}

describe('sync off means no call (G1)', () => {
  it('app start, foreground, local writes and timers: the transport is never called', async () => {
    const ck = new FakeCloudKit()
    const d = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
    await seedHousehold(d)
    const t = timers()
    const s = createSyncScheduler({ db: d.db, run: () => d.engine.run(), isBlocked: () => false, setTimer: t.setTimer, clearTimer: t.clearTimer })
    s.start()
    await s.runNow()
    s.background()
    s.foreground()
    await s.runNow()
    for (let i = 0; i < 5; i++) {
      await d.insert('list_items', { id: `x${i}`, list_id: 'l1', text: 'x' })
      s.localWrite()
      await t.fireAll(() => s.runNow())
    }
    s.setDimmed(true)
    await t.fireAll(() => s.runNow())
    s.stop()
    expect(ck.calls).toEqual([])
  })

  it('the engine itself makes no call while sync is off', async () => {
    const ck = new FakeCloudKit()
    const d = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private' })
    await seedHousehold(d)
    expect(await d.engine.run()).toEqual({ kind: 'off' })
    expect(await d.engine.cycle()).toEqual({ kind: 'off' })
    expect(await d.engine.runUpload()).toEqual({ kind: 'off' })
    expect(ck.calls).toEqual([])
  })

  it('turning sync off stops every later run before any call', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    const s = createSyncScheduler({ db: phone.db, run: () => phone.engine.run(), isBlocked: () => false, setTimer: t.setTimer, clearTimer: t.clearTimer })
    s.start()
    await s.runNow()
    const from = ck.calls.length
    await turnOffSync(phone.db)
    s.localWrite()
    await t.fireAll(() => s.runNow())
    s.foreground()
    await s.runNow()
    s.stop()
    expect(ck.calls.slice(from)).toEqual([])
  })
})

describe('when sync runs', () => {
  it('runs at start and on the foreground interval; a local write runs about 3 s later; dimmed slows the timer', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    const runs: CycleResult[] = []
    const s = createSyncScheduler({
      db: phone.db,
      run: async () => {
        const r = await phone.engine.run()
        runs.push(r)
        return r
      },
      isBlocked: () => false,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
    })
    s.start()
    await s.runNow()
    expect(runs.length).toBeGreaterThanOrEqual(1)
    expect(t.queue.map((q) => q.ms)).toEqual([FOREGROUND_INTERVAL_MS])
    s.localWrite()
    expect(t.queue.map((q) => q.ms)).toEqual([LOCAL_WRITE_DELAY_MS])
    s.setDimmed(true)
    await t.fireAll(() => s.runNow())
    expect(t.queue.map((q) => q.ms)).toEqual([DIMMED_INTERVAL_MS])
    s.background()
    expect(t.queue).toEqual([])
    s.stop()
  })

  it('never runs while a backup, restore, erase, join or photo import holds its lock', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    let blocked = true
    const s = createSyncScheduler({ db: phone.db, run: () => phone.engine.run(), isBlocked: () => blocked, setTimer: () => null, clearTimer: () => undefined })
    const from = ck.calls.length
    expect(await s.runNow()).toBeNull()
    expect(ck.calls.length).toBe(from)
    blocked = false
    expect((await s.runNow())?.kind).toBe('ok')
    s.stop()
  })

  it('backs off exponentially up to 15 minutes, and waits at least retryAfterSeconds', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    const s = createSyncScheduler({ db: phone.db, run: () => phone.engine.run(), isBlocked: () => false, setTimer: t.setTimer, clearTimer: t.clearTimer })
    s.foreground()
    await s.runNow()
    t.queue.splice(0)
    ck.network = false
    const delays: number[] = []
    for (let i = 0; i < 12; i++) {
      await s.runNow()
      delays.push(t.queue[0].ms)
    }
    expect(delays.slice(0, 4)).toEqual([5_000, 10_000, 20_000, 40_000])
    expect(Math.max(...delays)).toBe(15 * 60_000)
    ck.network = true
    ck.inject({ method: 'fetchDatabaseChanges', code: 'requestRateLimited', retryAfterSeconds: 3600 })
    await s.runNow()
    expect(t.queue[0].ms).toBe(3_600_000)
    s.stop()
  })
})

describe('waiting after an error (8.8, #330 N1, #331)', () => {
  it('a local write never shortens the backoff; CloudKit\'s retryAfterSeconds holds for every run, the foreground and Sync now included', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    const now = () => phone.clock
    const s = createSyncScheduler({ db: phone.db, run: () => phone.engine.run(), isBlocked: () => false, setTimer: t.setTimer, clearTimer: t.clearTimer, now })
    s.foreground()
    await s.runNow()
    // No network: the backoff (5 s after the first failure) is not cut short by a local write.
    ck.network = false
    await s.runNow()
    expect(t.queue.map((q) => q.ms)).toEqual([5_000])
    const before = ck.calls.length
    s.localWrite()
    expect(t.queue.map((q) => q.ms)).toEqual([5_000])
    expect(ck.calls.length).toBe(before)
    ck.network = true
    ck.inject({ method: 'fetchDatabaseChanges', code: 'requestRateLimited', retryAfterSeconds: 120 })
    expect(await s.runNow()).toEqual({ kind: 'error', code: 'requestRateLimited', retryAfterSeconds: 120 })
    expect(t.queue.map((q) => q.ms)).toEqual([120_000])
    s.localWrite()
    expect(t.queue.map((q) => q.ms)).toEqual([120_000])
    // The foreground inside the window makes no call: the timer is set for its end.
    const from = ck.calls.length
    s.background()
    expect(t.queue).toEqual([])
    s.foreground()
    await t.untilScheduled()
    expect(ck.calls.length).toBe(from)
    expect(t.queue.map((q) => q.ms)).toEqual([120_000])
    // Sync now inside the window makes no call: sync.status.retryAt is honoured, and the timer is set for its end.
    phone.clock += 30_000
    expect(await s.runNow()).toBeNull()
    expect(ck.calls.length).toBe(from)
    expect(t.queue.map((q) => q.ms)).toEqual([90_000])
    // Once it has passed, it runs.
    phone.clock += 91_000
    expect((await s.runNow())?.kind).toBe('ok')
    expect(ck.calls.length).toBeGreaterThan(from)
    s.stop()
  })

  it('#331 item 1: after a run of failures offline (a 15-minute backoff), back on a network the foreground syncs at once and pushes the edits made meanwhile', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck)
    const t = timers()
    const s = createSyncScheduler({ db: phone.db, run: () => phone.engine.run(), isBlocked: () => false, setTimer: t.setTimer, clearTimer: t.clearTimer, now: () => phone.clock })
    s.foreground()
    await s.runNow()
    ck.network = false
    for (let i = 0; i < 9; i++) {
      expect((await s.runNow())?.kind).toBe('error')
      phone.clock += 1_000
    }
    expect(t.queue.map((q) => q.ms)).toEqual([MAX_BACKOFF_MS])
    // An edit made offline: a local write still waits for the backoff.
    await phone.insert('list_items', { id: 'li-offline', list_id: 'l1', text: 'Made offline' })
    s.localWrite()
    expect(t.queue[0].ms).toBeGreaterThan(14 * 60_000)
    // The app goes to the background; back on Wi-Fi, it is opened again a minute later.
    s.background()
    phone.clock += 60_000
    ck.network = true
    const from = ck.calls.length
    s.foreground()
    await t.untilScheduled()
    expect(ck.calls.length).toBeGreaterThan(from)
    expect(ck.rowNames(zone)).toContain('list_items:li-offline')
    // It succeeded: no backoff left, the ordinary interval follows, and a local write runs about 3 s later again.
    expect(t.queue.map((q) => q.ms)).toEqual([FOREGROUND_INTERVAL_MS])
    s.localWrite()
    expect(t.queue.map((q) => q.ms)).toEqual([LOCAL_WRITE_DELAY_MS])
    s.stop()
  })

  it('#331 item 2: a retryAt further ahead than an hour (the clock was moved back after it was written) holds no run; one within the hour still does', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    const s = createSyncScheduler({ db: phone.db, run: () => phone.engine.run(), isBlocked: () => false, setTimer: t.setTimer, clearTimer: t.clearTimer, now: () => phone.clock })
    s.foreground()
    await s.runNow()
    ck.inject({ method: 'fetchDatabaseChanges', code: 'requestRateLimited', retryAfterSeconds: 60 })
    expect((await s.runNow())?.kind).toBe('error')
    expect(JSON.parse((await phone.kv('sync.status'))!).retryAt).toBe(new Date(phone.clock + 60_000).toISOString())
    // Still inside CloudKit's wait: Sync now makes no call.
    let from = ck.calls.length
    expect(await s.runNow()).toBeNull()
    expect(ck.calls.length).toBe(from)
    // The clock is moved back two days: retryAt is now two days ahead and is ignored, so Sync now runs.
    phone.clock -= 2 * 24 * 60 * 60_000
    from = ck.calls.length
    expect((await s.runNow())?.kind).toBe('ok')
    expect(ck.calls.length).toBeGreaterThan(from)
    // A retryAt written within the hour is still honoured, by every trigger.
    await writeStatus(phone.db, { retryAt: new Date(phone.clock + 59 * 60_000).toISOString() })
    from = ck.calls.length
    expect(await s.runNow()).toBeNull()
    s.background()
    s.foreground()
    await t.untilScheduled()
    expect(ck.calls.length).toBe(from)
    expect(t.queue.map((q) => q.ms)).toEqual([59 * 60_000])
    // One more than an hour ahead: ignored.
    await writeStatus(phone.db, { retryAt: new Date(phone.clock + 61 * 60_000).toISOString() })
    expect((await s.runNow())?.kind).toBe('ok')
    expect(ck.calls.length).toBeGreaterThan(from)
    s.stop()
  })

  it('#331 N1 (#341): a retryAfterSeconds of two hours is kept as one hour in retryAt, so the foreground and Sync now still wait for it; after the hour, they run', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    const s = createSyncScheduler({ db: phone.db, run: () => phone.engine.run(), isBlocked: () => false, setTimer: t.setTimer, clearTimer: t.clearTimer, now: () => phone.clock })
    s.foreground()
    await s.runNow()
    ck.inject({ method: 'fetchDatabaseChanges', code: 'serviceUnavailable', retryAfterSeconds: 7200 })
    expect(await s.runNow()).toEqual({ kind: 'error', code: 'serviceUnavailable', retryAfterSeconds: 7200 })
    expect(JSON.parse((await phone.kv('sync.status'))!).retryAt).toBe(new Date(phone.clock + 60 * 60_000).toISOString())
    expect(t.queue.map((q) => q.ms)).toEqual([60 * 60_000])
    // Ten minutes later: the foreground and Sync now make no call.
    phone.clock += 10 * 60_000
    const from = ck.calls.length
    s.background()
    s.foreground()
    await t.untilScheduled()
    expect(await s.runNow()).toBeNull()
    expect(ck.calls.length).toBe(from)
    expect(t.queue.map((q) => q.ms)).toEqual([50 * 60_000])
    // The hour is over.
    phone.clock += 50 * 60_000
    expect((await s.runNow())?.kind).toBe('ok')
    expect(ck.calls.length).toBeGreaterThan(from)
    s.stop()
  })

  it('#341 N2: an outage that goes on: a foreground runs at once only when the last failure is 5 s old or more, each such run backs off further, and going back and forth adds no call', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    const s = createSyncScheduler({ db: phone.db, run: () => phone.engine.run(), isBlocked: () => false, setTimer: t.setTimer, clearTimer: t.clearTimer, now: () => phone.clock })
    s.foreground()
    await s.runNow()
    ck.network = false
    expect((await s.runNow())?.kind).toBe('error')
    expect(t.queue.map((q) => q.ms)).toEqual([5_000])
    const backAndForth = async () => {
      const from = ck.calls.length
      s.background()
      s.foreground()
      await t.untilScheduled()
      return ck.calls.length - from
    }
    // Right after the failure: no call; the backoff timer is set again for what is left of it.
    phone.clock += 1_000
    expect(await backAndForth()).toBe(0)
    expect(t.queue.map((q) => q.ms)).toEqual([4_000])
    const delays: number[] = []
    for (let i = 0; i < 4; i++) {
      phone.clock += FOREGROUND_MIN_GAP_MS
      // 5 s after the last failure: the foreground runs, fails, and the backoff grows.
      expect(await backAndForth()).toBeGreaterThan(0)
      delays.push(t.queue[0].ms)
      // Back and forth again at once (a Face ID prompt, the app switcher): no call.
      expect(await backAndForth()).toBe(0)
      expect(await backAndForth()).toBe(0)
    }
    expect(delays).toEqual([10_000, 20_000, 40_000, 80_000])
    s.stop()
  })

  it('a local write made while a run goes on is pushed about 3 s after it, not at the next interval', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    let s: ReturnType<typeof createSyncScheduler> | null = null
    const s2 = createSyncScheduler({
      db: phone.db,
      run: async () => {
        const r = await phone.engine.run()
        s?.localWrite()
        return r
      },
      isBlocked: () => false,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
      now: () => phone.clock,
    })
    s = s2
    s2.foreground()
    await s2.runNow()
    expect(t.queue.map((q) => q.ms)).toEqual([LOCAL_WRITE_DELAY_MS])
    s2.stop()
  })
})

describe('the screensaver going away (#330 N3)', () => {
  it('cuts a 5-minute timer to what is left of the foreground interval; a backoff or CloudKit\'s wait is never cut', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    const s = createSyncScheduler({ db: phone.db, run: () => phone.engine.run(), isBlocked: () => false, setTimer: t.setTimer, clearTimer: t.clearTimer, now: () => phone.clock })
    s.setDimmed(true)
    s.foreground()
    await s.runNow()
    expect(t.queue.map((q) => q.ms)).toEqual([DIMMED_INTERVAL_MS])
    phone.clock += 20_000
    s.setDimmed(false)
    expect(t.queue.map((q) => q.ms)).toEqual([FOREGROUND_INTERVAL_MS - 20_000])
    // Dimmed again and woken again: still counted from when that timer was first set.
    s.setDimmed(true)
    phone.clock += 50_000
    s.setDimmed(false)
    expect(t.queue.map((q) => q.ms)).toEqual([0])
    // Waking with no change, or with a backoff timer waiting, changes nothing.
    s.setDimmed(false)
    expect(t.queue.map((q) => q.ms)).toEqual([0])
    t.queue.splice(0)
    s.setDimmed(true)
    ck.network = false
    expect((await s.runNow())?.kind).toBe('error')
    const backoff = t.queue.map((q) => q.ms)
    s.setDimmed(false)
    expect(t.queue.map((q) => q.ms)).toEqual(backoff)
    s.stop()
  })

  it('#341 N5: not while a run goes on: that run sets the next timer itself, from the foreground interval', async () => {
    const ck = new FakeCloudKit()
    const { phone } = await makePair(ck)
    const t = timers()
    let hold: Promise<void> | null = null
    const s = createSyncScheduler({
      db: phone.db,
      run: async () => {
        if (hold) await hold
        return phone.engine.run()
      },
      isBlocked: () => false,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
      now: () => phone.clock,
    })
    s.setDimmed(true)
    s.foreground()
    await s.runNow()
    expect(t.queue.map((q) => q.ms)).toEqual([DIMMED_INTERVAL_MS])
    // Sync now while the slow timer waits; the screensaver goes away during that run.
    let release: () => void = () => undefined
    hold = new Promise<void>((r) => (release = r))
    phone.clock += 90_000
    const run = s.runNow()
    await new Promise((r) => setTimeout(r, 0))
    s.setDimmed(false)
    expect(t.queue.map((q) => q.ms)).toEqual([DIMMED_INTERVAL_MS])
    hold = null
    release()
    expect((await run)?.kind).toBe('ok')
    expect(t.queue.map((q) => q.ms)).toEqual([FOREGROUND_INTERVAL_MS])
    s.stop()
  })
})

describe('a local write during a run (#561)', () => {
  /** A scheduler whose runs end when the test says so, on a device with sharing on. */
  async function heldRuns() {
    const { phone } = await makePair(new FakeCloudKit())
    const t = timers()
    const ends: (() => void)[] = []
    const s = createSyncScheduler({
      db: phone.db,
      run: () => new Promise<CycleResult>((resolve) => ends.push(() => resolve({ kind: 'ok', applied: 0, pushed: 0 }))),
      isBlocked: () => false,
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
    })
    const begun = (n: number) => vi.waitFor(() => expect(ends).toHaveLength(n))
    return { s, t, ends, begun }
  }

  it('with a second run queued already goes with that run, and no third one is asked for', async () => {
    const { s, t, ends, begun } = await heldRuns()
    s.foreground()
    await begun(1)
    s.localWrite()
    const all = s.runNow()
    ends[0]()
    await begun(2)
    ends[1]()
    await all
    expect(ends).toHaveLength(2)
    expect(t.queue.map((q) => q.ms)).toEqual([FOREGROUND_INTERVAL_MS])
    s.stop()
  })

  it('during the second run is sent by a run about 3 seconds later', async () => {
    const { s, t, ends, begun } = await heldRuns()
    s.foreground()
    await begun(1)
    const all = s.runNow()
    ends[0]()
    await begun(2)
    s.localWrite()
    ends[1]()
    await all
    expect(t.queue.map((q) => q.ms)).toEqual([LOCAL_WRITE_DELAY_MS])
    s.stop()
  })
})

describe('the app locks', () => {
  it('appLocksHeld is true while a backup job (join included) or a photo import holds its lock', async () => {
    const { appLocksHeld } = await import('./scheduler')
    const busy = await import('../backup/busy')
    const photos = await import('../photo-import-lock')
    expect(appLocksHeld()).toBe(false)
    expect(busy.tryStartBackupJob('join')).toBe(true)
    expect(appLocksHeld()).toBe(true)
    busy.endBackupJob('join')
    expect(photos.tryAcquireImportLock()).toBe(true)
    expect(appLocksHeld()).toBe(true)
    photos.releaseImportLock()
    expect(appLocksHeld()).toBe(false)
  })
})
