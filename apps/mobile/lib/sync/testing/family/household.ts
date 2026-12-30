/**
 * A simulated household (issue #416, docs/specs/household-sync.md 16.6): several devices in one process, each with
 * its own database, Keychain, files, clock and network, on one shared FakeCloudKit. Every device runs what the app
 * runs: the startup steps of lib/db/client.ts, the app's repositories, and the real sync runtime of
 * lib/sync/runtime.ts with its scheduler. Nothing here writes a row: people do that, through ./people.ts.
 *
 * Time is the household's own. `wait` moves it and fires the timers the runtimes set, one at a time, so a run is
 * repeatable. A device's clock is that time plus its own error (`skew`), and it is what the device's SQL defaults,
 * its triggers, `new Date()` and the engine see.
 *
 * The module does not import vitest: a test hands it `setDate` (vi.setSystemTime), so that the UI tests of #384 and
 * #391 can use the same household with their own fake timers.
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { createBus, subscribe, type BusListener } from '../../../db/bus'
import { resetDbForTests } from '../../../db/client'
import { CONNECTION_PRAGMAS, createDriver, type Connection, type Driver, type SqlParams } from '../../../db/driver'
import { ensureFreshInstallSecureReset } from '../../../db/kv'
import { compactChangeLog, runMigrations } from '../../../db/migrations'
import { ensurePantryKeys } from '../../../db/pantry-keys'
import { createRepos } from '../../../db/repos'
import type { Repos } from '../../../db/repos/types'
import type { BackupRow } from '../../../db/row-validator'
import { SYNC_TABLES } from '../../codec'
import { FILE_FOLDER } from '../../files'
import { createSyncRuntime, type SyncRuntime } from '../../runtime'
import { SharingError, SyncTransportError, ZONE_NAME, type BatchOp, type DatabaseChanges, type FileKind, type ModifyResult, type ZoneChanges, type ZoneRef } from '../../types'
import { diskStore } from '../device'
import { FakeCloudKit, FakeDisk } from '../fake-cloudkit'
import { useKeychain, type Keychain } from './keychain'

/** A small seeded generator (mulberry32). */
export class Rng {
  private a: number
  constructor(seed: number) {
    this.a = seed >>> 0
  }
  next(): number {
    this.a = (this.a + 0x6d2b79f5) >>> 0
    let t = this.a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  /** 0 to n - 1. */
  int(n: number): number {
    return Math.floor(this.next() * n)
  }
  chance(p: number): boolean {
    return this.next() < p
  }
  pick<T>(from: readonly T[]): T {
    return from[this.int(from.length)]
  }
}

/** Thrown out of a call when the app was closed while the call was under way. */
export class AppClosed extends Error {
  constructor() {
    super('the app was closed')
    this.name = 'AppClosed'
  }
}

const never = <T>() => new Promise<T>(() => undefined)
const macrotask = () => new Promise<void>((done) => setTimeout(done, 0))

/** One start of the app: it ends when the app is closed, and nothing it still had under way ever finishes. */
class Launch {
  dead = false
  /** Close the app after this many more steps (a statement, or either end of a request); null: never. */
  dieIn: number | null = null
  readonly died: Promise<void>
  private end!: () => void
  constructor(private readonly onDeath: () => void) {
    this.died = new Promise((done) => (this.end = done))
  }
  kill(): void {
    if (this.dead) return
    this.dead = true
    this.onDeath()
    this.end()
  }
  /** Counts one step; true when the app is closed now. */
  step(): boolean {
    if (!this.dead && this.dieIn !== null && --this.dieIn < 0) this.kill()
    return this.dead
  }
}

export type RequestHook = (method: string, phase: 'before' | 'after') => void | Promise<void>

export interface FamilyDeviceOptions {
  name: string
  /** The Apple ID the device is signed in to. */
  user: string
  /** How far the device's clock is ahead (ms). */
  skew?: number
}

/** Requests that need no network on a real device. */
const LOCAL_REQUESTS: ReadonlySet<string> = new Set(['accountStatus', 'takePendingInvitation', 'qrCode'])

/** node:sqlite has it since Node 22.13; the installed @types/node (20) does not know it yet. */
type WithFunctions = DatabaseSync & { function(name: string, options: { varargs: boolean }, fn: (...args: unknown[]) => string): void }

const NOW_FORMAT = '%Y-%m-%dT%H:%M:%fZ'

export class FamilyDevice {
  readonly name: string
  readonly user: string
  skew: number
  readonly keychain: Keychain = new Map()
  readonly disk: FakeDisk
  db!: Driver
  repos!: Repos
  rt!: SyncRuntime
  /** Whether the device has a network. */
  online = true
  /** Whether the app is in the foreground. */
  active = false
  /** Called at both ends of every request of this device; a test lets somebody else act there. */
  onRequest: RequestHook | null = null
  /** The next request of this method is answered, but the answer never arrives. */
  loseAnswerOf: string | null = null
  /** How often its app was closed or an answer was lost. */
  breaks = 0
  /** Errors the runtime reported: a bug, never expected. */
  readonly errors: unknown[] = []
  private readonly raw: DatabaseSync
  private readonly statements = new Map<string, StatementSync>()
  private launch: Launch | null = null
  private appListeners = new Set<BusListener>()
  private activeListeners = new Set<(active: boolean) => void>()
  private locked = false

