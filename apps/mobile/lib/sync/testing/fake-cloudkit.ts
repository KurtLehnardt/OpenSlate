/**
 * An in-memory CloudKit with the semantics the sync engine depends on
 * (docs/specs/household-sync.md 16.1), for the two- and three-device tests.
 *
 * Modelled: record zones owned by a user and shared with participants;
 * records with change tags from a counter; a zone change feed that returns the
 * latest version of each changed record and the deletions since a token
 * (including records created and deleted between two fetches), in pages with
 * moreComing, with the share record in it; a database change feed that reports
 * deleted and purged zones; ifServerRecordUnchanged saves that fail with
 * serverRecordChanged and the server record; atomic batches, where one failing
 * item fails the whole batch; a delete of a missing record counted as done (the
 * module drops it); a save of a record deleted meanwhile answered unknownItem;
 * limitExceeded above a batch size, halved in order the way the native module
 * does, stopping at the first failing half (inside the one call, or, with
 * `separateHalves`, each half a call of its own that can fail as a whole after
 * an earlier half saved, as the transport sends them); a create-only Meta save and
 * conditional Meta saves; changeTokenExpired on demand; share acceptance,
 * participant removal and zone deletion; per-call and per-record failure
 * injection (quotaExceeded, permissionFailure, participantMayNeedVerification,
 * requestRateLimited with retryAfterSeconds, invalidArguments, ...); a switch
 * that takes the network down; and hooks that run inside a call, so a test can
 * erase or turn off a device while its request is in flight, or crash it
 * between a call and the transaction that records its result.
 */
import {
  RECORD_TYPES,
  SyncTransportError,
  type AccountStatus,
  type BatchOp,
  type CreateMetaResult,
  type DatabaseChanges,
  type MetaFields,
  type ModifyResult,
  type RemoteRecord,
  type SaveMetaResult,
  type Scope,
  type SyncErrorCode,
  type SyncTransport,
  type ZoneChanges,
  type ZoneRef,
  withEarlier,
} from '../types'

type Fields = Record<string, string | number | null>

interface Stored {
  name: string
  type: string
  changeTag: string
  fields: Fields
}

interface FakeZone {
  ref: ZoneRef
  records: Map<string, Stored>
  /** The change feed: one entry per save or delete. */
  events: { seq: number; name: string; deleted: boolean }[]
  seq: number
  /** Bumped by expireTokens(): every older token answers changeTokenExpired. */
  tokenEpoch: number
  participants: Set<string>
  deleted: boolean
}

export type FakeMethod =
  | 'accountStatus'
  | 'findZones'
  | 'createZone'
  | 'deleteZone'
  | 'fetchDatabaseChanges'
  | 'fetchChanges'
  | 'modifyAtomic'
  | 'createMeta'
  | 'fetchMeta'
  | 'saveMeta'

export interface FakeCall {
  user: string
  scope: Scope
  method: FakeMethod
  /** Record names a modifyAtomic call carried, and those it saved (the rest are deletes). */
  names?: string[]
  saves?: string[]
  /** The atomic groups a modifyAtomic call carried (BatchOp.group), each once. */
  groups?: string[]
  /** The number of records in the largest of those groups (0 without one). */
  largestGroup?: number
}

/** A failure to inject. Whole-call failures throw; per-record ones fail the batch (modifyAtomic only). */
export interface Injection {
  method: FakeMethod
  code: string
  /** modifyAtomic: fail only this record (exact name or pattern); the batch fails with it. */
  record?: string | RegExp
  /** modifyAtomic with `record`: fail only its saves, or only its deletes (default both). */
  op?: 'save' | 'delete'
  /** Only calls by this user. */
  user?: string
  retryAfterSeconds?: number
  /** How many times (default 1). */
  times?: number
}

export type FakeHook = (call: FakeCall) => void | Promise<void>

const zoneKey = (z: ZoneRef) => `${z.ownerName}/${z.zoneName}`

