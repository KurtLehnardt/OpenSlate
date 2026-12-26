/**
 * Simulated devices for the sync tests (docs/specs/household-sync.md 16.1):
 * each is an in-memory database from lib/db/testing/node-driver.ts, migrated
 * to the current schema, with its own device_id, its own clock and its own
 * SyncEngine on a shared FakeCloudKit.
 *
 * SQLite's own clock writes updated_at when a statement does not set it, so the
 * helpers here always set updated_at from the device's clock: that is how a
 * device's clock shows in its rows.
 *
 * Each device also has its own files (phase 5): a FakeDisk with a documents
 * folder, read through a SyncFileStore as the app's is, so the engine's file step
 * runs in every test as it does on a device.
 */
import type { Driver } from '../../db/driver'
import { createRepos } from '../../db/repos'
import type { Repos } from '../../db/repos/types'
import { MIGRATIONS, runMigrations, type Migration } from '../../db/migrations'
import { openNodeDriver } from '../../db/testing/node-driver'
import type { Direction } from '../../list-sections'
import type { BackupRow } from '../../db/row-validator'
import { MEMBER_COLORS } from '../../member-colors'
import { SYNC_SHAPE_VERSION } from '../codec'
import { SyncEngine, type CycleResult, type SyncEngineOptions } from '../engine'
import { FILE_FOLDER, type SyncFileStore } from '../files'
import { pendingChangeCount } from '../state'
import { ZONE_NAME, type FileKind, type Scope, type ZoneRef } from '../types'
import { FakeDisk, type FakeCloudKit } from './fake-cloudkit'

/** The items and sections with a neighbour above ('up') or below them ('down') to trade places with, sections first. */
export const canStep = (direction: Direction) => `SELECT id, list_id, is_section FROM list_items i WHERE EXISTS
  (SELECT 1 FROM list_items o WHERE o.list_id = i.list_id AND o.is_section = i.is_section AND o.section_id IS i.section_id
     AND (o.sort_order, o.id) ${direction === 'up' ? '<' : '>'} (i.sort_order, i.id)) ORDER BY is_section DESC, id`

/** A device's files as the engine sees them (the app's is components/sync/syncRuntime.ts's). */
export function diskStore(disk: FakeDisk): SyncFileStore {
  const path = (kind: FileKind, name: string) => `${disk.root}/${FILE_FOLDER[kind]}/${name}`
  return {
    path,
    size: async (kind, name) => disk.read(path(kind, name))?.bytes ?? null,
  }
}

export interface DeviceOptions {
  name: string
  /** The Apple ID the device is signed in to. */
  user: string
  scope: Scope
  deviceId?: string
  build?: string
  osVersion?: string
  /** The device's clock at start. */
  start?: string
  migrations?: readonly Migration[]
  engine?: Partial<Omit<SyncEngineOptions, 'db' | 'transport'>>
}

export class SimDevice {
  readonly name: string
  readonly user: string
  readonly scope: Scope
  readonly db: Driver & { close(): void }
  readonly deviceId: string
  readonly ck: FakeCloudKit
  /** The device's own files (phase 5). */
  readonly disk: FakeDisk
  clock: number
  build: string
  osVersion: string
  engine!: SyncEngine
  private engineOpts: Partial<Omit<SyncEngineOptions, 'db' | 'transport'>>
  private lockHeld = false

  constructor(ck: FakeCloudKit, db: Driver & { close(): void }, opts: DeviceOptions & { deviceId: string }) {
    this.ck = ck
    this.db = db
    this.disk = new FakeDisk(`/devices/${opts.name}/Documents`)
    this.name = opts.name
    this.user = opts.user
    this.scope = opts.scope
    this.deviceId = opts.deviceId
    this.clock = Date.parse(opts.start ?? '2026-12-01T10:00:00.000Z')
    this.build = opts.build ?? '1'
    this.osVersion = opts.osVersion ?? '18.0'
    this.engineOpts = opts.engine ?? {}
    this.remake()
  }

