/**
 * When sync runs (docs/specs/household-sync.md 8.8) and the G1 gate: with
 * sync off, app start, foreground, local writes and timers never call the
 * transport.
 */
import { describe, expect, it } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, seedHousehold } from './testing/device'
import { createSyncScheduler, FOREGROUND_INTERVAL_MS, LOCAL_WRITE_DELAY_MS, DIMMED_INTERVAL_MS } from './scheduler'
import { turnOffSync } from './state'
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