  constructor(
    readonly house: Household,
    opts: FamilyDeviceOptions
  ) {
    this.name = opts.name
    this.user = opts.user
    this.skew = opts.skew ?? 0
    this.disk = new FakeDisk(`/devices/${opts.name.replaceAll(' ', '-')}/Documents`)
    this.raw = new DatabaseSync(':memory:')
    this.raw.exec(CONNECTION_PRAGMAS.join(';\n') + ';')
    // The device's clock in SQL: every DEFAULT and trigger reads the time with this one expression.
    ;(this.raw as WithFunctions).function('strftime', { varargs: true }, (...args) => {
      if (args.length !== 2 || args[0] !== NOW_FORMAT || args[1] !== 'now') throw new Error(`unexpected strftime(${args.join(', ')})`)
      return new Date(this.now()).toISOString()
    })
  }

  /** The device's clock (epoch ms). */
  now(): number {
    return this.house.time + this.skew
  }

  // --- the app's life ------------------------------------------------------------------

  /** Whether the app runs (in the foreground or not). */
  get running(): boolean {
    return this.launch !== null && !this.launch.dead
  }

  /** Start the app: a new driver, new repositories and a new sync runtime on the same database, as lib/db/client.ts and components/sync/syncRuntime.ts do. `onScreen` false: iOS started it for a command. */
  async start({ onScreen = true } = {}): Promise<void> {
    if (this.running) throw new Error(`${this.name}: the app already runs`)
    const launch = new Launch(() => this.onDeath())
    this.launch = launch
    this.db = createDriver(this.connection(launch))
    this.locked = false
    this.active = onScreen
    await this.as(async () => {
      const fresh = !this.installed
      await runMigrations(this.db)
      // Migration 1 draws the device_id from SQLite's own random source; a repeatable run needs one of the seed's.
      if (fresh) this.raw.prepare("UPDATE kv SET value = ? WHERE key = 'device_id'").run(`device-${this.house.devices.indexOf(this)}-${this.name.replaceAll(' ', '-')}`)
      await ensureFreshInstallSecureReset(this.db)
      await ensurePantryKeys(this.db)
      await compactChangeLog(this.db)
      this.repos = createRepos(this.db, {
        releaseMediaFile: (name) => this.disk.remove(this.filePath('photo', name)),
      })
      this.rt = this.runtime(launch)
      await this.rt.start()
    })
    await this.house.settle()
  }

  /** The app goes to the background. */
  async leaveApp(): Promise<void> {
    this.leave()
    await this.house.settle()
  }

  /** The same, without waiting for the sync that is under way: for the middle of a request (`onRequest`). */
  leave(): void {
    if (!this.running || !this.active) return
    this.active = false
    for (const fn of [...this.activeListeners]) fn(false)
  }

  /** The app comes to the foreground, started again if it was closed. */
  async openApp(): Promise<void> {
    if (!this.running) return this.start()
    if (this.active) return
    this.active = true
    await this.as(async () => {
      for (const fn of [...this.activeListeners]) fn(true)
      await this.house.settle()
    })
  }

