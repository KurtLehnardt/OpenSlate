/**
 * The household sync runtime (docs/specs/household-sync.md 8.8, 8.10, 11, 12.4;
 * issue #279): the engine and its scheduler, bound to the app's life cycle, and
 * the actions of Settings, Household sharing.
 *
 * Pure TypeScript over injected pieces (the database, the transport for each
 * database scope, the Keychain marker, the app state, the db bus, the app's
 * locks, the screensaver), so the tests run it against FakeCloudKit.
 * components/sync/syncRuntime.ts is the one file that binds it to the platform
 * and to the CloudKit transport (lib/no-cloud-code.test.ts, rule 5), and only in a
 * build made with OPENSLATE_ICLOUD_SYNC=1: in any other build this file is never
 * run, so nothing here reads or writes the database, the Keychain or CloudKit.
 *
 * What it adds to the engine:
 *   - At start, before any engine exists: the copied-device check (#279 F12). A
 *     database copied from another device by an iOS restore or migration keeps
 *     that device's device_id and sync state. Keychain items saved "this device
 *     only" do not travel in a restore or migration, so a database with sync
 *     state whose device marker (its device_id, in this device's Keychain) is
 *     missing or different is a copy: it gets a new device_id and sync is turned
 *     off with a notice, in one transaction. Local data stays, and turning sync
 *     on again goes through the 11.2 choice.
 *   - The startup tombstone compaction (8.4), which the engine also runs after a
 *     successful cycle at most once a day.
 *   - The scheduler (./scheduler.ts) bound to the app state (start, foreground,
 *     background), the db bus (a local write of a synced table) and the
 *     screensaver (a slower timer while it or sleep mode is up), and blocked by
 *     the app's locks. It reads kv sync.enabled before every run, so with sync
 *     off nothing calls the transport (G1).
 *   - `responseLost` is retried exactly as `networkUnavailable` (8.8, 8.9): the
 *     scheduler backs off on every error alike, and nothing here pauses or keeps
 *     an error state for either.
 */
import { ALL_TABLES } from '../db/bus'
import type { Driver } from '../db/driver'
import { KV_KEYS } from '../db/kv-keys'
import { generateId } from '../utils'
import { isSyncTable } from './codec'
import { SyncEngine, type CycleResult, type JoinResult, type SyncEngineOptions, type TurnOnResult } from './engine'
import { createSyncScheduler, type SyncScheduler } from './scheduler'
import {
  compactTombstones,
  hasSyncState,
  kvDelete,
  kvRead,
  pendingChangeCount,
  readStatus,
  readUploadMarker,
  readZone,
  turnOffSync,
  writeStatus,
  type StoredZone,
  type SyncStatus,
  type UploadMarker,
} from './state'
import type { CloudKitCheckReport, Scope, SyncTransport, ZoneRef } from './types'

/**
 * This device's marker in the Keychain: the device_id the database had when it
 * was written, saved "this device only", so it never travels in an iOS restore or
 * migration (and is not in any backup the app makes).
 */
export interface DeviceMarker {
  /** The stored device_id, or null when there is none. Rejects when the Keychain cannot be read. */
  read(): Promise<string | null>
  write(deviceId: string): Promise<void>
}

export interface SyncRuntimeDeps {
  db: Driver
  /** The transport for this device's private (owner, same Apple ID) or shared (participant) database. */
  transport(scope: Scope): SyncTransport
  marker: DeviceMarker
  /** The app build: held-back records and the quarantine recheck key on it. */
  build: string
  osVersion: string
  /** Whether the app is in the foreground, and its changes. */
  appState: { isActive(): boolean; subscribe(fn: (active: boolean) => void): () => void }
  /** The db bus (lib/db/bus.ts). */
  bus: { subscribe(fn: (table: string) => void): () => void }
  /** The engine's emits go here (the db bus), marked so the runtime does not take them for local writes. */
  emit(table: string): void
  emitAll(): void
  /** True while a backup, restore, erase, join or photo import holds its lock. */
  isBlocked(): boolean
  /** True while the screensaver or sleep mode is up: the timer slows down. */
  isDimmed(): boolean
  now?: () => Date
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  onError?(err: unknown): void
  /** The development-only CloudKit check (16.5, item 16); absent in release builds. */
  cloudKitCheck?: () => Promise<CloudKitCheckReport>
  /** Engine options for tests (batch sizes, a join lock of their own). */
  engine?: Partial<Omit<SyncEngineOptions, 'db' | 'transport' | 'now' | 'build' | 'osVersion' | 'emit' | 'emitAll'>>
}

/** What Settings, Household sharing shows. */
export interface SyncView {
  enabled: boolean
  /** A run (a cycle or the upload) is under way. */
  running: boolean
  status: SyncStatus
  /** The first upload or a Replace that is under way (its resume marker). */
  upload: UploadMarker | null
  zone: StoredZone | null
  /** Local changes not in iCloud yet (11.1). */
  pending: number
}

