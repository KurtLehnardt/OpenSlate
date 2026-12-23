/**
 * The transport seam of household sync (docs/specs/household-sync.md 4 and
 * 4.2). The engine (./engine.ts) only talks to SyncTransport. Phase 2 adds
 * cloudkit-transport.ts over the native module; tests use the in-memory
 * FakeCloudKit (./testing/fake-cloudkit.ts) with the same semantics.
 *
 * Nothing here calls the network: these are types and one error class.
 */

/** The one record zone a household lives in. */
export const ZONE_NAME = 'household'

/** The owner's private database, or a participant's shared database. */
export type Scope = 'private' | 'shared'

/** A record zone: its name and the CloudKit user record name of its owner. */
export interface ZoneRef {
  zoneName: string
  ownerName: string
}

export type AccountStatus = 'available' | 'noAccount' | 'restricted' | 'temporarilyUnavailable' | 'unknown'

/** The record types of protocol version 1 (4.1), fixed for the life of the protocol. */
export const RECORD_TYPES = { row: 'Row', file: 'File', meta: 'Meta', share: 'cloudkit.share' } as const

/** The plain fields of a `Row` record (4.1). `data` is the row as JSON and is sent in encryptedValues. */
export interface RowFields {
  /** Table name. */
  t: string
  /** Row id. */
  rid: string
  /** The sync shape version of the build that wrote it (8.7), not SCHEMA_VERSION. */
  shape: number
  /** '<ISO-8601 UTC ms>|<device_id>' (8.3). */
  stamp: string
  /** The raw SQLite row as JSON, as backups store it. */
  data: string
}

/** The fields of the `Meta` record (4.1). */
export interface MetaFields {
  /** Sync protocol version; starts at 1. */
  proto: number
  householdId: string
  /** 1 once the first upload or a Replace has finished (8.1 step 6). */
  ready: 0 | 1
  /** device_id of the device running that upload. */
  uploader: string
  /** ISO-8601 UTC: when the uploader last showed it is still uploading. */
  heartbeatAt: string
}

/** A record as the transport returns it (the native module's NativeRecord, decoded). */
export interface RemoteRecord {
  name: string
  type: string
  /** recordChangeTag as a plain string. */
  changeTag: string
  /** Encoded system fields, opaque to JavaScript; sent with the next save. */
  systemFields: string
  fields: Record<string, string | number | null>
}

/**
 * One item of an atomic batch. Order matters: the transport halves a batch in
 * order (limitExceeded), so a deletion placed ahead of a save stays ahead of
 * it. Items with the same `group` are never split across halves.
 */
export type BatchOp =
  | { kind: 'save'; name: string; fields: RowFields; systemFields: string | null; group?: string }
  | { kind: 'delete'; name: string; group?: string }

export interface SavedRecord {
  name: string
  changeTag: string
  systemFields: string
}

export interface FailedRecord {
  name: string
  code: string
  retryAfterSeconds?: number
}

/**
 * The result of one atomic batch (4.2). On failure, `saved` and `deleted` list
 * what halves sent before the failing one saved (limitExceeded halving), which
 * the engine acknowledges; nothing of the failing half was saved. When a later
 * half fails as a whole instead (it throws), the error carries those lists
 * (SyncTransportError.partial).
 */
export type ModifyResult =
  | { ok: true; saved: SavedRecord[]; deleted: string[] }
  | {
      ok: false
      saved: SavedRecord[]
      deleted: string[]
      /** serverRecordChanged, with the server's record. */
      conflicts: { name: string; server: RemoteRecord }[]
      /** A save answered unknownItem: the record was deleted meanwhile. */
      gone: string[]
      failed: FailedRecord[]
    }

export interface ZoneChanges {
  records: RemoteRecord[]
  deleted: string[]
  token: string
  moreComing: boolean
}

export interface DatabaseChanges {
  changed: ZoneRef[]
  deleted: ZoneRef[]
  purged: ZoneRef[]
  token: string
}

export type CreateMetaResult = { created: true; systemFields: string } | { created: false; server: RemoteRecord }
export type SaveMetaResult = { ok: true; systemFields: string } | { ok: false; server: RemoteRecord }

/**
 * What the engine needs from CloudKit, bound to one database: the device's
 * private database (the owner, and devices on the owner's Apple ID) or its
 * shared database (a participant).
 */
export interface SyncTransport {
  readonly scope: Scope
  accountStatus(): Promise<AccountStatus>
  findZones(): Promise<{ private: ZoneRef[]; shared: ZoneRef[] }>
  createZone(name: string): Promise<ZoneRef>
  deleteZone(zone: ZoneRef): Promise<void>
  /** The database change feed since `token` (8.2 step 1): deleted and purged zones. */
  fetchDatabaseChanges(token: string | null): Promise<DatabaseChanges>
  /** One page of the zone change feed since `token` (null: the whole zone). */
  fetchChanges(zone: ZoneRef, token: string | null, pageSize: number): Promise<ZoneChanges>
  /** One atomic batch, saved whole or not at all (halved on limitExceeded, 4.2). Saves use ifServerRecordUnchanged. */
  modifyAtomic(zone: ZoneRef, ops: readonly BatchOp[]): Promise<ModifyResult>
  /** Saves Meta with no system fields, so it fails if a Meta already exists (7.2). */
  createMeta(zone: ZoneRef, meta: MetaFields): Promise<CreateMetaResult>
  fetchMeta(zone: ZoneRef): Promise<RemoteRecord | null>
  /** ifServerRecordUnchanged: a heartbeat, ready = 1, or a Replace claiming the upload. */
  saveMeta(zone: ZoneRef, meta: MetaFields, systemFields: string): Promise<SaveMetaResult>
}

