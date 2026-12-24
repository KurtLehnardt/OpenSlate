/**
 * The CloudKit transport (docs/specs/household-sync.md 4 and 4.2): the
 * SyncTransport the engine talks to, over the native household sync module.
 *
 * This is the only app file that imports the module's wrapper
 * (modules/openslate-household-sync/index.ts); lib/no-cloud-code.test.ts
 * enforces that. It has the same semantics as the FakeCloudKit the engine is
 * tested against (./testing/fake-cloudkit.ts):
 *   - a failed call throws SyncTransportError with the engine's code
 *     (CloudKit's own name where the engine knows it, internalError otherwise);
 *   - modifyAtomic sends one atomic batch with ifServerRecordUnchanged. When
 *     CloudKit answers limitExceeded for the request, the batch is halved in
 *     order, never splitting a group, and the halves are sent one after the
 *     other, stopping at the first failure; what earlier halves saved is still
 *     reported, in the result or, when a later half fails as a whole (it throws),
 *     on the error (SyncTransportError.partial). A delete of a missing record
 *     (unknownItem) counts as done, and
 *     when nothing else failed the rest of the batch is sent again once. A save
 *     answered unknownItem is `gone`, serverRecordChanged is a conflict with the
 *     server's record, and batchRequestFailed (the collateral of an atomic
 *     batch) is not a failure of its own;
 *   - a database change token that expired is replaced by a fetch from the
 *     start, which reports every zone as changed and none as deleted;
 *   - a native call that does not answer within `timeoutMs` (CloudKit's own
 *     timeouts come first, section 4.2) fails as responseLost (it may have been
 *     applied), so a hung call never stalls a sync cycle; its late answer is dropped.
 *
 * Nothing here calls the network; the native module does, through CloudKit.
 * components/sync/syncRuntime.ts is the only file that imports this one (rule 5 of
 * lib/no-cloud-code.test.ts), and only uses it in a build made with
 * OPENSLATE_ICLOUD_SYNC=1. runCloudKitCheck below is the development-only CloudKit
 * check (16.5, items 16 and 17). CloudKitSharing below is the household share and the
 * invitations of phase 4 (#280), which the runtime calls for Settings, Household sharing
 * and the join question; the engine never does.
 */
import {
  getHouseholdSync,
  INVITATION_EVENT,
  type HouseholdFilesModule,
  type HouseholdSharingModule,
  type HouseholdSyncModule,
  type NativeAnchor,
  type NativeError,
  type NativeItemFailure,
  type NativeResult,
  type NativeSave,
  type NativeZone,
} from '../../modules/openslate-household-sync'
import {
  RECORD_TYPES,
  SharingError,
  SyncTransportError,
  type AccountStatus,
  type Invitation,
  type Participant,
  type ParticipantStatus,
  type PublicPermission,
  type ShareAnchor,
  type SharingApi,
  type CloudKitCheckReport,
  type BatchOp,
  type CreateMetaResult,
  type DatabaseChanges,
  type DownloadFileResult,
  type FailedRecord,
  type FileFields,
  type MetaFields,
  type ModifyResult,
  type RemoteRecord,
  type SaveFileResult,
  type SaveMetaResult,
  type SavedRecord,
  type Scope,
  type SyncErrorCode,
  type SyncTransport,
  type ZoneChanges,
  type ZoneRef,
  withEarlier,
} from './types'

/** CloudKit code names that are the engine's codes as they are. */
const SAME_CODES: ReadonlySet<SyncErrorCode> = new Set<SyncErrorCode>([
  'networkUnavailable',
  'responseLost',
  'changeTokenExpired',
  'zoneNotFound',
  'userDeletedZone',
  'notAuthenticated',
  'accountChanged',
  'quotaExceeded',
  'permissionFailure',
  'participantMayNeedVerification',
  'requestRateLimited',
  'zoneBusy',
  'serviceUnavailable',
  'internalError',
])

/** CloudKit code names the engine knows under another name. */
const RENAMED_CODES: Readonly<Record<string, SyncErrorCode>> = {
  // The request may or may not have reached iCloud; saves are conditional, so a retry is safe.
  networkFailure: 'responseLost',
  serverResponseLost: 'responseLost',
  // The account needs attention in iOS Settings: pause like a signed-out account.
  accountTemporarilyUnavailable: 'notAuthenticated',
}

/** The engine's code for a CloudKit code name. Unknown names (missingEntitlement, badContainer, notConfigured, ...) are internalError. */
export function engineCode(cloudKitCode: string): SyncErrorCode {
  if (SAME_CODES.has(cloudKitCode as SyncErrorCode)) return cloudKitCode as SyncErrorCode
  return RENAMED_CODES[cloudKitCode] ?? 'internalError'
}

