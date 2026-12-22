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

let cached: HouseholdSyncModule | null | undefined

/** The native module, or null when this build does not contain it. Never throws. */
export function getHouseholdSync(): HouseholdSyncModule | null {
  if (cached !== undefined) return cached
  try {
    cached = requireOptionalNativeModule<HouseholdSyncModule>('OpenSlateHouseholdSync')
  } catch {
    cached = null
  }
  return cached
}
