/**
 * JS side of the OpenSlate household sync module (iOS only, CloudKit;
 * docs/specs/household-sync.md, sections 4.2 and 5).
 *
 * This is the only file that names the native module, and
 * lib/sync/cloudkit-transport.ts is the only file that imports it
 * (lib/no-cloud-code.test.ts, the household sync allowance). Keep it free of
 * app imports: it describes the native calls and nothing else.
 *
 * `getHouseholdSync()` is null when the native module is not in the app: Expo
 * Go, Android, the web and unit tests. A build made without
 * OPENSLATE_ICLOUD_SYNC=1 has the module but `isConfigured()` is false, and
 * every call answers the error code `notConfigured` without touching CloudKit.
 *
 * Every async call resolves to an envelope, `{ value }` or `{ error }`, and
 * never rejects for a CloudKit failure, so the transport reads CloudKit's code
 * name (`zoneNotFound`, `requestRateLimited`, ...) and its retry time directly
 * instead of parsing an error message.
 */
import { requireOptionalNativeModule } from 'expo'

/** The owner's private database, or a participant's shared database. Never the public one. */
export type NativeScope = 'private' | 'shared'

/** A record zone as CloudKit names it. */
export interface NativeZone {
  zoneName: string
  ownerName: string
}

/** A CloudKit record: plain fields, plus `data` read from encryptedValues. */
export interface NativeRecord {
  name: string
  type: string
  /** recordChangeTag as a plain string. */
  changeTag: string
  /** encodeSystemFields, base64; opaque to JavaScript. */
  systemFields: string
  fields: Record<string, string | number | null>
}

/** A failed call: CloudKit's CKError code name (or `notConfigured`, `invalidArguments`, `internalError`). */
export interface NativeError {
  code: string
  message?: string
  retryAfterSeconds?: number
}

export type NativeResult<T> = { value: T; error?: undefined } | { error: NativeError; value?: undefined }

/** One record to save in a batch. `systemFields` null: a new record. */
export interface NativeSave {
  name: string
  type: string
  fields: Record<string, string | number | null>
  systemFields: string | null
}

export interface NativeSaved {
  name: string
  changeTag: string
  systemFields: string
}

/**
 * One item of a batch that did not go through. In an atomic batch the items
 * that did not fail themselves answer `batchRequestFailed`.
 */
export interface NativeItemFailure {
  name: string
  op: 'save' | 'delete'
  code: string
  message?: string
  retryAfterSeconds?: number
  /** serverRecordChanged: the record as the server has it. */
  server?: NativeRecord
}

/** One atomic CKModifyRecordsOperation (ifServerRecordUnchanged). */
export interface NativeModifyResult {
  saved: NativeSaved[]
  deleted: string[]
  failures: NativeItemFailure[]
}

export interface NativeZoneChanges {
  records: NativeRecord[]
  deleted: string[]
  token: string
  moreComing: boolean
}

export interface NativeDatabaseChanges {
  changed: NativeZone[]
  deleted: NativeZone[]
  purged: NativeZone[]
  token: string
}

/** The Meta record's fields (section 4.1). */
export type NativeMetaFields = Record<string, string | number>

/** The zone-wide share of the owner's household zone (7.3). */
export interface NativeShare {
  url: string
  /** `none`, `readOnly` or `readWrite`; never set to anything but `none` by this module. */
  publicPermission: string
}

/** A household invitation the module holds until the person confirms (7.4). */
export interface NativeInvitation {
  /** Names the CKShare.Metadata the module holds. */
  id: string
  title: string
  /** The share owner's name as iCloud reports it, or empty. */
  ownerName: string
  url: string
  zoneName: string
  /** The zone owner's user record name. */
  zoneOwner: string
  /** The signed-in Apple ID owns this share. */
  isOwner: boolean
}

/** One person in the share (7.6). */
export interface NativeParticipant {
  id: string
  name: string
  /** `owner`, `privateUser`, `publicUser` or `unknown`. */
  role: string
  /** `pending`, `accepted`, `removed` or `unknown`. */
  status: string
  isCurrentUser: boolean
}

/** Where the sharing sheet's popover points on iPad, in window coordinates; empty: the middle of the screen. */
export type NativeAnchor = { x: number; y: number; width: number; height: number } | Record<string, never>