export class FakeCloudKit {
  /** Items one request may carry; more answers limitExceeded and the module halves the batch. */
  itemLimit = 400
  /**
   * Each half of a batch halved after limitExceeded goes as a call of its own: logged in
   * `calls`, through the hooks, the network switch and whole-call injections, as the
   * transport sends each half as its own request. A whole-call failure of a later half
   * throws with what the earlier halves saved (SyncTransportError.partial). The request
   * refused as too large runs the before hook and the whole-call injections only.
   */
  separateHalves = false
  network = true
  /** Every call, in order (the "transport never called" spy). */
  readonly calls: FakeCall[] = []
  /** How often each answer that is not a plain success was given (the convergence test reports them). */
  readonly stats = { serverRecordChanged: 0, unknownItem: 0, changeTokenExpired: 0, recordFailures: 0 }
  private readonly zones = new Map<string, FakeZone>()
  /** Per user and scope: the database change feed. */
  private readonly dbEvents = new Map<string, { seq: number; zone: ZoneRef; kind: 'changed' | 'deleted' | 'purged' }[]>()
  private tagSeq = 0
  private injections: (Injection & { left: number })[] = []
  private before: FakeHook | null = null
  private after: FakeHook | null = null
  accountStatuses = new Map<string, AccountStatus>()

  transport(user: string, scope: Scope): SyncTransport {
    return new FakeTransport(this, user, scope)
  }

  /** Fail matching calls; see Injection. */
  inject(i: Injection): void {
    this.injections.push({ ...i, left: i.times ?? 1 })
  }

  clearInjections(): void {
    this.injections = []
  }

  /** Runs before every call is served (an erase while a request is in flight). */
  onBefore(hook: FakeHook | null): void {
    this.before = hook
  }

  /** Runs after a call has taken effect in the cloud, before it returns (a crash before the acknowledgement). */
  onAfter(hook: FakeHook | null): void {
    this.after = hook
  }

  // --- inspection and owner-side actions (tests) -------------------------------

  zone(ref: ZoneRef): FakeZone | undefined {
    const z = this.zones.get(zoneKey(ref))
    return z && !z.deleted ? z : undefined
  }

  record(ref: ZoneRef, name: string): RemoteRecord | null {
    const r = this.zone(ref)?.records.get(name)
    return r ? toRemote(ref, r) : null
  }

  rowNames(ref: ZoneRef): string[] {
    return [...(this.zone(ref)?.records.values() ?? [])].filter((r) => r.type === RECORD_TYPES.row).map((r) => r.name).sort()
  }