/** A native error as the engine's error; the message keeps CloudKit's name. */
export function toTransportError(error: NativeError): SyncTransportError {
  const code = engineCode(error.code)
  const message = error.message ? `${error.code}: ${error.message}` : error.code
  const retry = typeof error.retryAfterSeconds === 'number' && error.retryAfterSeconds > 0 ? error.retryAfterSeconds : undefined
  return new SyncTransportError(code, message, retry)
}

/**
 * Per-item codes that mean the whole call cannot go on (the zone or the account
 * is gone), not that one record is wrong: they fail the call like a whole-call
 * error, so the engine turns sync off or pauses instead of holding a row back.
 */
const CALL_LEVEL_ITEM_CODES: ReadonlySet<string> = new Set([
  'zoneNotFound',
  'userDeletedZone',
  'notAuthenticated',
  'accountTemporarilyUnavailable',
  'participantMayNeedVerification',
])

const ACCOUNT_STATUSES: ReadonlySet<string> = new Set(['available', 'noAccount', 'restricted', 'temporarilyUnavailable', 'unknown'])

const malformed = (what: string) => new SyncTransportError('internalError', `The household sync module returned a malformed ${what}.`)

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function asZone(v: unknown): ZoneRef {
  if (!isObject(v) || typeof v.zoneName !== 'string' || typeof v.ownerName !== 'string') throw malformed('zone')
  return { zoneName: v.zoneName, ownerName: v.ownerName }
}

function asZones(v: unknown): ZoneRef[] {
  if (!Array.isArray(v)) throw malformed('zone list')
  return v.map(asZone)
}

function asStrings(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw malformed(what)
  return v as string[]
}

/** A native record as the engine's RemoteRecord: text and finite numbers kept, anything else dropped. */
export function asRemoteRecord(v: unknown): RemoteRecord {
  if (!isObject(v)) throw malformed('record')
  const { name, type, changeTag, systemFields, fields } = v
  if (typeof name !== 'string' || typeof type !== 'string' || typeof changeTag !== 'string' || typeof systemFields !== 'string' || !isObject(fields)) {
    throw malformed('record')
  }
  const out: Record<string, string | number | null> = {}
  for (const [k, value] of Object.entries(fields)) {
    if (typeof value === 'string' || value === null) out[k] = value
    else if (typeof value === 'number' && Number.isFinite(value)) out[k] = value
    else if (typeof value === 'boolean') out[k] = value ? 1 : 0
  }
  return { name, type, changeTag, systemFields, fields: out }
}

function asSaved(v: unknown): SavedRecord {
  if (!isObject(v) || typeof v.name !== 'string' || typeof v.changeTag !== 'string' || typeof v.systemFields !== 'string') throw malformed('saved record')
  return { name: v.name, changeTag: v.changeTag, systemFields: v.systemFields }
}

function asItemFailure(v: unknown): NativeItemFailure {
  if (!isObject(v) || typeof v.name !== 'string' || (v.op !== 'save' && v.op !== 'delete') || typeof v.code !== 'string') throw malformed('batch failure')
  return v as unknown as NativeItemFailure
}

const toNativeZone = (z: ZoneRef): NativeZone => ({ zoneName: z.zoneName, ownerName: z.ownerName })

const toNativeMeta = (m: MetaFields) => ({ proto: m.proto, householdId: m.householdId, ready: m.ready, uploader: m.uploader, heartbeatAt: m.heartbeatAt })

/** The placeholder the fake answers with when Meta was deleted meanwhile: no device is its uploader. */
function goneMeta(): RemoteRecord {
  return {
    name: 'meta',
    type: RECORD_TYPES.meta,
    changeTag: 'none',
    systemFields: '',
    fields: { proto: 1, householdId: '', ready: 0, uploader: '', heartbeatAt: '' },
  }
}

/** Where to split a batch in half without separating a group, or null when the whole batch is one group. */
export function splitPoint(ops: readonly BatchOp[]): number | null {
  const sameGroup = (i: number) => ops[i].group !== undefined && ops[i].group === ops[i - 1].group
  const half = Math.ceil(ops.length / 2)
  for (let mid = half; mid < ops.length; mid++) if (!sameGroup(mid)) return mid
  for (let mid = half - 1; mid > 0; mid--) if (!sameGroup(mid)) return mid
  return null
}

/** The request was too large for CloudKit: the caller halves it. */
const TOO_LARGE = Symbol('limitExceeded')

/**
 * The longest a native call may take before it fails as responseLost. CloudKit's own
 * timeouts (60 s a request, 120 s an operation) answer first, but one native call can
 * run two operations in a row (modifyAtomic and the fetch of a conflicting record,
 * createMeta and saveMeta with theirs, findZones over both databases, a database feed
 * of several pages), so this backstop leaves room for two and a half (#279, the
 * round-2 review of #283). It only matters when CloudKit never answers.
 */