  /** The app is closed at once, whatever it was doing (iOS, a crash, a flat battery). */
  close(): void {
    this.launch?.kill()
  }

  /** Close the app after `steps` more statements or request ends, wherever that is. */
  closeAfter(steps: number): void {
    if (this.launch) this.launch.dieIn = steps
  }

  /** Forget a closeAfter that did not come to pass. */
  keepOpen(): void {
    if (this.launch) this.launch.dieIn = null
  }

  private onDeath(): void {
    this.breaks++
    this.active = false
    this.rt?.stop()
    this.appListeners = new Set()
    this.activeListeners = new Set()
    this.house.dropTimers(this)
    // The process is gone: SQLite rolls an open transaction back when the file is opened again.
    if (this.raw.isTransaction) this.raw.exec('ROLLBACK')
  }

  /** Run `fn` as this device: its clock, its Keychain and its database are the ones app code reaches. */
  as<T>(fn: () => Promise<T>): Promise<T> {
    return this.house.as(this, fn)
  }

  /** Call the running app (a sync action, a repository); rejects with AppClosed when it is closed meanwhile. */
  call<T>(fn: () => Promise<T>): Promise<T> {
    const launch = this.launch
    if (!launch || launch.dead) return Promise.reject(new AppClosed())
    return this.as(() =>
      Promise.race([
        fn(),
        launch.died.then((): never => {
          throw new AppClosed()
        }),
      ])
    )
  }

  /** Sync now, and wait for the run and what it starts. */
  async sync(): Promise<void> {
    await this.call(() => this.rt.syncNow()).catch((err: unknown) => {
      if (!(err instanceof AppClosed)) throw err
    })
    await this.house.settle()
  }

  // --- what a test reads (never what a person does) ------------------------------------------

  /** Rows of `sql`, read straight from the file, also while the app is closed. */
  read<T = BackupRow>(sql: string, ...params: (string | number)[]): T[] {
    return this.statement(sql)
      .all(...params)
      .map((r) => ({ ...r }) as T)
  }

  kv(key: string): string | null {
    return this.read<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', key)[0]?.value ?? null
  }

  /** Every row of the synced tables, by record name. */
  rows(): Map<string, BackupRow> {
    const out = new Map<string, BackupRow>()
    for (const table of SYNC_TABLES) for (const row of this.read(`SELECT * FROM "${table}"`)) out.set(`${table}:${String(row.id)}`, row)
    return out
  }

  filePath(kind: FileKind, name: string): string {
    return `${this.disk.root}/${FILE_FOLDER[kind]}/${name}`
  }

  /** Whether the app was ever started on this device. */
  get installed(): boolean {
    return this.read("SELECT 1 FROM sqlite_master WHERE name = 'kv'").length > 0
  }

  get syncOn(): boolean {
    return this.installed && this.kv('sync.enabled') === '1'
  }

  // --- the pieces the app is made of ----------------------------------------------------------

  private statement(sql: string): StatementSync {
    let s = this.statements.get(sql)
    if (!s) this.statements.set(sql, (s = this.raw.prepare(sql)))
    return s
  }