  /** Rebuild the engine (an app update: another build, validator or codec). */
  remake(opts: Partial<Omit<SyncEngineOptions, 'db' | 'transport'>> & { build?: string; osVersion?: string } = {}): SyncEngine {
    if (opts.build) this.build = opts.build
    if (opts.osVersion) this.osVersion = opts.osVersion
    this.engineOpts = { ...this.engineOpts, ...opts }
    this.engine = new SyncEngine({
      emit: () => undefined,
      emitAll: () => undefined,
      // A lock of its own: several simulated devices live in one process.
      joinLock: {
        tryStart: () => (this.lockHeld ? false : (this.lockHeld = true)),
        end: () => void (this.lockHeld = false),
      },
      files: diskStore(this.disk),
      ...this.engineOpts,
      db: this.db,
      transport: this.ck.transport(this.user, this.scope, this.disk),
      now: () => new Date(this.clock),
      build: this.build,
      osVersion: this.osVersion,
    })
    return this.engine
  }

  /** Where a file of `kind` lives on this device. */
  filePath(kind: FileKind, name: string): string {
    return `${this.disk.root}/${FILE_FOLDER[kind]}/${name}`
  }

  /** Whether this device has the file. */
  hasFile(kind: FileKind, name: string): boolean {
    return this.disk.read(this.filePath(kind, name)) !== null
  }

  /** A photo added on this device: its file in photos/ (content and size), then its media row. */
  async addPhoto(id: string, opts: { album?: string | null; fileName?: string; bytes?: number; type?: 'photo' | 'video'; household?: string } = {}): Promise<string> {
    const fileName = opts.fileName ?? `${id}.jpg`
    this.disk.write(this.filePath('photo', fileName), `content of ${fileName} from ${this.name}`, opts.bytes)
    await this.insert('media', {
      id,
      household_id: opts.household ?? 'h1',
      album_id: opts.album ?? null,
      type: opts.type ?? 'photo',
      file_name: fileName,
    })
    return fileName
  }

  /** The device's sync_files entries, for assertions. */
  fileQueue(): Promise<{ kind: string; name: string; state: string; known: number }[]> {
    return this.db.all('SELECT kind, name, state, system_fields IS NOT NULL AS known FROM sync_files ORDER BY kind, name')
  }

  /** The device's clock as ISO-8601. */
  iso(): string {
    return new Date(this.clock).toISOString()
  }

  /** Advance the clock (default 1 s) and return the new time. */
  tick(ms = 1000): string {
    this.clock += ms
    return this.iso()
  }