export const NATIVE_CALL_TIMEOUT_MS = 270_000

class NativeCallTimedOut extends Error {}

/**
 * CloudKit codes that refuse one File record, not the whole call (phase 5): the file's
 * transfer waits or is noted, and the rest of the queue goes on. Every other code is the
 * call's own failure and throws (no network, iCloud storage full, the zone gone, ...).
 */
export const FILE_ITEM_CODES: ReadonlySet<string> = new Set([
  'unknownItem',
  'assetFileNotFound',
  'assetFileModified',
  'assetNotAvailable',
  'invalidArguments',
  'limitExceeded',
  'constraintViolation',
  'serverRejectedRequest',
  'batchRequestFailed',
  // The device's own file system (HouseholdSyncFiles.swift): out of space, or a file it could not write.
  'diskFull',
  'fileSystemError',
])

/**
 * The longest a file transfer may take before it fails as responseLost: a 100 MB video
 * on a slow connection takes minutes, and the native module gives a transfer longer
 * CloudKit timeouts than a record call (HouseholdSyncCloud.swift, fileResourceTimeout).
 */
export const NATIVE_FILE_TIMEOUT_MS = 1_900_000

export class CloudKitTransport implements SyncTransport {
  private readonly timeoutMs: number
  private readonly fileTimeoutMs: number

  constructor(
    private readonly native: HouseholdSyncModule & Partial<HouseholdFilesModule>,
    readonly scope: Scope,
    opts: { timeoutMs?: number; fileTimeoutMs?: number } = {}
  ) {
    this.timeoutMs = opts.timeoutMs ?? NATIVE_CALL_TIMEOUT_MS
    this.fileTimeoutMs = opts.fileTimeoutMs ?? NATIVE_FILE_TIMEOUT_MS
  }