  /** As lib/db/testing/node-driver.ts, for one launch: once the app is closed, no statement runs or answers. */
  private connection(launch: Launch): Connection {
    const bind = (params: SqlParams) => params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p))
    const guarded = async <T>(op: () => T): Promise<T> => {
      this.house.activity++
      if (launch.step()) return never<T>()
      return op()
    }
    return {
      run: (sql, params) => guarded(() => ({ changes: Number(this.statement(sql).run(...bind(params)).changes) })),
      all: <T>(sql: string, params: SqlParams) =>
        guarded(() =>
          this.statement(sql)
            .all(...bind(params))
            .map((r) => ({ ...r }) as T)
        ),
      get: <T>(sql: string, params: SqlParams) =>
        guarded(() => {
          const row = this.statement(sql).get(...bind(params))
          return row ? ({ ...row } as T) : null
        }),
      exec: (sql) => guarded(() => this.raw.exec(sql)),
      batch: (sql, rows) =>
        guarded(() => {
          const stmt = this.statement(sql)
          let changes = 0
          for (const params of rows) changes += Number(stmt.run(...bind(params)).changes)
          return { changes }
        }),
      isInTransaction: () => guarded(() => this.raw.isTransaction === true),
    }
  }

  private runtime(launch: Launch): SyncRuntime {
    const bus = createBus()
    const markerKey = 'openslate.sync_device_marker'
    return createSyncRuntime({
      db: this.db,
      transport: (scope) => this.api(launch, this.house.ck.transport(this.user, scope, this.disk), (code) => new SyncTransportError(code)),
      sharing: this.api(launch, this.house.ck.sharing(this.user), (code) => new SharingError(code)),
      marker: {
        read: async () => this.keychain.get(markerKey) ?? null,
        write: async (id) => void this.keychain.set(markerKey, id),
      },
      build: '1',
      osVersion: '18.0',
      appState: {
        isActive: () => this.active,
        subscribe: (fn) => {
          this.activeListeners.add(fn)
          return () => void this.activeListeners.delete(fn)
        },
      },
      bus: {
        subscribe: (fn) => {
          this.appListeners.add(fn)
          const off = bus.subscribe(fn)
          return () => {
            off()
            this.appListeners.delete(fn)
          }
        },
      },
      emit: bus.emit,
      emitAll: bus.emitAll,
      isBlocked: () => this.locked,
      isDimmed: () => false,
      now: () => new Date(this.now()),
      setTimer: (fn, ms) => this.house.setTimer(this, fn, ms),
      clearTimer: (h) => this.house.clearTimer(h as number),
      onError: (err) => this.errors.push(err),
      engine: {
        // The app's one lock (lib/backup/busy.ts) is per process, and here a process holds several devices.
        joinLock: { tryStart: () => (this.locked ? false : (this.locked = true)), end: () => void (this.locked = false) },
      },
      files: diskStore(this.disk),
    })
  }

  /** The device's network: every request takes time, can fail, and the app can be closed at either end of it. */
  private api<T extends object>(launch: Launch, api: T, failure: (code: 'networkUnavailable' | 'responseLost') => Error): T {
    const request = async (method: string, run: () => Promise<unknown>, args: readonly unknown[]): Promise<unknown> => {
      this.house.activity++
      if (launch.step()) return never()
      this.house.pass(40)
      await this.meanwhile(method, 'before')
      if (launch.dead) return never()
      if (!this.online && !LOCAL_REQUESTS.has(method)) throw failure('networkUnavailable')
      const lost = this.loseAnswerOf === method
      if (lost) this.loseAnswerOf = null
      const answer = await run().catch((err: unknown) => {
        this.trace(method, args, err instanceof Error ? err.message : String(err))
        throw err
      })
      this.trace(method, args, lost ? 'the answer is lost' : answer)
      if (lost) this.house.met.lostAnswers++
      if (lost) this.breaks++
      if (method === 'modifyAtomic' && !(answer as ModifyResult).ok) this.house.met.refusedSaves++
      this.house.activity++
      this.house.pass(40)
      await this.meanwhile(method, 'after')
      if (launch.step()) return never()
      if (lost) throw failure('responseLost')
      return method === 'fetchDatabaseChanges' && !this.house.oldDeletionsReported ? this.latestOnly(answer as DatabaseChanges) : answer
    }
    return new Proxy(api, {
      get: (target, key) => {
        const value: unknown = Reflect.get(target, key)
        if (typeof value !== 'function') return value
        const fn = value as (...args: unknown[]) => unknown
        if (key === 'onInvitation') return fn.bind(target)
        return (...args: unknown[]) => request(String(key), async () => fn.apply(target, args), args)
      },
    })
  }

  private async meanwhile(method: string, phase: 'before' | 'after'): Promise<void> {
    if (!this.onRequest) return
    this.house.held++
    try {
      await this.onRequest(method, phase)
    } finally {
      this.house.held--
    }
  }

  /** One request in the diary (Household.traced): what it asked for and what came back, by record name. */
  private trace(method: string, args: readonly unknown[], answer: unknown): void {
    if (!this.house.traced || LOCAL_REQUESTS.has(method) || method === 'resetPublicPermission') return
    const short = (name: string) => name.replace(/(:[0-9a-f]{8})[0-9a-f-]+/g, '$1')
    let what = ''
    if (method === 'modifyAtomic') what = (args[1] as BatchOp[]).map((op) => `${op.kind} ${short(op.name)}${op.kind === 'save' ? ` (${op.fields.stamp})` : ''}`).join(', ')
    if (method === 'saveMeta') what = JSON.stringify(args[1])
    let came = typeof answer === 'string' ? answer : ''
    if (method === 'fetchChanges' && typeof answer === 'object') {
      const page = answer as ZoneChanges
      came = [...page.records.map((r) => `${short(r.name)} (${r.fields.stamp})`), ...page.deleted.map((n) => `gone ${short(n)}`)].join(', ') || 'nothing new'
    }
    if (method === 'modifyAtomic' && typeof answer === 'object') {
      const result = answer as ModifyResult
      came = result.ok ? 'saved' : `refused: ${[...result.conflicts.map((c) => `${short(c.name)} changed`), ...result.gone.map((n) => `${short(n)} gone`), ...result.failed.map((x) => `${short(x.name)} ${x.code}`)].join(', ')}`
    }
    this.house.note(`    · ${this.name} ${method}${what ? ` ${what}` : ''}${came ? ` → ${came}` : ''}`)
  }

  /**
   * The fake lists every event of its database feed, so a phone that left and joined again is told, with its first
   * fetch, that the zone was deleted. A change feed names each zone once, by its latest state, so a zone the user has
   * now is not reported as deleted. `Household.oldDeletionsReported` gives the fake's answer unchanged.
   */
  private latestOnly(answer: DatabaseChanges): DatabaseChanges {
    const gone = (ref: ZoneRef) => {
      const zone = this.house.ck.zone(ref)
      return !zone || (ref.ownerName !== this.user && !zone.participants.has(this.user))
    }
    return { ...answer, deleted: answer.deleted.filter(gone), purged: answer.purged.filter(gone) }
  }

  /** A person's write was announced on the app's bus while this device acted. */
  announce(table: string): void {
    for (const fn of [...this.appListeners]) fn(table)
  }

  /** Free the database (the end of a test). */
  dispose(): void {
    this.close()
    this.raw.close()
  }
}