  /** The row JSON of every Row record, by name. */
  rows(ref: ZoneRef): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const r of this.zone(ref)?.records.values() ?? []) {
      if (r.type === RECORD_TYPES.row) out[r.name] = JSON.parse(String(r.fields.data))
    }
    return out
  }

  meta(ref: ZoneRef): MetaFields | null {
    const r = this.zone(ref)?.records.get('meta')
    return r ? (r.fields as unknown as MetaFields) : null
  }

  /** Write a record as another device or a damaged participant would (bypasses change tags). */
  put(ref: ZoneRef, name: string, type: string, fields: Fields): RemoteRecord {
    const z = this.mustZone(ref)
    const rec: Stored = { name, type, changeTag: this.nextTag(), fields: { ...fields } }
    z.records.set(name, rec)
    this.event(z, name, false)
    return toRemote(ref, rec)
  }

  remove(ref: ZoneRef, name: string): void {
    const z = this.mustZone(ref)
    if (z.records.delete(name)) this.event(z, name, true)
  }

  /** Share the zone with `user` (zone-wide CKShare) and accept it for them. */
  share(ref: ZoneRef, user: string): void {
    const z = this.mustZone(ref)
    if (!z.records.has('cloudkit.zoneshare')) {
      const share: Stored = { name: 'cloudkit.zoneshare', type: RECORD_TYPES.share, changeTag: this.nextTag(), fields: { publicPermission: 'none' } }
      z.records.set(share.name, share)
      this.event(z, share.name, false)
    }
    z.participants.add(user)
    this.dbEvent(user, 'shared', ref, 'changed')
  }

  removeParticipant(ref: ZoneRef, user: string): void {
    const z = this.mustZone(ref)
    z.participants.delete(user)
    this.dbEvent(user, 'shared', ref, 'deleted')
  }

  /** The owner deletes the zone (Delete the household from iCloud, or iOS Settings). */
  deleteZoneAsOwner(ref: ZoneRef, kind: 'deleted' | 'purged' = 'deleted'): void {
    const z = this.mustZone(ref)
    z.deleted = true
    this.dbEvent(ref.ownerName, 'private', ref, kind)
    for (const p of z.participants) this.dbEvent(p, 'shared', ref, kind)
  }

  /** Every change token issued so far answers changeTokenExpired. */
  expireTokens(ref: ZoneRef): void {
    this.mustZone(ref).tokenEpoch++
  }

  // --- internals ------------------------------------------------------------------

  private nextTag(): string {
    return `tag${++this.tagSeq}`
  }

  private event(z: FakeZone, name: string, deleted: boolean): void {
    z.events.push({ seq: ++z.seq, name, deleted })
  }

  private dbEvent(user: string, scope: Scope, zone: ZoneRef, kind: 'changed' | 'deleted' | 'purged'): void {
    const key = `${user}|${scope}`
    const list = this.dbEvents.get(key) ?? []
    list.push({ seq: list.length + 1, zone, kind })
    this.dbEvents.set(key, list)
  }

  private mustZone(ref: ZoneRef): FakeZone {
    const z = this.zone(ref)
    if (!z) throw new SyncTransportError('zoneNotFound')
    return z
  }

  private async enter(call: FakeCall): Promise<void> {
    this.calls.push(call)
    if (this.before) await this.before(call)
    if (!this.network) throw new SyncTransportError('networkUnavailable')
    const i = this.injections.findIndex((x) => x.method === call.method && !x.record && (!x.user || x.user === call.user) && x.left > 0)
    if (i >= 0) {
      const inj = this.injections[i]
      if (--inj.left <= 0) this.injections.splice(i, 1)
      throw new SyncTransportError(inj.code as SyncErrorCode, inj.code, inj.retryAfterSeconds)
    }
  }

  private async leave(call: FakeCall): Promise<void> {
    if (this.after) await this.after(call)
  }

  /** The zone `user` may use through `scope`, or zoneNotFound. */
  private access(user: string, scope: Scope, ref: ZoneRef): FakeZone {
    const z = this.zone(ref)
    const ok = z && (scope === 'private' ? z.ref.ownerName === user : z.participants.has(user))
    if (!z || !ok) throw new SyncTransportError('zoneNotFound')
    return z
  }

  private recordFailure(user: string, name: string, kind: BatchOp['kind']): { code: string; retryAfterSeconds?: number } | null {
    const i = this.injections.findIndex(
      (x) =>
        x.method === 'modifyAtomic' &&
        x.record !== undefined &&
        (!x.op || x.op === kind) &&
        (!x.user || x.user === user) &&
        x.left > 0 &&
        (typeof x.record === 'string' ? x.record === name : x.record.test(name))
    )
    if (i < 0) return null
    const inj = this.injections[i]
    if (--inj.left <= 0) this.injections.splice(i, 1)
    return { code: inj.code, retryAfterSeconds: inj.retryAfterSeconds }
  }

  // --- the transport calls ----------------------------------------------------------

  async accountStatus(user: string, scope: Scope): Promise<AccountStatus> {
    const call: FakeCall = { user, scope, method: 'accountStatus' }
    await this.enter(call)
    await this.leave(call)
    return this.accountStatuses.get(user) ?? 'available'
  }

  async findZones(user: string, scope: Scope): Promise<{ private: ZoneRef[]; shared: ZoneRef[] }> {
    const call: FakeCall = { user, scope, method: 'findZones' }
    await this.enter(call)
    const zones = [...this.zones.values()].filter((z) => !z.deleted)
    await this.leave(call)
    return {
      private: zones.filter((z) => z.ref.ownerName === user).map((z) => ({ ...z.ref })),
      shared: zones.filter((z) => z.participants.has(user)).map((z) => ({ ...z.ref })),
    }
  }

  async createZone(user: string, scope: Scope, name: string): Promise<ZoneRef> {
    const call: FakeCall = { user, scope, method: 'createZone' }
    await this.enter(call)
    if (scope !== 'private') throw new SyncTransportError('permissionFailure')
    const ref = { zoneName: name, ownerName: user }
    const existing = this.zone(ref)
    if (!existing) {
      this.zones.set(zoneKey(ref), { ref, records: new Map(), events: [], seq: 0, tokenEpoch: 0, participants: new Set(), deleted: false })
      this.dbEvent(user, 'private', ref, 'changed')
    }
    await this.leave(call)
    return { ...ref }
  }

  async deleteZone(user: string, scope: Scope, ref: ZoneRef): Promise<void> {
    const call: FakeCall = { user, scope, method: 'deleteZone' }
    await this.enter(call)
    this.access(user, scope, ref)
    if (scope !== 'private') throw new SyncTransportError('permissionFailure')
    this.deleteZoneAsOwner(ref)
    await this.leave(call)
  }

  async fetchDatabaseChanges(user: string, scope: Scope, token: string | null): Promise<DatabaseChanges> {
    const call: FakeCall = { user, scope, method: 'fetchDatabaseChanges' }
    await this.enter(call)
    const list = this.dbEvents.get(`${user}|${scope}`) ?? []
    const since = token === null ? 0 : Number(token)
    const after = list.filter((e) => e.seq > since)
    await this.leave(call)
    return {
      changed: after.filter((e) => e.kind === 'changed').map((e) => ({ ...e.zone })),
      deleted: after.filter((e) => e.kind === 'deleted').map((e) => ({ ...e.zone })),
      purged: after.filter((e) => e.kind === 'purged').map((e) => ({ ...e.zone })),
      token: String(list.length),
    }
  }

  async fetchChanges(user: string, scope: Scope, ref: ZoneRef, token: string | null, pageSize: number): Promise<ZoneChanges> {
    const call: FakeCall = { user, scope, method: 'fetchChanges' }
    await this.enter(call)
    const z = this.access(user, scope, ref)
    let since = 0
    if (token !== null) {
      const [epoch, seq] = token.split(':').map(Number)
      if (epoch !== z.tokenEpoch) {
        this.stats.changeTokenExpired++
        throw new SyncTransportError('changeTokenExpired')
      }
      since = seq
    }
    // The latest event of each name since the token, in feed order.
    const last = new Map<string, { seq: number; deleted: boolean }>()
    for (const e of z.events) if (e.seq > since) last.set(e.name, { seq: e.seq, deleted: e.deleted })
    let items = [...last.entries()].sort((a, b) => a[1].seq - b[1].seq)
    // A fetch from no token is the whole zone: current records only, no deletions.
    if (token === null) items = items.filter(([, e]) => !e.deleted)
    const page = items.slice(0, Math.max(1, pageSize))
    const moreComing = items.length > page.length
    const records: RemoteRecord[] = []
    const deleted: string[] = []
    for (const [name, e] of page) {
      const cur = z.records.get(name)
      if (e.deleted || !cur) deleted.push(name)
      else records.push(toRemote(ref, cur))
    }
    const end = moreComing ? page[page.length - 1][1].seq : z.seq
    await this.leave(call)
    return { records, deleted, token: `${z.tokenEpoch}:${end}`, moreComing }
  }

  async modifyAtomic(user: string, scope: Scope, ref: ZoneRef, ops: readonly BatchOp[]): Promise<ModifyResult> {
    const call: FakeCall = {
      user,
      scope,
      method: 'modifyAtomic',
      names: ops.map((o) => o.name),
      saves: ops.filter((o) => o.kind === 'save').map((o) => o.name),
      groups: [...new Set(ops.flatMap((o) => (o.group ? [o.group] : [])))],
      largestGroup: Math.max(0, ...[...new Set(ops.map((o) => o.group))].map((g) => (g === undefined ? 0 : ops.filter((o) => o.group === g).length))),
    }
    await this.enter(call)
    const z = this.access(user, scope, ref)
    if (this.separateHalves && ops.length > this.itemLimit) return this.halveAcrossCalls(user, scope, ref, ops)
    const result = this.modifyHalving(user, z, ops)
    await this.leave(call)
    return result
  }

  /** separateHalves: the request was too large; each half goes as a call of its own. */
  private async halveAcrossCalls(user: string, scope: Scope, ref: ZoneRef, ops: readonly BatchOp[]): Promise<ModifyResult> {
    const mid = this.halfPoint(ops)
    if (mid === null) return this.tooLarge(ops)
    const first = await this.modifyAtomic(user, scope, ref, ops.slice(0, mid))
    if (!first.ok) return first
    let second: ModifyResult
    try {
      second = await this.modifyAtomic(user, scope, ref, ops.slice(mid))
    } catch (err) {
      throw withEarlier(err, first)
    }
    return { ...second, saved: [...first.saved, ...second.saved], deleted: [...first.deleted, ...second.deleted] }
  }

  /**
   * Where the module halves a batch: in order, never splitting a group (the nearest
   * boundary after the middle, else before it); null for a single record or a single
   * group (cloudkit-transport.ts splitPoint).
   */
  private halfPoint(ops: readonly BatchOp[]): number | null {
    if (ops.length <= 1) return null
    const sameGroup = (i: number) => ops[i].group !== undefined && ops[i].group === ops[i - 1].group
    const half = Math.ceil(ops.length / 2)
    for (let i = half; i < ops.length; i++) if (!sameGroup(i)) return i
    for (let i = half - 1; i > 0; i--) if (!sameGroup(i)) return i
    return null
  }

  /** A single record or a single group over the limit fails with limitExceeded, as the transport reports it. */
  private tooLarge(ops: readonly BatchOp[]): ModifyResult {
    this.stats.recordFailures += ops.length
    return { ok: false, saved: [], deleted: [], conflicts: [], gone: [], failed: ops.map((o) => ({ name: o.name, code: 'limitExceeded' })) }
  }

  /** limitExceeded: the module halves in order and stops at the first failing half. */
  private modifyHalving(user: string, z: FakeZone, ops: readonly BatchOp[]): ModifyResult {
    if (ops.length <= this.itemLimit) return this.modifyOnce(user, z, ops)
    const mid = this.halfPoint(ops)
    if (mid === null) return this.tooLarge(ops)
    const first = this.modifyHalving(user, z, ops.slice(0, mid))
    if (!first.ok) return first
    const second = this.modifyHalving(user, z, ops.slice(mid))
    return { ...second, saved: [...first.saved, ...second.saved], deleted: [...first.deleted, ...second.deleted] }
  }

  private modifyOnce(user: string, z: FakeZone, ops: readonly BatchOp[]): ModifyResult {
    const conflicts: { name: string; server: RemoteRecord }[] = []
    const gone: string[] = []
    const failed: { name: string; code: string; retryAfterSeconds?: number }[] = []
    for (const op of ops) {
      const f = this.recordFailure(user, op.name, op.kind)
      if (f) {
        failed.push({ name: op.name, ...f })
        continue
      }
      if (op.kind === 'delete') continue
      const cur = z.records.get(op.name)
      if (cur) {
        if (op.systemFields === null || tagOf(op.systemFields) !== cur.changeTag) conflicts.push({ name: op.name, server: toRemote(z.ref, cur) })
      } else if (op.systemFields !== null) {
        gone.push(op.name)
      }
    }
    if (conflicts.length > 0 || gone.length > 0 || failed.length > 0) {
      this.stats.serverRecordChanged += conflicts.length
      this.stats.unknownItem += gone.length
      this.stats.recordFailures += failed.length
      // Atomic: the other items answered batchRequestFailed; nothing was saved.
      return { ok: false, saved: [], deleted: [], conflicts, gone, failed }
    }
    const saved: { name: string; changeTag: string; systemFields: string }[] = []
    const deleted: string[] = []
    for (const op of ops) {
      if (op.kind === 'delete') {
        // A delete of a missing record answers unknownItem; the module counts it as done.
        if (z.records.delete(op.name)) this.event(z, op.name, true)
        deleted.push(op.name)
        continue
      }
      const rec: Stored = { name: op.name, type: RECORD_TYPES.row, changeTag: this.nextTag(), fields: { ...op.fields } }
      z.records.set(op.name, rec)
      this.event(z, op.name, false)
      saved.push({ name: op.name, changeTag: rec.changeTag, systemFields: systemFieldsOf(z.ref, rec) })
    }
    return { ok: true, saved, deleted }
  }

  async createMeta(user: string, scope: Scope, ref: ZoneRef, meta: MetaFields): Promise<CreateMetaResult> {
    const call: FakeCall = { user, scope, method: 'createMeta' }
    await this.enter(call)
    const z = this.access(user, scope, ref)
    const cur = z.records.get('meta')
    let out: CreateMetaResult
    if (cur) out = { created: false, server: toRemote(ref, cur) }
    else {
      const rec: Stored = { name: 'meta', type: RECORD_TYPES.meta, changeTag: this.nextTag(), fields: { ...meta } }
      z.records.set('meta', rec)
      this.event(z, 'meta', false)
      out = { created: true, systemFields: systemFieldsOf(ref, rec) }
    }
    await this.leave(call)
    return out
  }

  async fetchMeta(user: string, scope: Scope, ref: ZoneRef): Promise<RemoteRecord | null> {
    const call: FakeCall = { user, scope, method: 'fetchMeta' }
    await this.enter(call)
    const z = this.access(user, scope, ref)
    const cur = z.records.get('meta')
    await this.leave(call)
    return cur ? toRemote(ref, cur) : null
  }

  async saveMeta(user: string, scope: Scope, ref: ZoneRef, meta: MetaFields, systemFields: string): Promise<SaveMetaResult> {
    const call: FakeCall = { user, scope, method: 'saveMeta' }
    await this.enter(call)
    const z = this.access(user, scope, ref)
    const cur = z.records.get('meta')
    let out: SaveMetaResult
    if (!cur || tagOf(systemFields) !== cur.changeTag) {
      const server: Stored = cur ?? { name: 'meta', type: RECORD_TYPES.meta, changeTag: 'none', fields: { proto: 1, householdId: '', ready: 0, uploader: '', heartbeatAt: '' } }
      out = { ok: false, server: toRemote(ref, server) }
    } else {
      const rec: Stored = { name: 'meta', type: RECORD_TYPES.meta, changeTag: this.nextTag(), fields: { ...meta } }
      z.records.set('meta', rec)
      this.event(z, 'meta', false)
      out = { ok: true, systemFields: systemFieldsOf(ref, rec) }
    }
    await this.leave(call)
    return out
  }
}