  /** A native call's envelope: its value, or CloudKit's error as the module reported it. */
  private async raw<T>(run: () => Promise<NativeResult<T>>, timeoutMs: number = this.timeoutMs): Promise<{ value: T } | { error: NativeError }> {
    let res: NativeResult<T>
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new NativeCallTimedOut()), timeoutMs)
      })
      res = await Promise.race([run(), timeout])
    } catch (err) {
      if (err instanceof NativeCallTimedOut) {
        throw new SyncTransportError('responseLost', `The household sync module did not answer within ${Math.round(timeoutMs / 1000)} s.`)
      }
      // The native call itself failed (bad arguments, a missing native method): not a CloudKit answer.
      throw new SyncTransportError('internalError', err instanceof Error ? err.message : String(err))
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
    if (!isObject(res)) throw malformed('answer')
    if (res.error !== undefined) {
      if (!isObject(res.error) || typeof res.error.code !== 'string') throw malformed('error')
      return { error: res.error }
    }
    return { value: res.value as T }
  }

  /** The value of a native call, or its error as a SyncTransportError. */
  private async call<T>(run: () => Promise<NativeResult<T>>): Promise<T> {
    const answer = await this.raw(run)
    if ('error' in answer) throw toTransportError(answer.error)
    return answer.value
  }

  async accountStatus(): Promise<AccountStatus> {
    const status = await this.call(() => this.native.accountStatus())
    return typeof status === 'string' && ACCOUNT_STATUSES.has(status) ? (status as AccountStatus) : 'unknown'
  }

  async findZones(): Promise<{ private: ZoneRef[]; shared: ZoneRef[] }> {
    const zones = await this.call(() => this.native.findZones())
    if (!isObject(zones)) throw malformed('zone list')
    return { private: asZones(zones.private), shared: asZones(zones.shared) }
  }

  async createZone(name: string): Promise<ZoneRef> {
    // Only the owner creates the household zone, in its private database.
    if (this.scope !== 'private') throw new SyncTransportError('permissionFailure', 'A zone is created only in the private database.')
    return asZone(await this.call(() => this.native.createZone(name)))
  }

  async deleteZone(zone: ZoneRef): Promise<void> {
    // A participant leaves a share (phase 4); it never deletes the owner's zone.
    if (this.scope !== 'private') throw new SyncTransportError('permissionFailure', 'Only the owner deletes the household zone.')
    await this.call(() => this.native.deleteZone(this.scope, toNativeZone(zone)))
  }

  async fetchDatabaseChanges(token: string | null): Promise<DatabaseChanges> {
    let res: unknown
    try {
      res = await this.call(() => this.native.fetchDatabaseChanges(this.scope, token))
    } catch (err) {
      // The engine keeps no recovery for an expired database token: start over, which reports
      // every zone as changed. A zone deleted meanwhile then answers zoneNotFound on its own fetch.
      if (token === null || !(err instanceof SyncTransportError) || err.code !== 'changeTokenExpired') throw err
      res = await this.call(() => this.native.fetchDatabaseChanges(this.scope, null))
    }
    if (!isObject(res) || typeof res.token !== 'string') throw malformed('database change feed')
    return { changed: asZones(res.changed), deleted: asZones(res.deleted), purged: asZones(res.purged), token: res.token }
  }

  async fetchChanges(zone: ZoneRef, token: string | null, pageSize: number): Promise<ZoneChanges> {
    const res = await this.call(() => this.native.fetchZoneChanges(this.scope, toNativeZone(zone), token, Math.max(1, Math.floor(pageSize))))
    if (!isObject(res) || typeof res.token !== 'string' || typeof res.moreComing !== 'boolean' || !Array.isArray(res.records)) throw malformed('zone change feed')
    return { records: res.records.map(asRemoteRecord), deleted: asStrings(res.deleted, 'deletion list'), token: res.token, moreComing: res.moreComing }
  }

  async modifyAtomic(zone: ZoneRef, ops: readonly BatchOp[]): Promise<ModifyResult> {
    if (ops.length === 0) return { ok: true, saved: [], deleted: [] }
    return this.modifyHalving(toNativeZone(zone), ops)
  }

  /** limitExceeded for the request: halve in order (never splitting a group) and stop at the first failing half. */
  private async modifyHalving(zone: NativeZone, ops: readonly BatchOp[]): Promise<ModifyResult> {
    const res = await this.modifyOnce(zone, ops, true)
    if (res !== TOO_LARGE) return res
    const mid = ops.length > 1 ? splitPoint(ops) : null
    if (mid === null) {
      // One record, or one group, that CloudKit cannot take in one request: held back (8.1 step 3).
      return { ok: false, saved: [], deleted: [], conflicts: [], gone: [], failed: ops.map((o) => ({ name: o.name, code: 'limitExceeded' })) }
    }
    const first = await this.modifyHalving(zone, ops.slice(0, mid))
    if (!first.ok) return first
    let second: ModifyResult
    try {
      second = await this.modifyHalving(zone, ops.slice(mid))
    } catch (err) {
      // The first half is saved whatever the second's error: the engine acknowledges it (8.1 step 4).
      throw withEarlier(err, first)
    }
    return { ...second, saved: [...first.saved, ...second.saved], deleted: [...first.deleted, ...second.deleted] }
  }

  /** One atomic request; `resend` allows sending it once more without the deletes of records already gone. */
  private async modifyOnce(zone: NativeZone, ops: readonly BatchOp[], resend: boolean): Promise<ModifyResult | typeof TOO_LARGE> {
    const saves: NativeSave[] = []
    const deletes: string[] = []
    for (const op of ops) {
      if (op.kind === 'save') saves.push({ name: op.name, type: RECORD_TYPES.row, fields: { ...op.fields }, systemFields: op.systemFields })
      else deletes.push(op.name)
    }
    const answer = await this.raw(() => this.native.modifyAtomic(this.scope, zone, saves, deletes))
    if ('error' in answer) {
      if (answer.error.code === 'limitExceeded') return TOO_LARGE
      throw toTransportError(answer.error)
    }
    const res = answer.value
    if (!isObject(res)) throw malformed('batch result')
    const saved = Array.isArray(res.saved) ? res.saved.map(asSaved) : []
    const deleted = asStrings(res.deleted ?? [], 'deleted list')
    const failures = Array.isArray(res.failures) ? res.failures.map(asItemFailure) : []

    const callLevel = failures.find((f) => CALL_LEVEL_ITEM_CODES.has(f.code))
    if (callLevel) throw toTransportError(callLevel)

    const real = failures.filter((f) => f.code !== 'batchRequestFailed')
    // limitExceeded on every failing item of a batch of several (a delete of a record already
    // gone aside, which the halves answer again): the request was too large, not one record.
    const blocking = real.filter((f) => !(f.op === 'delete' && f.code === 'unknownItem'))
    if (ops.length > 1 && blocking.length > 0 && blocking.every((f) => f.code === 'limitExceeded')) return TOO_LARGE

    const conflicts: { name: string; server: RemoteRecord }[] = []
    const gone: string[] = []
    const failed: FailedRecord[] = []
    const missingDeletes: string[] = []
    for (const f of real) {
      if (f.op === 'delete' && f.code === 'unknownItem') missingDeletes.push(f.name)
      else if (f.op === 'save' && f.code === 'unknownItem') gone.push(f.name)
      else if (f.op === 'save' && f.code === 'serverRecordChanged' && f.server) conflicts.push({ name: f.name, server: asRemoteRecord(f.server) })
      else {
        const retry = typeof f.retryAfterSeconds === 'number' && f.retryAfterSeconds > 0 ? f.retryAfterSeconds : undefined
        failed.push(retry === undefined ? { name: f.name, code: f.code } : { name: f.name, code: f.code, retryAfterSeconds: retry })
      }
    }

    if (conflicts.length === 0 && gone.length === 0 && failed.length === 0) {
      if (missingDeletes.length === 0) {
        if (failures.length > 0) {
          // Only collateral answers and no real failure: nothing was saved; the engine sends it again.
          return { ok: false, saved, deleted, conflicts, gone, failed }
        }
        return { ok: true, saved, deleted }
      }
      // A delete of a record that is already gone counts as done (4.2): send the rest again once.
      const rest = ops.filter((o) => !(o.kind === 'delete' && missingDeletes.includes(o.name)))
      if (resend) {
        let again: ModifyResult | typeof TOO_LARGE
        try {
          again = rest.length === 0 ? { ok: true as const, saved: [], deleted: [] } : await this.modifyOnce(zone, rest, false)
        } catch (err) {
          throw withEarlier(err, { saved, deleted: [...deleted, ...missingDeletes] })
        }
        if (again === TOO_LARGE) return TOO_LARGE
        return { ...again, saved: [...saved, ...again.saved], deleted: [...deleted, ...missingDeletes, ...again.deleted] }
      }
    }
    // The batch failed. The missing records' deletes are still done, so they are acknowledged.
    return { ok: false, saved, deleted: [...deleted, ...missingDeletes], conflicts, gone, failed }
  }

  async createMeta(zone: ZoneRef, meta: MetaFields): Promise<CreateMetaResult> {
    const res = await this.call(() => this.native.createMeta(this.scope, toNativeZone(zone), toNativeMeta(meta)))
    if (!isObject(res)) throw malformed('Meta result')
    if (res.created === true && typeof res.systemFields === 'string') return { created: true, systemFields: res.systemFields }
    if (res.created === false) return { created: false, server: asRemoteRecord(res.server) }
    throw malformed('Meta result')
  }

  async fetchMeta(zone: ZoneRef): Promise<RemoteRecord | null> {
    const res = await this.call(() => this.native.fetchMeta(this.scope, toNativeZone(zone)))
    return res === null || res === undefined ? null : asRemoteRecord(res)
  }

  async saveMeta(zone: ZoneRef, meta: MetaFields, systemFields: string): Promise<SaveMetaResult> {
    const answer = await this.raw(() => this.native.saveMeta(this.scope, toNativeZone(zone), toNativeMeta(meta), systemFields))
    if ('error' in answer) {
      // Meta was deleted meanwhile: answered like the fake, as a Meta that names no uploader.
      if (answer.error.code === 'unknownItem') return { ok: false, server: goneMeta() }
      throw toTransportError(answer.error)
    }
    const res = answer.value
    if (!isObject(res)) throw malformed('Meta result')
    if (res.ok === true && typeof res.systemFields === 'string') return { ok: true, systemFields: res.systemFields }
    if (res.ok === false) return { ok: false, server: asRemoteRecord(res.server) }
    throw malformed('Meta result')
  }

  async saveFile(zone: ZoneRef, fields: FileFields, systemFields: string | null, assetPath: string | null): Promise<SaveFileResult> {
    const saveFile = this.native.saveFile
    if (!saveFile) throw new SyncTransportError('internalError', 'This build of the household sync module cannot share files.')
    const save: NativeSave = {
      name: `file:${fields.kind}:${fields.name}`,
      type: RECORD_TYPES.file,
      fields: { kind: fields.kind, name: fields.name, bytes: fields.bytes, stamp: fields.stamp },
      systemFields,
    }
    const answer = await this.raw(() => saveFile.call(this.native, this.scope, toNativeZone(zone), save, assetPath), this.fileTimeoutMs)
    if ('error' in answer) {
      if (FILE_ITEM_CODES.has(answer.error.code)) return { ok: false, code: answer.error.code }
      throw toTransportError(answer.error)
    }
    const res = answer.value
    if (!isObject(res)) throw malformed('file result')
    if (res.ok === true && typeof res.changeTag === 'string' && typeof res.systemFields === 'string') {
      return { ok: true, changeTag: res.changeTag, systemFields: res.systemFields }
    }
    if (res.ok === false) return { ok: false, server: asRemoteRecord(res.server) }
    throw malformed('file result')
  }

  async downloadFile(zone: ZoneRef, name: string, destPath: string): Promise<DownloadFileResult> {
    const downloadFile = this.native.downloadFile
    if (!downloadFile) throw new SyncTransportError('internalError', 'This build of the household sync module cannot share files.')
    const answer = await this.raw(() => downloadFile.call(this.native, this.scope, toNativeZone(zone), name, destPath), this.fileTimeoutMs)
    if ('error' in answer) {
      if (FILE_ITEM_CODES.has(answer.error.code)) return { ok: false, code: answer.error.code }
      throw toTransportError(answer.error)
    }
    if (!isObject(answer.value) || typeof answer.value.bytes !== 'number') throw malformed('download result')
    return { ok: true }
  }
}