/** The marker could not be written to the Keychain (the device is locked): nothing was turned on. */
export type MarkerFailed = { kind: 'marker_failed' }

export type CopyCheck =
  /** The marker names this database's device_id. */
  | 'same'
  /** No sync state: the marker was (re)written for this database. */
  | 'fresh'
  /** A copy: new device_id, sync off with the device_copied notice. */
  | 'copied'
  /** The Keychain could not be read, or the database has no device_id: nothing was changed. */
  | 'unknown'

/**
 * The copied-device check (#279 F12). Never throws for a Keychain problem: then it
 * changes nothing and answers 'unknown' (the next start checks again).
 */
export async function checkDeviceCopy(d: Driver, marker: DeviceMarker, onError?: (err: unknown) => void): Promise<CopyCheck> {
  const deviceId = await kvRead(d, KV_KEYS.deviceId)
  if (!deviceId) return 'unknown'
  let stored: string | null
  try {
    stored = await marker.read()
  } catch (err) {
    onError?.(err)
    return 'unknown'
  }
  if (stored === deviceId) return 'same'
  if (!(await hasSyncState(d))) {
    try {
      await marker.write(deviceId)
    } catch (err) {
      onError?.(err)
      return 'unknown'
    }
    return 'fresh'
  }
  const next = generateId()
  await d.tx(async (t) => {
    await t.run('UPDATE kv SET value = ? WHERE key = ?', [next, KV_KEYS.deviceId])
    await turnOffSync(t, { notice: 'device_copied' })
  })
  try {
    await marker.write(next)
  } catch (err) {
    // The next start finds no sync state (only the notice) and writes it then.
    onError?.(err)
  }
  return 'copied'
}

export interface SyncRuntime {
  /** App start: the copied-device check, the tombstone compaction, then the scheduler. Runs once. */
  start(): Promise<void>
  /** Stop every timer and listener (tests, a database that goes away). */
  stop(): void
  view(): Promise<SyncView>
  /** Called after every run and action; returns the unsubscribe function. */
  subscribe(fn: () => void): () => void
  /** Turn on (7.2): the first upload, or what the person has to choose. */
  turnOn(): Promise<TurnOnResult | MarkerFailed>
  /** Use the household in iCloud (11.2, 7.5): join through the engine (12.4). */
  useHouseholdInICloud(zone: ZoneRef): Promise<JoinResult | MarkerFailed>
  /** Replace iCloud with this device's data (11.2); the caller asked for confirmation and the PIN. */
  replace(zone: ZoneRef): Promise<TurnOnResult | MarkerFailed>
  /** Delete the household from iCloud (7.2 step 4, 11.1); the caller asked for confirmation and the PIN. */
  deleteFromICloud(zone: ZoneRef): Promise<void>
  /** Turn off sync on this device (11.1): local data stays. */
  turnOff(): Promise<void>
  /** Sync now: a run at once, or the one under way. Null when nothing ran (sync off, or a lock held). */
  syncNow(): Promise<CycleResult | null>
  /** Forget the notice of a turn-off the person did not ask for. */
  dismissNotice(): Promise<void>
  /** The development-only CloudKit check; null when this build has none. */
  cloudKitCheck(): Promise<CloudKitCheckReport | null>
}