export interface HouseholdOptions {
  seed?: number
  start?: string
  /** Sets what `new Date()` answers (epoch ms), or gives the real clock back (null). */
  setDate(ms: number | null): void
}

/** Longer waits than this are passed over in one step, as a device that sleeps does. */
const LONG_WAIT_MS = 10 * 60_000

export class Household {
  readonly ck = new FakeCloudKit()
  readonly devices: FamilyDevice[] = []
  readonly rng: Rng
  /** What happened, one line each, for a failure's message. */
  readonly diary: string[] = []
  /** The true time (epoch ms). */
  time: number
  /** Counts statements and requests: nothing is under way when it stands still. */
  activity = 0
  /** How many requests are held up by an `onRequest` that has not finished. */
  held = 0
  /** Called before each moment that passes. */
  onTick: (() => void) | null = null
  /** What came of requests so far, for a test that must have met it. */
  readonly met = { lostAnswers: 0, refusedSaves: 0 }
  /** Whether every request goes into the diary too. */
  traced = false
  /** Whether iCloud still reports the deletion of a zone that the user has again (FamilyDevice.latestOnly). */
  oldDeletionsReported = false
  private readonly setDate: (ms: number | null) => void
  private readonly timers = new Map<number, { device: FamilyDevice; at: number; fn: () => void }>()
  private timerSeq = 0
  private readonly acting: FamilyDevice[] = []
  private readonly unsubscribe: () => void
  private readonly restoreGlobals: () => void