/**
 * The CloudKit transport for this device's private (owner) or shared
 * (participant) database, or null when the build cannot sync: no native module
 * (Expo Go, Android, the web, tests) or a build made without
 * OPENSLATE_ICLOUD_SYNC=1.
 */
export function createCloudKitTransport(scope: Scope, native: HouseholdSyncModule | null = getHouseholdSync()): SyncTransport | null {
  if (!native) return null
  try {
    if (!native.isConfigured()) return null
  } catch {
    return null
  }
  return new CloudKitTransport(native, scope)
}

/** A native answer for a sharing call: its value, or CloudKit's code as a SharingError. */
function sharingError(error: NativeError): SharingError {
  const retry = typeof error.retryAfterSeconds === 'number' && error.retryAfterSeconds > 0 ? error.retryAfterSeconds : undefined
  return new SharingError(error.code, error.message ? `${error.code}: ${error.message}` : error.code, retry)
}

const malformedSharing = (what: string) => new SharingError('internalError', `The household sync module returned a malformed ${what}.`)

const PERMISSIONS: ReadonlySet<string> = new Set(['none', 'readOnly', 'readWrite'])

const STATUSES: Readonly<Record<string, ParticipantStatus>> = { pending: 'invited', accepted: 'joined', removed: 'removed' }