  /** Insert a row with created_at/updated_at from the device clock. */
  async insert(table: string, row: Record<string, unknown>): Promise<void> {
    const at = this.tick()
    const full = { created_at: at, updated_at: at, ...row }
    const cols = Object.keys(full)
    await this.db.run(
      `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      cols.map((c) => full[c as keyof typeof full] as string | number | null)
    )
  }

  /** Update a row, with updated_at from the device clock. */
  async update(table: string, id: string, patch: Record<string, unknown>): Promise<void> {
    const at = this.tick()
    const full = { ...patch, updated_at: at }
    const cols = Object.keys(full)
    await this.db.run(
      `UPDATE "${table}" SET ${cols.map((c) => `"${c}" = ?`).join(', ')} WHERE id = ?`,
      [...cols.map((c) => full[c as keyof typeof full] as string | number | null), id]
    )
  }

  /** What a repository does to list_items, with updated_at from the device clock. Resolves to the rows it wrote. */
  async listChange(run: (repos: Repos) => Promise<unknown>): Promise<string[]> {
    const at = this.tick()
    const before = new Map((await this.all('list_items')).map((r) => [r.id, JSON.stringify({ ...r, updated_at: null })]))
    await run(createRepos(this.db))
    const written = (await this.all('list_items')).filter((r) => before.get(r.id) !== JSON.stringify({ ...r, updated_at: null })).map((r) => String(r.id))
    for (const id of written) await this.db.run('UPDATE list_items SET updated_at = ? WHERE id = ?', [at, id])
    return written
  }

  async remove(table: string, id: string): Promise<void> {
    this.tick()
    await this.db.run(`DELETE FROM "${table}" WHERE id = ?`, [id])
  }

  /**
   * The whole row (every column with its default) that inserting `row` into
   * `table` would give, without keeping it: for planting records in the fake
   * as another device would write them.
   */
  async fullRow(table: string, row: Record<string, unknown>): Promise<BackupRow> {
    const rollback = new Error('rollback')
    let out: BackupRow | null = null
    await this.db
      .tx(async (t) => {
        await t.exec('PRAGMA defer_foreign_keys = ON')
        const at = this.iso()
        const full = { created_at: at, updated_at: at, ...row }
        const cols = Object.keys(full)
        await t.run(
          `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
          cols.map((c) => full[c as keyof typeof full] as string | number | null)
        )
        out = await t.get<BackupRow>(`SELECT * FROM "${table}" WHERE id = ?`, [row.id as string])
        throw rollback
      })
      .catch((err: unknown) => {
        if (err !== rollback) throw err
      })
    return out!
  }

  get(table: string, id: string): Promise<BackupRow | null> {
    return this.db.get<BackupRow>(`SELECT * FROM "${table}" WHERE id = ?`, [id])
  }

  all(table: string): Promise<BackupRow[]> {
    return this.db.all<BackupRow>(`SELECT * FROM "${table}" ORDER BY id`)
  }

  async changeLog(): Promise<{ table_name: string; row_id: string; op: string }[]> {
    return this.db.all('SELECT table_name, row_id, op FROM change_log ORDER BY seq')
  }

  async quarantine(): Promise<{ record_name: string; reason: string; detail: string | null }[]> {
    return this.db.all('SELECT record_name, reason, detail FROM sync_quarantine ORDER BY record_name')
  }

  async kv(key: string): Promise<string | null> {
    return (await this.db.get<{ value: string | null }>('SELECT value FROM kv WHERE key = ?', [key]))?.value ?? null
  }

  /** One sync cycle (or the upload while its marker exists). */
  sync(): Promise<CycleResult> {
    return this.engine.run()
  }

  /** Run until the upload marker is gone (or a run does not finish it). */
  async upload(): Promise<CycleResult> {
    let r: CycleResult = { kind: 'off' }
    for (let i = 0; i < 50; i++) {
      r = await this.engine.run()
      if (r.kind !== 'ok' && r.kind !== 'uploaded') return r
      if (!(await this.kv('sync.upload'))) return r
    }
    return r
  }
}

let deviceCounter = 0

export async function makeDevice(ck: FakeCloudKit, opts: DeviceOptions): Promise<SimDevice> {
  const db = openNodeDriver()
  await runMigrations(db, opts.migrations ?? MIGRATIONS)
  const deviceId = opts.deviceId ?? `dev-${opts.name}-${++deviceCounter}`
  await db.run(`UPDATE kv SET value = ? WHERE key = 'device_id'`, [deviceId])
  return new SimDevice(ck, db, { ...opts, deviceId })
}

/** The owner's household zone. */
export const ownerZone = (owner: string): ZoneRef => ({ zoneName: ZONE_NAME, ownerName: owner })

/** A small household: two members, a list with an item, a task. */
export async function seedHousehold(d: SimDevice, id = 'h1'): Promise<void> {
  await d.insert('households', { id, name: 'Home', timezone: 'America/New_York' })
  await d.insert('members', { id: 'm1', household_id: id, name: 'Mom', role: 'admin', color: MEMBER_COLORS[0] })
  await d.insert('members', { id: 'm2', household_id: id, name: 'Bo', role: 'child', color: MEMBER_COLORS[1] })
  await d.insert('lists', { id: 'l1', household_id: id, name: 'Groceries' })
  await d.insert('list_items', { id: 'li1', list_id: 'l1', text: 'Milk' })
  await d.insert('tasks', { id: 't1', household_id: id, title: 'Dishes', star_value: 2 })
  await d.db.run(`INSERT INTO kv (key, value) VALUES ('onboarding_complete', '1')`)
}