  constructor(opts: HouseholdOptions) {
    this.rng = new Rng(opts.seed ?? 1)
    this.time = Date.parse(opts.start ?? '2026-12-01T14:00:00.000Z')
    this.setDate = opts.setDate
    this.unsubscribe = subscribe((table) => this.acting.at(-1)?.announce(table))
    // Ids come from the seed too (lib/utils.ts generateId): they decide ties, so a run must have the same ones again.
    const ids = new Rng((opts.seed ?? 1) ^ 0x5eed)
    const real = globalThis.crypto.getRandomValues
    globalThis.crypto.getRandomValues = (<T extends ArrayBufferView | null>(array: T): T => {
      if (array) new Uint8Array(array.buffer, array.byteOffset, array.byteLength).forEach((_, i, a) => (a[i] = ids.int(256)))
      return array
    }) as typeof real
    // Node rounds setTimeout(fn, 0) up to a millisecond, and the db bus sets one for every announcement: most of a
    // run would be spent waiting. setImmediate keeps their order and what matters about them, "not before the next macrotask".
    const later = globalThis.setTimeout
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...args: []) => (ms ? later(fn, ms, ...args) : setImmediate(fn, ...args))) as typeof setTimeout
    this.restoreGlobals = () => {
      globalThis.crypto.getRandomValues = real
      globalThis.setTimeout = later
    }
  }

  addDevice(opts: FamilyDeviceOptions): FamilyDevice {
    const d = new FamilyDevice(this, opts)
    this.devices.push(d)
    return d
  }

  /** The zone of the household `owner`'s devices share. */
  zone(owner: string): ZoneRef {
    return { zoneName: ZONE_NAME, ownerName: owner }
  }

  note(line: string): void {
    this.diary.push(`${new Date(this.time).toISOString().slice(5, 19).replace('T', ' ')}  ${line}`)
  }

  // --- time -------------------------------------------------------------------------------

  /** A moment passes (a request, a tap). */
  pass(ms: number): void {
    this.onTick?.()
    this.time += ms
    const d = this.acting.at(-1)
    if (d) this.setDate(d.now())
  }

  /** Wait: every timer that falls due runs, in order, and each run finishes before the next starts. */
  async wait(ms: number): Promise<void> {
    const end = this.time + ms
    if (ms > LONG_WAIT_MS) this.time = end - LONG_WAIT_MS
    for (let fired = 0; ; fired++) {
      if (fired > 5_000) throw new Error('timers never stop')
      const due = [...this.timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
      if (!due) break
      const [id, timer] = due
      this.timers.delete(id)
      this.time = Math.max(this.time, timer.at)
      await timer.device.as(async () => {
        timer.fn()
        await this.settle()
      })
    }
    this.time = Math.max(this.time, end)
  }

  setTimer(device: FamilyDevice, fn: () => void, ms: number): number {
    this.timers.set(++this.timerSeq, { device, at: this.time + ms, fn })
    return this.timerSeq
  }

  clearTimer(id: number): void {
    this.timers.delete(id)
  }

  dropTimers(device: FamilyDevice): void {
    for (const [id, t] of this.timers) if (t.device === device) this.timers.delete(id)
  }

  /**
   * Until nothing is under way: no statement and no request for two rounds of the event loop, and nobody still acting
   * in the middle of a request (except for what waits there itself).
   */
  async settle(): Promise<void> {
    const held = this.held
    for (let quiet = 0, seen = -1; quiet < 2; ) {
      await macrotask()
      quiet = this.activity === seen && this.held <= held ? quiet + 1 : 0
      seen = this.activity
    }
  }

  // --- whose turn it is -----------------------------------------------------------------------

  /** Run `fn` with `device` as the one the app code reaches, then give the turn back. */
  async as<T>(device: FamilyDevice, fn: () => Promise<T>): Promise<T> {
    this.acting.push(device)
    this.turn()
    try {
      return await fn()
    } finally {
      this.acting.splice(this.acting.lastIndexOf(device), 1)
      this.turn()
    }
  }

  private turn(): void {
    const d = this.acting.at(-1)
    if (!d) return this.setDate(null)
    this.setDate(d.now())
    useKeychain(d.keychain)
    resetDbForTests(d.db)
  }

  dispose(): void {
    for (const d of this.devices) d.dispose()
    this.unsubscribe()
    this.restoreGlobals()
    resetDbForTests(null)
    this.setDate(null)
  }
}