/** A native invitation as the runtime's Invitation. */
export function asInvitation(v: unknown): Invitation {
  if (!isObject(v)) throw malformedSharing('invitation')
  const { id, title, ownerName, url, zoneName, zoneOwner, isOwner } = v
  if (typeof id !== 'string' || !id || typeof zoneName !== 'string' || typeof zoneOwner !== 'string') throw malformedSharing('invitation')
  return {
    id,
    title: typeof title === 'string' ? title : '',
    ownerName: typeof ownerName === 'string' ? ownerName : '',
    url: typeof url === 'string' ? url : '',
    zone: { zoneName, ownerName: zoneOwner },
    isOwner: isOwner === true,
  }
}

/** A native participant as the runtime's Participant. */
export function asParticipant(v: unknown): Participant {
  if (!isObject(v) || typeof v.id !== 'string') throw malformedSharing('participant')
  return {
    id: v.id,
    name: typeof v.name === 'string' ? v.name : '',
    owner: v.role === 'owner',
    status: (typeof v.status === 'string' && STATUSES[v.status]) || 'unknown',
    me: v.isCurrentUser === true,
  }
}

/**
 * The household share and the invitations (docs/specs/household-sync.md 4.2, 5, 7.3,
 * 7.4, 7.6, 11.1; phase 4) over the native module. Every failure is a SharingError
 * with CloudKit's code name, so the screen can say what went wrong. Owner calls go to
 * the private database and leaveShare to the shared one; the module decides.
 */
/** What CloudKitSharing needs of the native module: the sharing calls, and its event. */
export type SharingNative = HouseholdSharingModule & Pick<HouseholdSyncModule, 'isConfigured'> & {
  addListener?(event: typeof INVITATION_EVENT, listener: () => void): { remove(): void }
}

export class CloudKitSharing implements SharingApi {
  private readonly timeoutMs: number

  constructor(
    private readonly native: SharingNative,
    opts: { timeoutMs?: number } = {}
  ) {
    this.timeoutMs = opts.timeoutMs ?? NATIVE_CALL_TIMEOUT_MS
  }