/**
 * The owner turns sync on and finishes the first upload; each other device
 * joins (participants after the share is accepted, devices on the owner's
 * Apple ID through the private database).
 */
export async function setupHousehold(ck: FakeCloudKit, owner: SimDevice, others: readonly SimDevice[] = []): Promise<ZoneRef> {
  const on = await owner.engine.turnOn()
  if (on.kind !== 'uploading') throw new Error(`turnOn: ${JSON.stringify(on)}`)
  const up = await owner.upload()
  if (up.kind !== 'uploaded') throw new Error(`upload: ${JSON.stringify(up)}`)
  const zone = ownerZone(owner.user)
  for (const d of others) {
    if (d.scope === 'shared') ck.share(zone, d.user)
    const joined = await d.engine.join(zone)
    if (joined.kind !== 'joined') throw new Error(`join ${d.name}: ${JSON.stringify(joined)}`)
  }
  return zone
}

/** Sync every device, round after round, until a full round changes nothing (or `rounds` runs out). */
export async function syncUntilQuiet(devices: readonly SimDevice[], rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    let busy = false
    for (const d of devices) {
      const before = await pendingChangeCount(d.db)
      const r = await d.sync()
      if (r.kind === 'error' || r.kind === 'paused' || r.kind === 'turned_off' || r.kind === 'stopped') {
        throw new Error(`${d.name} sync: ${JSON.stringify(r)}`)
      }
      if ((r.kind === 'ok' && (r.applied > 0 || r.pushed > 0)) || before > 0) busy = true
    }
    if (!busy) return
  }
}

/** The owner's wall iPad and the second parent's iPhone (another Apple ID), synced, with the seed household. */
export async function makePair(ck: FakeCloudKit, opts: { ipad?: Partial<DeviceOptions>; phone?: Partial<DeviceOptions>; seed?: (ipad: SimDevice) => Promise<void> } = {}) {
  const ipad = await makeDevice(ck, { name: 'ipad', user: 'owner', scope: 'private', ...opts.ipad })
  const phone = await makeDevice(ck, { name: 'phone', user: 'parent2', scope: 'shared', start: '2026-12-01T10:00:00.500Z', ...opts.phone })
  await seedHousehold(ipad)
  if (opts.seed) await opts.seed(ipad)
  const zone = await setupHousehold(ck, ipad, [phone])
  return { ipad, phone, zone }
}

/** Record names a device's modifyAtomic calls carried, in order (from the fake's call log). */
export function sentNames(ck: FakeCloudKit, user: string, from = 0): string[][] {
  return ck.calls
    .slice(from)
    .filter((c) => c.method === 'modifyAtomic' && c.user === user)
    .map((c) => c.names ?? [])
}

/**
 * Plant a Row record in the fake as another device would write it (bypassing that device's engine): a device of
 * this build by default, or of an older or newer one with `shape`.
 */
export function putRow(ck: FakeCloudKit, zone: ZoneRef, table: string, row: Record<string, unknown>, stamp: string, shape = SYNC_SHAPE_VERSION) {
  return ck.put(zone, `${table}:${String(row.id)}`, 'Row', { t: table, rid: String(row.id), shape, stamp, data: JSON.stringify(row) })
}

/** Record names a device saved (not deleted), across its modifyAtomic calls. */
export function savedNames(ck: FakeCloudKit, user: string, from = 0): string[] {
  return ck.calls
    .slice(from)
    .filter((c) => c.method === 'modifyAtomic' && c.user === user)
    .flatMap((c) => c.saves ?? [])
}
