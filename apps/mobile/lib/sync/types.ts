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

/** The kinds of file a synced row names (section 9): a photo or video, a reward picture, a recipe picture. */
export type FileKind = 'photo' | 'reward' | 'recipe'

/**
 * The plain fields of a `File` record `file:<kind>:<name>` (4.1). The asset is sent
 * from the local file and downloaded with a request of its own (section 9); a record
 * for a file over MAX_SYNC_FILE_BYTES carries none, and its `bytes` tell the other
 * devices why ("Too large to share").
 */
export interface FileFields {
  kind: FileKind
  /** The file name the rows hold (media.file_name, or a picture's `file:<name>`). */
  name: string
  /** The file's size in bytes. */
  bytes: number
  /** '<ISO-8601 UTC ms>|<device_id>' of the device that saved it. */
  stamp: string
}

/**
 * The answer for one File record saved (ifServerRecordUnchanged): saved; the record
 * exists already (another device saved the same file, with the server's record); or a
 * refusal of this one file with CloudKit's code (assetFileNotFound, unknownItem,
 * invalidArguments, limitExceeded, ...). A whole-call failure (no network, iCloud
 * storage full, the zone gone) throws SyncTransportError instead.
 */
export type SaveFileResult =
  | { ok: true; changeTag: string; systemFields: string }
  | { ok: false; server: RemoteRecord; code?: undefined }
  | { ok: false; code: string; server?: undefined }

/**
 * The answer for one asset downloaded: written to the destination, or not with
 * CloudKit's code (unknownItem: the record is gone; assetNotAvailable: it has no asset;
 * invalidArguments: a destination outside the app's folders). A whole-call failure throws.
 */
export type DownloadFileResult = { ok: true } | { ok: false; code: string }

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
  /**
   * Saves the File record of one file (section 9, phase 5) with ifServerRecordUnchanged:
   * with its asset read from `assetPath` (an absolute path inside the app's documents
   * folder), or without an asset (`null`: a file too large to share).
   */
  saveFile(zone: ZoneRef, fields: FileFields, systemFields: string | null, assetPath: string | null): Promise<SaveFileResult>
  /**
   * Downloads the asset of File record `name` with a request of its own and writes it to
   * `destPath` (an absolute path inside the app's documents folder, checked again by the
   * native module, which never writes anywhere else).
   */
  downloadFile(zone: ZoneRef, name: string, destPath: string): Promise<DownloadFileResult>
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

/**
 * Inviting and joining across Apple IDs (docs/specs/household-sync.md 4.2, 7.3, 7.4,
 * 7.6 and 11.1; phase 4, #280). The engine never uses these: the runtime
 * (./runtime.ts) calls them for Settings, Household sharing and the join question.
 * CloudKit does the work through the native module (./cloudkit-transport.ts); the
 * tests use FakeCloudKit's sharing (./testing/fake-cloudkit.ts).
 */

/** A household invitation the module holds until the person confirms (7.4 step 2). */
export interface Invitation {
  /** Names the CKShare.Metadata the module holds; acceptInvitation takes it. */
  id: string
  /** The share's title, which whoever sent the invitation chose (the household name). */
  title: string
  /** The share owner's name as iCloud reports it (empty when iCloud gives none). */
  ownerName: string
  /** The share link. */
  url: string
  /** The shared zone: its name and its owner's user record name. */
  zone: ZoneRef
  /** The person who opened it owns the share: their own household, not one to join. */
  isOwner: boolean
}

export type ParticipantStatus = 'invited' | 'joined' | 'removed' | 'unknown'

/** One person in the household's share (7.6). */
export interface Participant {
  /** Opaque: removeParticipant takes it. */
  id: string
  /** As iCloud reports it (may be empty for someone who has not joined yet). */
  name: string
  /** The owner of the share (the household's iCloud account). */
  owner: boolean
  status: ParticipantStatus
  /** The Apple Account this device is signed in to. */
  me: boolean
}

/** Where the Invite button is on screen, in window coordinates: the sharing sheet's popover points at it on iPad. */
export interface ShareAnchor {
  x: number
  y: number
  width: number
  height: number
}

export type PublicPermission = 'none' | 'readOnly' | 'readWrite'

/** What the owner's device and an invited device ask of CloudKit to share the household. */
export interface SharingApi {
  /** The zone-wide share of the owner's zone, created when there is none, never public (7.3 step 1). */
  ensureShare(zone: ZoneRef, title: string): Promise<{ url: string; publicPermission: PublicPermission }>
  /** Sets the share's public permission back to none when it is anything else (7.3 step 1). */
  resetPublicPermission(zone: ZoneRef): Promise<'none' | 'reset' | 'no_share'>
  /** Apple's sharing sheet with private, read-write participation only; resolves when it closes. */
  presentShareSheet(zone: ZoneRef, anchor: ShareAnchor | null): Promise<{ changed: boolean }>
  /** The people in the share, the owner included (7.6). */
  participants(zone: ZoneRef): Promise<Participant[]>
  removeParticipant(zone: ZoneRef, participantId: string): Promise<void>
  /** Deletes the share; the zone and its records stay (11.1). */
  stopSharing(zone: ZoneRef): Promise<void>
  /** The invitation the scene delegate hook stored, taken out of the slot (section 5). */
  takePendingInvitation(): Promise<Invitation | null>
  /** The paste-link fallback (section 5): the invitation a share link names, held like a tapped one. */
  fetchInvitation(url: string): Promise<Invitation>
  /** Accepts a held invitation, only after the person confirmed (7.4 step 3). */
  acceptInvitation(id: string): Promise<ZoneRef>
  /** A participant leaves the household's share (11.1). */
  leaveShare(zone: ZoneRef): Promise<void>
  /** A QR code of `text` as a PNG file (file:// URI), made on the device (7.3 step 3). */
  qrCode(text: string, size: number): Promise<string>
  /** Wakes the caller when a link is tapped while the app runs; the slot stays the source of truth. */
  onInvitation(fn: () => void): () => void
}

/**
 * A failed sharing call, with CloudKit's own code name (unknownItem,
 * permissionFailure, networkUnavailable, ...) or one of the app's:
 * `invalidLink` (not an iCloud share link), `notHousehold` (a share of another app
 * or container), `notConfigured` (a build without household sync).
 */
export class SharingError extends Error {
  readonly code: string
  readonly retryAfterSeconds: number | undefined
  constructor(code: string, message?: string, retryAfterSeconds?: number) {
    super(message ?? code)
    this.name = 'SharingError'
    this.code = code
    this.retryAfterSeconds = retryAfterSeconds
  }
}
