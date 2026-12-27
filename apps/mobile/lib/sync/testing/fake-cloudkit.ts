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
 *
 * Phase 4 (#280) adds the household share as the native module sees it
 * (`sharing(user)`, a SharingApi): a zone-wide share with a link and a public
 * permission, people the owner added in the sharing sheet (invited) and people who
 * accepted (participants), a link tapped on a device (`tapLink`, the AppDelegate
 * slot), a pasted link (fetchInvitation), acceptance, removal, Stop sharing and
 * Leave. Sharing calls are logged in `sharingCalls`, not in `calls`, so `calls`
 * stays the transport spy.
 *
 * Phase 5 (#281) adds `File` records with their assets: saveFile reads the asset from
 * the saving device's FakeDisk (assetFileNotFound when the file is not there), keeps it
 * beside the record, and the change feed carries the record without it (section 9);
 * downloadFile writes it into the downloading device's FakeDisk, only under that disk's
 * documents folder (invalidArguments otherwise, as the native module refuses), and answers
 * unknownItem for a record that is gone and assetNotAvailable for one without an asset.
 * Whole-call injections apply to both (quotaExceeded, no network, ...), and an injection
 * with `record` refuses one file.
 */
import {
  RECORD_TYPES,
  SharingError,
  type DownloadFileResult,
  type FileFields,
  type SaveFileResult,
  SyncTransportError,
  type AccountStatus,
  type Invitation,
  type Participant,
  type PublicPermission,
  type ShareAnchor,
  type SharingApi,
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
  /** A File record's asset (phase 5): never in the change feed, downloaded on its own. */
  asset?: { content: string; bytes: number }
}

/**
 * A device's own files (phase 5): paths under `root` (its documents folder), each with
 * its content and size. The FileStore of the sync tests reads it, saveFile reads assets
 * from it and downloadFile writes into it.
 */
export class FakeDisk {
  readonly files = new Map<string, { content: string; bytes: number }>()
  constructor(readonly root: string) {}
  /** Whether `path` is inside the documents folder (the native module writes nowhere else). */
  inside(path: string): boolean {
    return path.startsWith(`${this.root}/`) && !path.split('/').includes('..')
  }
  write(path: string, content: string, bytes = content.length): void {
    this.files.set(path, { content, bytes })
  }
  read(path: string): { content: string; bytes: number } | null {
    return this.files.get(path) ?? null
  }
  remove(path: string): void {
    this.files.delete(path)
  }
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
  /** The zone-wide share (phase 4): its link, title and public permission; null when not shared. */
  shareState?: { url: string; title: string; publicPermission: PublicPermission } | null
  /** People the owner added in the sharing sheet who have not accepted yet. */
  invited?: Set<string>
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
  // Files (phase 5).
  | 'saveFile'
  | 'downloadFile'
  // Sharing (phase 4), logged in sharingCalls.
  | 'ensureShare'
  | 'resetPublicPermission'
  | 'presentShareSheet'
  | 'participants'
  | 'removeParticipant'
  | 'stopSharing'
  | 'takePendingInvitation'
  | 'fetchInvitation'
  | 'acceptInvitation'
  | 'leaveShare'
  | 'qrCode'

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
  /** saveFile and downloadFile: the File record's name. */
  file?: string
}

/** A failure to inject. Whole-call failures throw; per-record ones fail the batch (modifyAtomic only). */
export interface Injection {
  method: FakeMethod
  code: string
  /** modifyAtomic: fail only this record (exact name or pattern); the batch fails with it. saveFile and downloadFile: refuse only this file. */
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
  /** Every sharing call (phase 4), in order: kept apart from the transport's calls. */
  readonly sharingCalls: FakeCall[] = []
  /** What the owner does in Apple's sharing sheet while it is open (add people, make the share public). */
  onShareSheet: ((ref: ZoneRef, user: string) => void | Promise<void>) | null = null
  /** Links tapped on each user's device, waiting in the AppDelegate slot. */
  private readonly tapped = new Map<string, string>()
  /** Invitations the module holds, by id. */
  private readonly held = new Map<string, { user: string; url: string }>()
  private readonly invitationListeners = new Map<string, Set<() => void>>()
  private shareSeq = 0
  private heldSeq = 0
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

  /** One device's handle; `disk` is that device's files (phase 5), which saveFile reads and downloadFile writes. */
  transport(user: string, scope: Scope, disk?: FakeDisk): SyncTransport {
    return new FakeTransport(this, user, scope, disk ?? null)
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

  /** The names of the File records (phase 5). */
  fileNames(ref: ZoneRef): string[] {
    return [...(this.zone(ref)?.records.values() ?? [])].filter((r) => r.type === RECORD_TYPES.file).map((r) => r.name).sort()
  }

  /** A File record's asset (phase 5), or null when it has none. */
  assetOf(ref: ZoneRef, name: string): { content: string; bytes: number } | null {
    return this.zone(ref)?.records.get(name)?.asset ?? null
  }

  /** Write a File record as another device (or a damaged participant) would, with or without an asset. */
  putFile(ref: ZoneRef, name: string, fields: Fields, asset?: { content: string; bytes: number }): RemoteRecord {
    const z = this.mustZone(ref)
    const rec: Stored = { name, type: RECORD_TYPES.file, changeTag: this.nextTag(), fields: { ...fields }, ...(asset ? { asset } : {}) }
    z.records.set(name, rec)
    this.event(z, name, false)
    return toRemote(ref, rec)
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
    this.ensureShareRecord(z)
    z.participants.add(user)
    z.invited?.delete(user)
    this.dbEvent(user, 'shared', ref, 'changed')
  }

  removeParticipant(ref: ZoneRef, user: string): void {
    const z = this.mustZone(ref)
    z.participants.delete(user)
    z.invited?.delete(user)
    this.dbEvent(user, 'shared', ref, 'deleted')
  }

  /** The owner adds `user` in the sharing sheet: invited, not joined yet (7.3 step 2). */
  invite(ref: ZoneRef, user: string): void {
    const z = this.mustZone(ref)
    this.ensureShareRecord(z)
    if (!z.participants.has(user)) (z.invited ??= new Set()).add(user)
  }

  /** The share's state (tests): its link and public permission, or null. */
  shareOf(ref: ZoneRef): { url: string; title: string; publicPermission: PublicPermission } | null {
    return this.zone(ref)?.shareState ?? null
  }

  /** Another build or device makes the share public (the reset must undo it, 7.3 step 1). */
  setPublicPermission(ref: ZoneRef, permission: PublicPermission): void {
    const z = this.mustZone(ref)
    this.ensureShareRecord(z)
    z.shareState!.publicPermission = permission
  }

  /** `user` taps an invitation link on their device: the scene delegate hook fills the slot, and a running app is woken. */
  tapLink(user: string, url: string): void {
    this.tapped.set(user, url)
    for (const fn of [...(this.invitationListeners.get(user) ?? [])]) fn()
  }

  /** The household's SharingApi as `user`'s device sees it. */
  sharing(user: string): SharingApi {
    return new FakeSharing(this, user)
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

  /** The zone-wide share and its record (in the zone change feed, as CloudKit reports it). */
  private ensureShareRecord(z: FakeZone): void {
    if (!z.records.has('cloudkit.zoneshare')) {
      const share: Stored = { name: 'cloudkit.zoneshare', type: RECORD_TYPES.share, changeTag: this.nextTag(), fields: { publicPermission: 'none' } }
      z.records.set(share.name, share)
      this.event(z, share.name, false)
    }
    z.shareState ??= { url: `fake-share://${zoneKey(z.ref)}/${++this.shareSeq}`, title: '', publicPermission: 'none' }
    z.invited ??= new Set()
  }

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

  private recordFailure(user: string, name: string, kind: BatchOp['kind'], method: FakeMethod = 'modifyAtomic'): { code: string; retryAfterSeconds?: number } | null {
    const i = this.injections.findIndex(
      (x) =>
        x.method === method &&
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
    // The module cannot build a record from system fields that are none (HouseholdSyncCoding.recordToSave): nothing is sent.
    const unbuildable = ops.filter((o) => o.kind === 'save' && o.systemFields !== null && tagOf(o.systemFields) === null)
    if (unbuildable.length > 0) {
      this.stats.recordFailures += unbuildable.length
      return { ok: false, saved: [], deleted: [], conflicts: [], gone: [], failed: unbuildable.map((o) => ({ name: o.name, code: 'invalidArguments' })) }
    }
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

  // --- files (phase 5) -----------------------------------------------------------------

  async saveFile(user: string, scope: Scope, ref: ZoneRef, fields: FileFields, systemFields: string | null, assetPath: string | null, disk: FakeDisk | null): Promise<SaveFileResult> {
    const name = `file:${fields.kind}:${fields.name}`
    const call: FakeCall = { user, scope, method: 'saveFile', file: name }
    await this.enter(call)
    const z = this.access(user, scope, ref)
    let out: SaveFileResult
    const refused = this.recordFailure(user, name, 'save', 'saveFile')
    const cur = z.records.get(name)
    if (refused) out = { ok: false, code: refused.code }
    else if (cur && (systemFields === null || tagOf(systemFields) !== cur.changeTag)) {
      this.stats.serverRecordChanged++
      out = { ok: false, server: toRemote(ref, cur) }
    } else if (!cur && systemFields !== null) {
      this.stats.unknownItem++
      out = { ok: false, code: 'unknownItem' }
    } else {
      const asset = assetPath === null ? undefined : (disk && disk.inside(assetPath) ? disk.read(assetPath) : null)
      if (asset === null) out = { ok: false, code: 'assetFileNotFound' }
      else {
        const rec: Stored = { name, type: RECORD_TYPES.file, changeTag: this.nextTag(), fields: { ...fields }, ...(asset ? { asset: { ...asset } } : {}) }
        z.records.set(name, rec)
        this.event(z, name, false)
        out = { ok: true, changeTag: rec.changeTag, systemFields: systemFieldsOf(ref, rec) }
      }
    }
    await this.leave(call)
    return out
  }

  async downloadFile(user: string, scope: Scope, ref: ZoneRef, name: string, destPath: string, disk: FakeDisk | null): Promise<DownloadFileResult> {
    const call: FakeCall = { user, scope, method: 'downloadFile', file: name }
    await this.enter(call)
    const z = this.access(user, scope, ref)
    let out: DownloadFileResult
    const refused = this.recordFailure(user, name, 'save', 'downloadFile')
    const cur = z.records.get(name)
    if (refused) out = { ok: false, code: refused.code }
    else if (!disk || !disk.inside(destPath)) out = { ok: false, code: 'invalidArguments' }
    else if (!cur || cur.type !== RECORD_TYPES.file) out = { ok: false, code: 'unknownItem' }
    else if (!cur.asset) out = { ok: false, code: 'assetNotAvailable' }
    else {
      // As the native module: a file already there is never replaced.
      if (!disk.read(destPath)) disk.write(destPath, cur.asset.content, cur.asset.bytes)
      out = { ok: true }
    }
    await this.leave(call)
    return out
  }

  // --- sharing (phase 4) --------------------------------------------------------------

  /** A sharing call: logged in sharingCalls, through the hooks, the network switch and whole-call injections. */
  private async enterSharing(user: string, method: FakeMethod): Promise<FakeCall> {
    const call: FakeCall = { user, scope: method === 'leaveShare' ? 'shared' : 'private', method }
    this.sharingCalls.push(call)
    if (this.before) await this.before(call)
    if (!this.network) throw new SharingError('networkUnavailable')
    const i = this.injections.findIndex((x) => x.method === method && (!x.user || x.user === user) && x.left > 0)
    if (i >= 0) {
      const inj = this.injections[i]
      if (--inj.left <= 0) this.injections.splice(i, 1)
      throw new SharingError(inj.code, inj.code, inj.retryAfterSeconds)
    }
    return call
  }

  /** The owner's own zone (private database), or the error CloudKit would give. */
  private ownZone(user: string, ref: ZoneRef): FakeZone {
    const z = this.zone(ref)
    if (!z) throw new SharingError('zoneNotFound')
    if (z.ref.ownerName !== user) throw new SharingError('permissionFailure')
    return z
  }

  async ensureShareAs(user: string, ref: ZoneRef, title: string): Promise<{ url: string; publicPermission: PublicPermission }> {
    const call = await this.enterSharing(user, 'ensureShare')
    const z = this.ownZone(user, ref)
    this.ensureShareRecord(z)
    const s = z.shareState!
    s.publicPermission = 'none'
    if (title) s.title = title
    await this.leave(call)
    return { url: s.url, publicPermission: s.publicPermission }
  }

  async resetPublicPermissionAs(user: string, ref: ZoneRef): Promise<'none' | 'reset' | 'no_share'> {
    const call = await this.enterSharing(user, 'resetPublicPermission')
    const z = this.ownZone(user, ref)
    let out: 'none' | 'reset' | 'no_share' = 'no_share'
    if (z.shareState) {
      out = z.shareState.publicPermission === 'none' ? 'none' : 'reset'
      z.shareState.publicPermission = 'none'
    }
    await this.leave(call)
    return out
  }

  async presentShareSheetAs(user: string, ref: ZoneRef): Promise<{ changed: boolean }> {
    const call = await this.enterSharing(user, 'presentShareSheet')
    const z = this.ownZone(user, ref)
    if (!z.shareState) throw new SharingError('unknownItem')
    const before = JSON.stringify([[...z.participants], [...(z.invited ?? [])], z.shareState])
    if (this.onShareSheet) await this.onShareSheet(ref, user)
    const after = JSON.stringify([[...z.participants], [...(z.invited ?? [])], this.zone(ref)?.shareState ?? null])
    await this.leave(call)
    return { changed: before !== after }
  }

  async participantsAs(user: string, ref: ZoneRef): Promise<Participant[]> {
    const call = await this.enterSharing(user, 'participants')
    const z = this.ownZone(user, ref)
    const out: Participant[] = []
    if (z.shareState) {
      out.push({ id: z.ref.ownerName, name: z.ref.ownerName, owner: true, status: 'joined', me: user === z.ref.ownerName })
      for (const p of [...(z.invited ?? [])].sort()) out.push({ id: p, name: p, owner: false, status: 'invited', me: p === user })
      for (const p of [...z.participants].sort()) out.push({ id: p, name: p, owner: false, status: 'joined', me: p === user })
    }
    await this.leave(call)
    return out
  }

  async removeParticipantAs(user: string, ref: ZoneRef, participantId: string): Promise<void> {
    const call = await this.enterSharing(user, 'removeParticipant')
    const z = this.ownZone(user, ref)
    if (!z.shareState) throw new SharingError('unknownItem')
    // As the module: nobody matched is an error, never a removal (#335 N4).
    if (!z.participants.has(participantId) && !z.invited?.has(participantId)) throw new SharingError('participantNotFound')
    this.removeParticipant(ref, participantId)
    await this.leave(call)
  }

  async stopSharingAs(user: string, ref: ZoneRef): Promise<void> {
    const call = await this.enterSharing(user, 'stopSharing')
    const z = this.ownZone(user, ref)
    if (z.records.delete('cloudkit.zoneshare')) this.event(z, 'cloudkit.zoneshare', true)
    for (const p of z.participants) this.dbEvent(p, 'shared', ref, 'deleted')
    z.participants.clear()
    z.invited?.clear()
    z.shareState = null
    await this.leave(call)
  }

  /** The invitation a share link names, as the module would describe it to `user`. */
  private invitationFor(user: string, url: string): Invitation {
    const z = [...this.zones.values()].find((x) => !x.deleted && x.shareState?.url === url)
    if (!z) throw new SharingError('unknownItem')
    const isOwner = z.ref.ownerName === user
    // A share is never public here: only the owner and the people added can open its link.
    if (!isOwner && !z.participants.has(user) && !z.invited?.has(user) && z.shareState!.publicPermission === 'none') throw new SharingError('unknownItem')
    const id = `inv${++this.heldSeq}`
    this.held.set(id, { user, url })
    return { id, title: z.shareState!.title, ownerName: `${z.ref.ownerName} (iCloud)`, url, zone: { ...z.ref }, isOwner }
  }

  async takePendingInvitationAs(user: string): Promise<Invitation | null> {
    const call = await this.enterSharing(user, 'takePendingInvitation')
    const url = this.tapped.get(user)
    this.tapped.delete(user)
    const out = url === undefined ? null : this.invitationFor(user, url)
    await this.leave(call)
    return out
  }

  async fetchInvitationAs(user: string, url: string): Promise<Invitation> {
    const call = await this.enterSharing(user, 'fetchInvitation')
    const out = this.invitationFor(user, url)
    await this.leave(call)
    return out
  }

  async acceptInvitationAs(user: string, id: string): Promise<ZoneRef> {
    const call = await this.enterSharing(user, 'acceptInvitation')
    const h = this.held.get(id)
    if (!h || h.user !== user) throw new SharingError('unknownItem')
    const z = [...this.zones.values()].find((x) => !x.deleted && x.shareState?.url === h.url)
    if (!z) throw new SharingError('unknownItem')
    if (z.ref.ownerName === user) throw new SharingError('invalidArguments')
    if (!z.participants.has(user) && !z.invited?.has(user) && z.shareState!.publicPermission === 'none') throw new SharingError('unknownItem')
    this.held.delete(id)
    if (!z.participants.has(user)) this.share(z.ref, user)
    await this.leave(call)
    return { ...z.ref }
  }

  async leaveShareAs(user: string, ref: ZoneRef): Promise<void> {
    const call = await this.enterSharing(user, 'leaveShare')
    const z = this.zone(ref)
    if (z && z.participants.has(user)) this.removeParticipant(ref, user)
    await this.leave(call)
  }

  async qrCodeAs(user: string, text: string, size: number): Promise<string> {
    const call = await this.enterSharing(user, 'qrCode')
    await this.leave(call)
    return `file:///fake-qr/${encodeURIComponent(text)}-${size}.png`
  }

  onInvitationAs(user: string, fn: () => void): () => void {
    const set = this.invitationListeners.get(user) ?? new Set<() => void>()
    set.add(fn)
    this.invitationListeners.set(user, set)
    return () => void set.delete(fn)
  }
}

/** One device's handle on the fake's household share (phase 4). */
class FakeSharing implements SharingApi {
  constructor(
    private readonly ck: FakeCloudKit,
    private readonly user: string
  ) {}
  ensureShare(zone: ZoneRef, title: string) {
    return this.ck.ensureShareAs(this.user, zone, title)
  }
  resetPublicPermission(zone: ZoneRef) {
    return this.ck.resetPublicPermissionAs(this.user, zone)
  }
  presentShareSheet(zone: ZoneRef, _anchor: ShareAnchor | null) {
    return this.ck.presentShareSheetAs(this.user, zone)
  }
  participants(zone: ZoneRef) {
    return this.ck.participantsAs(this.user, zone)
  }
  removeParticipant(zone: ZoneRef, participantId: string) {
    return this.ck.removeParticipantAs(this.user, zone, participantId)
  }
  stopSharing(zone: ZoneRef) {
    return this.ck.stopSharingAs(this.user, zone)
  }
  takePendingInvitation() {
    return this.ck.takePendingInvitationAs(this.user)
  }
  fetchInvitation(url: string) {
    return this.ck.fetchInvitationAs(this.user, url)
  }
  acceptInvitation(id: string) {
    return this.ck.acceptInvitationAs(this.user, id)
  }
  leaveShare(zone: ZoneRef) {
    return this.ck.leaveShareAs(this.user, zone)
  }
  qrCode(text: string, size: number) {
    return this.ck.qrCodeAs(this.user, text, size)
  }
  onInvitation(fn: () => void) {
    return this.ck.onInvitationAs(this.user, fn)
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
    readonly scope: Scope,
    private readonly disk: FakeDisk | null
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
  saveFile(zone: ZoneRef, fields: FileFields, systemFields: string | null, assetPath: string | null) {
    return this.ck.saveFile(this.user, this.scope, zone, fields, systemFields, assetPath, this.disk)
  }
  downloadFile(zone: ZoneRef, name: string, destPath: string) {
    return this.ck.downloadFile(this.user, this.scope, zone, name, destPath, this.disk)
  }
}