  /** A native call's value, or its error. `timed` false: the call waits on the person (the sharing sheet). */
  private async call<T>(run: () => Promise<NativeResult<T>>, timed = true): Promise<T> {
    let res: NativeResult<T>
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      if (timed) {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new NativeCallTimedOut()), this.timeoutMs)
        })
        res = await Promise.race([run(), timeout])
      } else {
        res = await run()
      }
    } catch (err) {
      if (err instanceof NativeCallTimedOut) throw new SharingError('responseLost', 'The household sync module did not answer in time.')
      throw new SharingError('internalError', err instanceof Error ? err.message : String(err))
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
    if (!isObject(res)) throw malformedSharing('answer')
    if (res.error !== undefined) {
      if (!isObject(res.error) || typeof res.error.code !== 'string') throw malformedSharing('error')
      throw sharingError(res.error)
    }
    return res.value as T
  }

  async ensureShare(zone: ZoneRef, title: string): Promise<{ url: string; publicPermission: PublicPermission }> {
    const res = await this.call(() => this.native.ensureShare(toNativeZone(zone), title))
    if (!isObject(res) || typeof res.url !== 'string' || !res.url) throw malformedSharing('share')
    const permission = typeof res.publicPermission === 'string' && PERMISSIONS.has(res.publicPermission) ? (res.publicPermission as PublicPermission) : 'readWrite'
    return { url: res.url, publicPermission: permission }
  }

  async resetPublicPermission(zone: ZoneRef): Promise<'none' | 'reset' | 'no_share'> {
    const res = await this.call(() => this.native.resetPublicPermission(toNativeZone(zone)))
    if (res === 'reset' || res === 'none') return res
    if (res === 'noShare') return 'no_share'
    throw malformedSharing('permission answer')
  }

  async presentShareSheet(zone: ZoneRef, anchor: ShareAnchor | null): Promise<{ changed: boolean }> {
    const a: NativeAnchor =
      anchor && [anchor.x, anchor.y, anchor.width, anchor.height].every(Number.isFinite) ? { x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height } : {}
    const res = await this.call(() => this.native.presentShareSheet(toNativeZone(zone), a), false)
    return { changed: isObject(res) && res.changed === true }
  }

  async participants(zone: ZoneRef): Promise<Participant[]> {
    const res = await this.call(() => this.native.participants(toNativeZone(zone)))
    if (!Array.isArray(res)) throw malformedSharing('participant list')
    return res.map(asParticipant)
  }

  async removeParticipant(zone: ZoneRef, participantId: string): Promise<void> {
    await this.call(() => this.native.removeParticipant(toNativeZone(zone), participantId))
  }

  async stopSharing(zone: ZoneRef): Promise<void> {
    await this.call(() => this.native.stopSharing(toNativeZone(zone)))
  }

  async takePendingInvitation(): Promise<Invitation | null> {
    const res = await this.call(() => this.native.takePendingInvitation())
    return res === null || res === undefined ? null : asInvitation(res)
  }

  async fetchInvitation(url: string): Promise<Invitation> {
    return asInvitation(await this.call(() => this.native.fetchInvitation(url)))
  }

  async acceptInvitation(id: string): Promise<ZoneRef> {
    const res = await this.call(() => this.native.acceptInvitation(id))
    if (!isObject(res) || typeof res.zoneName !== 'string' || typeof res.ownerName !== 'string') throw malformedSharing('zone')
    return { zoneName: res.zoneName, ownerName: res.ownerName }
  }

  async leaveShare(zone: ZoneRef): Promise<void> {
    await this.call(() => this.native.leaveShare(toNativeZone(zone)))
  }

  async qrCode(text: string, size: number): Promise<string> {
    const res = await this.call(() => this.native.qrCodePng(text, Math.max(64, Math.min(2048, Math.round(size)))))
    if (typeof res !== 'string' || !res.startsWith('file://')) throw malformedSharing('QR code')
    return res
  }

  onInvitation(fn: () => void): () => void {
    if (typeof this.native.addListener !== 'function') return () => undefined
    const sub = this.native.addListener(INVITATION_EVENT, () => fn())
    return () => sub.remove()
  }
}

/** The household share and invitations, or null when the build cannot sync (as createCloudKitTransport). */
export function createCloudKitSharing(native: SharingNative | null = getHouseholdSync()): SharingApi | null {
  if (!native) return null
  try {
    if (!native.isConfigured()) return null
  } catch {
    return null
  }
  return new CloudKitSharing(native)
}


/** The record names the CloudKit check uses in its throwaway zone. */
const PROBE = { again: 'probe:again', gone: 'probe:gone', fresh: 'probe:fresh', missing: 'probe:missing' } as const

/** A Row record for the probe zone, in the protocol's fields (the schema of cloudkit-schema.ckdb). */
function probeSave(name: string, systemFields: string | null): NativeSave {
  return {
    name,
    type: RECORD_TYPES.row,
    fields: { t: 'probe', rid: name.slice('probe:'.length), shape: 1, stamp: '2026-01-01T00:00:00.000Z|probe', data: '{}' },
    systemFields,
  }
}

/**
 * The development-only CloudKit check (docs/specs/household-sync.md 16.5, items 16
 * and 17; section 19). In a throwaway zone `probe` of the private database it saves
 * two records, deletes both, saves one again with its old system fields, deletes a
 * record that does not exist in one atomic batch with a new save, and fetches the
 * zone's changes since before the first save. It reports whether the save of the
 * deleted record answered `unknownItem` or re-created it, whether the missing
 * record's delete answered `unknownItem`, whether the feed reported the deletion of
 * the record that stayed deleted, and every code a deletion answered. Then it
 * deletes the zone. It reads and writes nothing else, and never the household zone.
 *
 * Settings, Household sharing offers it only in development builds, behind the PIN.
 * Answers go straight from the native module, without the transport's unknownItem
 * rules, so they are what CloudKit said.
 */