export function createSyncRuntime(deps: SyncRuntimeDeps): SyncRuntime {
  const db = deps.db
  const now = deps.now ?? (() => new Date())
  const listeners = new Set<() => void>()
  const engines = new Map<Scope, SyncEngine>()
  let started: Promise<void> | null = null
  let stopped = false
  let running = false
  // The copied-device check has answered (same, fresh or copied). Until it has (the
  // Keychain could not be read at start), every run checks again first and calls nothing.
  let copyChecked = false
  let unsubscribe: (() => void)[] = []

  const notify = () => {
    for (const fn of [...listeners]) {
      try {
        fn()
      } catch (err) {
        deps.onError?.(err)
      }
    }
  }

  // Tables the engine itself just announced: the bus delivers them on its next flush
  // (a setTimeout 0 that the emit has scheduled by now), and they are not local
  // writes to push. Forgotten right after that flush.
  const own = new Set<string>()
  const markOwn = (table: string) => {
    own.add(table)
    setTimeout(() => own.delete(table), 0)
  }
  const engineEmit = (table: string) => {
    deps.emit(table)
    markOwn(table)
  }
  const engineEmitAll = () => {
    deps.emitAll()
    markOwn(ALL_TABLES)
  }

  /** One engine per database scope, made after the copied-device check (the engine keeps the device_id). */
  const engine = (scope: Scope): SyncEngine => {
    let e = engines.get(scope)
    if (!e) {
      e = new SyncEngine({
        ...deps.engine,
        db,
        transport: deps.transport(scope),
        now,
        build: deps.build,
        osVersion: deps.osVersion,
        emit: engineEmit,
        emitAll: engineEmitAll,
      })
      engines.set(scope, e)
    }
    return e
  }

  /**
   * Answer the copied-device check if start could not (the Keychain was unreadable):
   * false while it still cannot. A copy found now is turned off, and the engines,
   * which keep the device_id, are made again.
   */
  const settleCopyCheck = async (): Promise<{ ok: boolean; copied: boolean }> => {
    if (copyChecked) return { ok: true, copied: false }
    const c = await checkDeviceCopy(db, deps.marker, deps.onError)
    if (c === 'unknown') return { ok: false, copied: false }
    copyChecked = true
    if (c === 'copied') engines.clear()
    return { ok: true, copied: c === 'copied' }
  }

  /** The engine for the zone this device syncs (phase 3: the owner's private database, unless a zone says otherwise). */
  const current = async (): Promise<SyncEngine> => engine((await readZone(db))?.scope ?? 'private')

  const scheduler: SyncScheduler = createSyncScheduler({
    db,
    run: async () => {
      running = true
      notify()
      try {
        const check = await settleCopyCheck()
        if (!check.ok) return { kind: 'error', code: 'keychainUnavailable' }
        if (check.copied) return { kind: 'turned_off', notice: 'device_copied' }
        return await (await current()).run()
      } finally {
        running = false
        // The next timer is set from the result: slower while the screensaver is up.
        scheduler.setDimmed(deps.isDimmed())
        notify()
      }
    },
    isBlocked: deps.isBlocked,
    setTimer: deps.setTimer,
    clearTimer: deps.clearTimer,
    onError: deps.onError,
  })

  /**
   * Make sure the Keychain names this database before sync state is written (a
   * turn-on, a join, a Replace), after the copied-device check has answered: a copy
   * must never get a marker that names the original's device_id.
   */
  const ensureMarker = async (): Promise<boolean> => {
    if (!(await settleCopyCheck()).ok) return false
    const deviceId = await kvRead(db, KV_KEYS.deviceId)
    if (!deviceId) return false
    try {
      if ((await deps.marker.read()) !== deviceId) await deps.marker.write(deviceId)
      return (await deps.marker.read()) === deviceId
    } catch (err) {
      deps.onError?.(err)
      return false
    }
  }

  const kick = () => {
    void scheduler.runNow()
  }

  const ready = () => started ?? Promise.resolve()

  return {
    start() {
      if (started) return started
      started = (async () => {
        try {
          copyChecked = (await checkDeviceCopy(db, deps.marker, deps.onError)) !== 'unknown'
          await compactTombstones(db, now())
        } catch (err) {
          deps.onError?.(err)
        }
        if (stopped) return
        unsubscribe = [
          deps.appState.subscribe((active) => (active ? scheduler.foreground() : scheduler.background())),
          deps.bus.subscribe((table) => {
            if (own.has(table)) return
            if (table === ALL_TABLES || isSyncTable(table)) scheduler.localWrite()
          }),
        ]
        scheduler.setDimmed(deps.isDimmed())
        if (deps.appState.isActive()) scheduler.start()
        notify()
      })()
      return started
    },

    stop() {
      stopped = true
      scheduler.stop()
      for (const u of unsubscribe) u()
      unsubscribe = []
    },

    async view() {
      const [enabled, status, upload, zone, pending] = await Promise.all([
        kvRead(db, KV_KEYS.syncEnabled),
        readStatus(db),
        readUploadMarker(db),
        readZone(db),
        pendingChangeCount(db),
      ])
      return { enabled: enabled === '1', running, status, upload, zone, pending }
    },

    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },

    async turnOn() {
      await ready()
      if (!(await ensureMarker())) return { kind: 'marker_failed' }
      try {
        const r = await engine('private').turnOn()
        if (r.kind === 'uploading') kick()
        return r
      } finally {
        notify()
      }
    },

    async useHouseholdInICloud(zone) {
      await ready()
      if (!(await ensureMarker())) return { kind: 'marker_failed' }
      try {
        const r = await (await current()).join(zone)
        if (r.kind === 'joined') kick()
        return r
      } finally {
        notify()
      }
    },

    async replace(zone) {
      await ready()
      if (!(await ensureMarker())) return { kind: 'marker_failed' }
      try {
        const r = await engine('private').replace(zone)
        if (r.kind === 'uploading') kick()
        return r
      } finally {
        notify()
      }
    },

    async deleteFromICloud(zone) {
      await ready()
      try {
        await engine('private').deleteHouseholdFromCloud(zone)
      } finally {
        notify()
      }
    },

    async turnOff() {
      await turnOffSync(db)
      notify()
    },

    syncNow() {
      return scheduler.runNow()
    },

    async dismissNotice() {
      if ((await kvRead(db, KV_KEYS.syncEnabled)) === '1') {
        if ((await readStatus(db)).notice) await writeStatus(db, { notice: null })
      } else {
        // Sync is off: the notice was all that was left of it.
        await kvDelete(db, KV_KEYS.syncStatus)
      }
      notify()
    },

    async cloudKitCheck() {
      return deps.cloudKitCheck ? deps.cloudKitCheck() : null
    },
  }
}