/** Codes a whole transport call can fail with (CloudKit's CKError names). */
export type SyncErrorCode =
  /** No network: the request was not sent. */
  | 'networkUnavailable'
  /**
   * The request may have reached iCloud, but no answer came back (CloudKit's
   * networkFailure or serverResponseLost, or a native call that timed out): what it
   * saved is unknown. Saves are conditional, so a retry is safe.
   */
  | 'responseLost'
  | 'changeTokenExpired'
  | 'zoneNotFound'
  | 'userDeletedZone'
  | 'notAuthenticated'
  | 'accountChanged'
  | 'quotaExceeded'
  | 'permissionFailure'
  | 'participantMayNeedVerification'
  | 'requestRateLimited'
  | 'zoneBusy'
  | 'serviceUnavailable'
  | 'internalError'

/** A failed transport call. */
export class SyncTransportError extends Error {
  readonly code: SyncErrorCode
  readonly retryAfterSeconds: number | undefined
  /**
   * modifyAtomic: what earlier requests of the call saved and deleted before this
   * one failed (the halves of a batch halved after limitExceeded, 4.2). Those are
   * in the cloud whatever the code says; the engine acknowledges them.
   */
  partial?: { saved: SavedRecord[]; deleted: string[] }
  constructor(code: SyncErrorCode, message?: string, retryAfterSeconds?: number) {
    super(message ?? code)
    this.name = 'SyncTransportError'
    this.code = code
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/**
 * A later request of a modifyAtomic call threw `err`: put what the earlier ones saved
 * and deleted ahead of what the error already carries, and return it to rethrow.
 * Anything but a SyncTransportError (a bug, a crash) is returned as it is.
 */
export function withEarlier(err: unknown, earlier: { saved: readonly SavedRecord[]; deleted: readonly string[] }): unknown {
  if (!(err instanceof SyncTransportError) || (earlier.saved.length === 0 && earlier.deleted.length === 0)) return err
  err.partial = { saved: [...earlier.saved, ...(err.partial?.saved ?? [])], deleted: [...earlier.deleted, ...(err.partial?.deleted ?? [])] }
  return err
}

/** Per-record codes that cannot succeed on a retry: the record is held back (8.1 step 3). */
export const PERMANENT_RECORD_CODES: ReadonlySet<string> = new Set([
  'invalidArguments',
  'constraintViolation',
  'limitExceeded',
  'assetFileNotFound',
])

/**
 * Codes that only say "not now": the cycle waits at least retryAfterSeconds. The
 * runtime (./runtime.ts, through the scheduler) treats `responseLost` exactly as it
 * treats `networkUnavailable`: the same backoff and retry, no pause, and no error
 * state of its own (./sharing-copy.ts shows both as waiting for a connection). The
 * engine tells the two apart only for sync.inflight (8.3 rule 4).
 */
export const RETRYABLE_CODES: ReadonlySet<string> = new Set(['requestRateLimited', 'zoneBusy', 'serviceUnavailable', 'networkUnavailable', 'responseLost', 'internalError'])

/** Codes the person sees as "waiting for a connection": no network, or an answer that never came (8.9). */
export const CONNECTION_CODES: ReadonlySet<string> = new Set(['networkUnavailable', 'responseLost'])

/**
 * Whole-call codes whose request saved nothing for sure: no network, or an answer
 * from CloudKit that refused the whole call. After `responseLost` or `internalError`
 * the request may have been applied (8.3 rule 4 keeps its stamps in sync.inflight).
 */
export const NOTHING_SAVED_CODES: ReadonlySet<string> = new Set([
  'networkUnavailable',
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
])

/**
 * The answers of the development-only CloudKit check (16.5, items 16 and 17), run in a
 * throwaway `probe` zone of the private database (runCloudKitCheck in
 * ./cloudkit-transport.ts). An answer is the code CloudKit gave, `ok` for a plain
 * success, or `not run` when an earlier step stopped the check.
 */
export interface CloudKitCheckReport {
  /** A record saved, deleted, then saved again with its old system fields: `unknownItem`, or `ok` (CloudKit re-created it). */
  saveAfterDelete: string
  /** A delete of a record that does not exist, in one atomic batch with a new save: `unknownItem`, or `ok`. */
  deleteMissing: string
  /** What that batch's save answered (`batchRequestFailed` when the missing record's delete failed the batch). */
  deleteMissingBatchSave: string
  /** Whether the zone feed, fetched from before the first save, reported a record created and deleted since (null: not run). */
  feedReportsDeletion: boolean | null
  /** Every code the check's deletions answered (item 17: never invalidArguments, constraintViolation or limitExceeded). */
  deletionCodes: string[]
  /** Whether the probe zone was deleted at the end. */
  zoneDeleted: boolean
  /** What happened, step by step, to record in the pull request. */
  steps: string[]
}