export async function runCloudKitCheck(native: HouseholdSyncModule | null = getHouseholdSync()): Promise<CloudKitCheckReport> {
  const report: CloudKitCheckReport = {
    saveAfterDelete: 'not run',
    deleteMissing: 'not run',
    deleteMissingBatchSave: 'not run',
    feedReportsDeletion: null,
    deletionCodes: [],
    zoneDeleted: false,
    steps: [],
  }
  const step = (text: string) => report.steps.push(text)
  if (!native || !native.isConfigured()) {
    step('This build has no household sync (OPENSLATE_ICLOUD_SYNC is not 1).')
    return report
  }
  const failedOf = (res: NativeResult<unknown>) => (res.error ? res.error.code : null)
  const itemCode = (res: NativeResult<{ saved: { name: string }[]; deleted: string[]; failures: NativeItemFailure[] }>, name: string, op: 'save' | 'delete') => {
    if (res.error) return res.error.code
    const v = res.value
    if (!isObject(v)) return 'malformed'
    const failures = Array.isArray(v.failures) ? (v.failures as NativeItemFailure[]) : []
    const f = failures.find((x) => x.name === name && x.op === op)
    if (f) return f.code
    const done = op === 'save' ? (Array.isArray(v.saved) ? v.saved.some((x) => x.name === name) : false) : Array.isArray(v.deleted) && v.deleted.includes(name)
    return done ? 'ok' : 'not reported'
  }
  const created = await native.createZone('probe')
  if (created.error || !created.value) {
    step(`createZone(probe): ${created.error?.code ?? 'no zone'}`)
    return report
  }
  const zone = created.value
  step('createZone(probe): ok')
  try {
    const start = await native.fetchZoneChanges('private', zone, null, 100)
    if (start.error || !start.value) {
      step(`fetchZoneChanges(from the start): ${failedOf(start) ?? 'no answer'}`)
      return report
    }
    const token = start.value.token
    step('fetchZoneChanges(from the start): ok')

    const first = await native.modifyAtomic('private', zone, [probeSave(PROBE.again, null), probeSave(PROBE.gone, null)], [])
    step(`save ${PROBE.again} and ${PROBE.gone}: ${itemCode(first, PROBE.again, 'save')}, ${itemCode(first, PROBE.gone, 'save')}`)
    const saved = first.value && Array.isArray(first.value.saved) ? first.value.saved.find((x) => x.name === PROBE.again) : undefined
    if (!saved) return report
    const oldFields = saved.systemFields

    const del = await native.modifyAtomic('private', zone, [], [PROBE.again, PROBE.gone])
    const delCodes = [itemCode(del, PROBE.again, 'delete'), itemCode(del, PROBE.gone, 'delete')]
    report.deletionCodes.push(...delCodes)
    step(`delete ${PROBE.again} and ${PROBE.gone}: ${delCodes.join(', ')}`)

    const again = await native.modifyAtomic('private', zone, [probeSave(PROBE.again, oldFields)], [])
    report.saveAfterDelete = itemCode(again, PROBE.again, 'save')
    step(`save ${PROBE.again} again with its old system fields: ${report.saveAfterDelete}`)

    const missing = await native.modifyAtomic('private', zone, [probeSave(PROBE.fresh, null)], [PROBE.missing])
    report.deleteMissing = itemCode(missing, PROBE.missing, 'delete')
    report.deleteMissingBatchSave = itemCode(missing, PROBE.fresh, 'save')
    report.deletionCodes.push(report.deleteMissing)
    step(`one atomic batch, save ${PROBE.fresh} and delete ${PROBE.missing}: save ${report.deleteMissingBatchSave}, delete ${report.deleteMissing}`)

    const feed = await native.fetchZoneChanges('private', zone, token, 100)
    if (feed.error || !feed.value) {
      step(`fetchZoneChanges(since before the first save): ${failedOf(feed) ?? 'no answer'}`)
    } else {
      const deleted = Array.isArray(feed.value.deleted) ? feed.value.deleted : []
      report.feedReportsDeletion = deleted.includes(PROBE.gone)
      step(`fetchZoneChanges(since before the first save): deletions [${deleted.join(', ')}]`)
    }
    return report
  } finally {
    const gone = await native.deleteZone('private', zone)
    report.zoneDeleted = !gone.error
    step(`deleteZone(probe): ${gone.error?.code ?? 'ok'}`)
  }
}