export interface HouseholdSyncModule {
  /** Whether this build was made with OPENSLATE_ICLOUD_SYNC=1 (its Info.plist names the container). Never touches CloudKit. */
  isConfigured(): boolean
  accountStatus(): Promise<NativeResult<string>>
  findZones(): Promise<NativeResult<{ private: NativeZone[]; shared: NativeZone[] }>>
  /** In the private database; only `household` and `probe` (16.5, item 16). */
  createZone(name: string): Promise<NativeResult<NativeZone>>
  deleteZone(scope: NativeScope, zone: NativeZone): Promise<NativeResult<null>>
  /** The whole database change feed since `token` (null: from the start). */
  fetchDatabaseChanges(scope: NativeScope, token: string | null): Promise<NativeResult<NativeDatabaseChanges>>
  /** One page of the zone change feed since `token` (null: the whole zone). */
  fetchZoneChanges(scope: NativeScope, zone: NativeZone, token: string | null, pageSize: number): Promise<NativeResult<NativeZoneChanges>>
  /** One atomic batch of saves and deletes; saved whole or not at all. */
  modifyAtomic(scope: NativeScope, zone: NativeZone, saves: NativeSave[], deletes: string[]): Promise<NativeResult<NativeModifyResult>>
  fetchMeta(scope: NativeScope, zone: NativeZone): Promise<NativeResult<NativeRecord | null>>
  /** Saves Meta with no system fields, so it fails when a Meta already exists. */
  createMeta(
    scope: NativeScope,
    zone: NativeZone,
    fields: NativeMetaFields
  ): Promise<NativeResult<{ created: true; systemFields: string } | { created: false; server: NativeRecord }>>
  /** ifServerRecordUnchanged with the given system fields. */
  saveMeta(
    scope: NativeScope,
    zone: NativeZone,
    fields: NativeMetaFields,
    systemFields: string
  ): Promise<NativeResult<{ ok: true; systemFields: string } | { ok: false; server: NativeRecord }>>
}

/**
 * Photos and pictures (phase 5, section 9): one `File` record at a time, its asset
 * sent from, or written to, a file inside the app's documents folder (the module
 * refuses any other path with invalidArguments and never writes anywhere else).
 */
export interface HouseholdFilesModule {
  /**
   * Saves a File record (ifServerRecordUnchanged) with `fields` (kind, name, bytes,
   * stamp) and, unless `assetPath` is null, the asset read from that file.
   * `{ ok: false, server }` for serverRecordChanged; another refusal of this record is
   * an error with CloudKit's code (assetFileNotFound, unknownItem, ...).
   */
  saveFile(
    scope: NativeScope,
    zone: NativeZone,
    save: NativeSave,
    assetPath: string | null
  ): Promise<NativeResult<{ ok: true; changeTag: string; systemFields: string } | { ok: false; server: NativeRecord }>>
  /** Fetches File record `name` with its asset only and writes the asset to `destPath`; the bytes written. */
  downloadFile(scope: NativeScope, zone: NativeZone, name: string, destPath: string): Promise<NativeResult<{ bytes: number }>>
}

/**
 * Sharing the household across Apple IDs (phase 4; sections 5, 7.3, 7.4, 7.6 and
 * 11.1). Owner calls use the private database; leaveShare the shared one.
 */
export interface HouseholdSharingModule {
  /** The zone-wide share of the owner's zone (private database), created when missing with publicPermission none. */
  ensureShare(zone: NativeZone, title: string): Promise<NativeResult<NativeShare>>
  /** Sets the share's publicPermission back to none: `reset`, or `none` when it already was, `noShare` without a share. */
  resetPublicPermission(zone: NativeZone): Promise<NativeResult<string>>
  /** UICloudSharingController offering private, read-write participation only; resolves when it closes. */
  presentShareSheet(zone: NativeZone, anchor: NativeAnchor): Promise<NativeResult<{ changed: boolean }>>
  participants(zone: NativeZone): Promise<NativeResult<NativeParticipant[]>>
  removeParticipant(zone: NativeZone, participantId: string): Promise<NativeResult<null>>
  /** Deletes the share; the zone stays. */
  stopSharing(zone: NativeZone): Promise<NativeResult<null>>
  /** The invitation the scene delegate hook put in the slot, taken out of it and held under an id; null when none. */
  takePendingInvitation(): Promise<NativeResult<NativeInvitation | null>>
  /** CKFetchShareMetadataOperation for a pasted link; held like a tapped invitation. */
  fetchInvitation(url: string): Promise<NativeResult<NativeInvitation>>
  /** CKAcceptSharesOperation for a held invitation, only after the person confirmed. */
  acceptInvitation(id: string): Promise<NativeResult<NativeZone>>
  /** A participant leaves the share (shared database). */
  leaveShare(zone: NativeZone): Promise<NativeResult<null>>
  /** A QR code PNG made with CoreImage, written to the app's caches; a file:// URI. */
  qrCodePng(text: string, size: number): Promise<NativeResult<string>>
}

/** The module's one event: a link was tapped while the app runs (it carries nothing; the slot holds the invitation). */
export const INVITATION_EVENT = 'onInvitation'

/** The whole native module; its object also emits events (expo-modules-core's EventEmitter). */
export type HouseholdSyncNative = HouseholdSyncModule & HouseholdSharingModule & HouseholdFilesModule & {
  addListener?(event: typeof INVITATION_EVENT, listener: () => void): { remove(): void }
}

let cached: HouseholdSyncNative | null | undefined

/** The native module, or null when this build does not contain it. Never throws. */
export function getHouseholdSync(): HouseholdSyncNative | null {
  if (cached !== undefined) return cached
  try {
    cached = requireOptionalNativeModule<HouseholdSyncModule>('OpenSlateHouseholdSync') as HouseholdSyncNative | null
  } catch {
    cached = null
  }
  return cached
}