function systemFieldsOf(ref: ZoneRef, rec: Stored): string {
  return JSON.stringify({ z: zoneKey(ref), n: rec.name, t: rec.changeTag })
}

function tagOf(systemFields: string): string | null {
  try {
    return (JSON.parse(systemFields) as { t?: string }).t ?? null
  } catch {
    return null
  }
}

function toRemote(ref: ZoneRef, rec: Stored): RemoteRecord {
  return { name: rec.name, type: rec.type, changeTag: rec.changeTag, systemFields: systemFieldsOf(ref, rec), fields: { ...rec.fields } }
}

/** One device's handle on the fake: its user (Apple ID) and database scope. */
class FakeTransport implements SyncTransport {
  constructor(
    private readonly ck: FakeCloudKit,
    private readonly user: string,
    readonly scope: Scope
  ) {}
  accountStatus() {
    return this.ck.accountStatus(this.user, this.scope)
  }
  findZones() {
    return this.ck.findZones(this.user, this.scope)
  }
  createZone(name: string) {
    return this.ck.createZone(this.user, this.scope, name)
  }
  deleteZone(zone: ZoneRef) {
    return this.ck.deleteZone(this.user, this.scope, zone)
  }
  fetchDatabaseChanges(token: string | null) {
    return this.ck.fetchDatabaseChanges(this.user, this.scope, token)
  }
  fetchChanges(zone: ZoneRef, token: string | null, pageSize: number) {
    return this.ck.fetchChanges(this.user, this.scope, zone, token, pageSize)
  }
  modifyAtomic(zone: ZoneRef, ops: readonly BatchOp[]) {
    return this.ck.modifyAtomic(this.user, this.scope, zone, ops)
  }
  createMeta(zone: ZoneRef, meta: MetaFields) {
    return this.ck.createMeta(this.user, this.scope, zone, meta)
  }
  fetchMeta(zone: ZoneRef) {
    return this.ck.fetchMeta(this.user, this.scope, zone)
  }
  saveMeta(zone: ZoneRef, meta: MetaFields, systemFields: string) {
    return this.ck.saveMeta(this.user, this.scope, zone, meta, systemFields)
  }
}
