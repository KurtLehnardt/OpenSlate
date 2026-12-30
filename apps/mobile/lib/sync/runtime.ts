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
 *     that device's device_id (and its sync state, if sync was on). Keychain items
 *     saved "this device only" do not travel in a restore or migration, so when
 *     the device marker (the device_id, in this device's Keychain) is missing or
 *     different, the database gets a new device_id and then the marker; with sync
 *     state it is a copy, and sync is turned off with a notice in the same
 *     transaction. Local data stays, and turning sync on again goes through the
 *     11.2 choice.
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
 *   - Sharing across Apple IDs (phase 4, #280; 7.3, 7.4, 7.6, 11.1), through the
 *     injected SharingApi: the owner invites (the zone-wide share, Apple's sharing
 *     sheet, the QR code), sees who is in the household, removes a person or stops
 *     sharing; a participant leaves. An invitation tapped on this device is taken
 *     from the module's slot at start, on every return to the foreground and when
 *     the module says a link was tapped; nothing is accepted until the person
 *     confirms (joinInvitation), and the join goes through the engine (12.4). At the
 *     start of every run on the owner's device the share's public permission is
 *     read and set back to none if anything else made it public (7.3 step 1).
 *   - One run after a write by voice, while the app is not on the screen
 *     (syncOffScreen; docs/specs/smart-home.md 5.5). It is a run of the same scheduler,
 *     so the checks, the locks and the rule of one run at a time are the same. A run off
 *     the screen moves rows only: photos and pictures wait for the next run on the screen.
 */
import { ALL_TABLES } from '../db/bus'
import type { Driver } from '../db/driver'
import { KV_KEYS } from '../db/kv-keys'
import { generateId } from '../utils'
import { isSyncTable, parseRecordName } from './codec'
import type { SyncFileStore } from './files'
import { lookForHousehold, type HouseholdLookup } from './lookup'
import { readMeta, SyncEngine, type CycleResult, type JoinOptions, type JoinResult, type SyncEngineOptions, type TurnOnResult } from './engine'
import { createSyncScheduler, type SyncScheduler } from './scheduler'
import {
  compactTombstones,
  currentEpoch,
  hasSyncState,
  isSyncEnabled,
  kvDelete,
  kvRead,
  pendingChangeCount,
  readStatus,
  readUploadMarker,
  readZone,
  turnOffSync,
  uploadStopped,
  writeStatus,
  type StoredZone,
  type SyncStatus,
  type UploadMarker,
} from './state'
import {
  SharingError,
  ZONE_NAME,
  type CloudKitCheckReport,
  type Invitation,
  type Participant,
  type Scope,
  type ShareAnchor,
  type SharingApi,
  type SyncTransport,
  type ZoneRef,
} from './types'
import type { JoinImpact } from './sharing-copy'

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
  /**
   * Called when isDimmed() may have changed (the screensaver or sleep mode came or went); returns
   * the unsubscribe function. Absent: the change is seen after the next run only.
   */
  subscribeDimmed?(fn: () => void): () => void
  now?: () => Date
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  onError?(err: unknown): void
  /** The development-only CloudKit check (16.5, item 16); absent in release builds. */
  cloudKitCheck?: () => Promise<CloudKitCheckReport>
  /** The household share and the invitations (phase 4); absent: nothing here shares or joins across Apple IDs. */
  sharing?: SharingApi
  /** Engine options for tests (batch sizes, a join lock of their own). */
  engine?: Partial<Omit<SyncEngineOptions, 'db' | 'transport' | 'now' | 'build' | 'osVersion' | 'emit' | 'emitAll'>>
  /** This device's photo and picture files (phase 5, ./files.ts); absent: a cycle syncs rows only. */
  files?: SyncFileStore
  /** The commands from Siri that have not been done yet: the question before a join reads them, and the join deletes those. */
  waitingCommands?: { ids(): readonly string[]; clear(ids: readonly string[]): boolean }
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
  /**
   * Local changes not in iCloud yet (11.1). Not counted while an upload runs (0): the
   * upload sends every row, and counting scans the whole change log every second.
   */
  pending: number
  /**
   * The held-back changes sync.status names (8.1 step 3, #342), with what this device has of
   * each, read from its row when the view is read: sync.status keeps only the record names.
   */
  heldBack: HeldBackItem[]
}

/** A held-back change as the screen names it (#342). */
export interface HeldBackItem {
  table: string
  id: string
  /** Whether the row is on this device (the screen opens it only then). */
  exists: boolean
  /** An event's title and start (a series' first start), read from the row here; never stored. */
  event?: { title: string; start: string; allDay: boolean; recurring: boolean }
}

/** What this device has of each held-back record sync.status names: an event's title and start, else only whether its row is here. */
async function heldBackItems(db: Driver, names: readonly string[]): Promise<HeldBackItem[]> {
  const out: HeldBackItem[] = []
  for (const name of names) {
    const p = parseRecordName(name)
    if (!p || !isSyncTable(p.table)) continue
    if (p.table === 'events') {
      const ev = await db.get<{ title: string; start_time: string; all_day: number; recurrence_rule: string | null }>(
        'SELECT title, start_time, all_day, recurrence_rule FROM events WHERE id = ?',
        [p.rowId]
      )
      out.push({
        table: p.table,
        id: p.rowId,
        exists: !!ev,
        ...(ev ? { event: { title: ev.title, start: ev.start_time, allDay: ev.all_day === 1, recurring: ev.recurrence_rule !== null } } : {}),
      })
      continue
    }
    out.push({ table: p.table, id: p.rowId, exists: !!(await db.get(`SELECT 1 AS x FROM "${p.table}" WHERE id = ?`, [p.rowId])) })
  }
  return out
}

/** The marker could not be written to the Keychain (the device is locked): nothing was turned on. */
export type MarkerFailed = { kind: 'marker_failed' }

/** A backup, restore, erase, join or photo import holds its lock: nothing was started. */
export type AppBusy = { kind: 'app_busy' }

/**
 * An owner action on a device that cannot do it: it does not sync the household as its
 * owner (sync off, or a participant), or the first upload has not finished (nobody can
 * join a household that is not ready, 12.4).
 */
export type NotOwner = { kind: 'not_owner' } | { kind: 'not_ready' }

/** Invite a parent (7.3): the sharing sheet closed; whether the share was public and was set back to none. */
export type InviteResult = { kind: 'done'; changed: boolean; publicReset: boolean } | NotOwner

/** What joining from an invitation did (7.4). */
export type InvitationJoinResult =
  | JoinResult
  | MarkerFailed
  | AppBusy
  /** The invitation is for this Apple Account's own household: turn sharing on instead. */
  | { kind: 'own_household' }
  /** Not a household of this app (another zone). */
  | { kind: 'not_household' }
  /** This device already syncs that household: the invitation was accepted again (it lets iOS verify the device) and it syncs now. */
  | { kind: 'already_joined' }
  /**
   * This device syncs another household (as its owner, uploading, or invited to it): nothing was
   * accepted. Turning sharing off here first keeps its people and its upload from being left behind.
   */
  | { kind: 'sync_on' }
  /**
   * Asked to re-accept only (`onlyRejoin`, the sheet's automatic path): this device no longer
   * syncs that household (a run turned it off meanwhile: the person was removed), or it could
   * not check with iCloud: the run did not happen (CloudKit asked the app to wait) or failed
   * (#338). Nothing was accepted or joined; the person gets the question, and the PIN, before
   * anything else happens, or is told to try again later.
   */
  | { kind: 'ask_again' }

/** What answering an invitation would do here, read before the question (and before any PIN). */
export type InvitationPreview =
  /** Ask: the question, with what it replaces here. */
  | { kind: 'ask'; impact: JoinImpact }
  /** No question: this is the result, said as it is (already_joined still needs joinInvitation, without a PIN). */
  | { kind: 'own_household' }
  | { kind: 'not_household' }
  | { kind: 'already_joined' }
  | { kind: 'sync_on' }

/** What "Use the household in my iCloud" found (7.5, #479): the household with what using it does here, or why not. */
export type ICloudHousehold =
  /** Ask, then useHouseholdInICloud with this zone and household id. */
  | (Extract<HouseholdLookup, { kind: 'found' }> & { impact: JoinImpact })
  | Exclude<HouseholdLookup, { kind: 'found' }>
  /** This device syncs that household already. */
  | { kind: 'already_joined' }
  /** This device syncs another household. */
  | { kind: 'sync_on' }

/** The iCloud share link in pasted text (the whole invitation message, or the link alone), or null. */
export function parseInvitationLink(text: string): string | null {
  const m = /https:\/\/(?:www\.)?icloud\.com\/share\/\S+/i.exec(text)
  return m ? m[0].replace(/[)\]}>.,;:!?'"]+$/, '') : null
}

/** Codes that mean the share or the zone is already gone for this device: leaving is done. */
const ALREADY_LEFT: ReadonlySet<string> = new Set(['zoneNotFound', 'userDeletedZone', 'unknownItem'])

export type CopyCheck =
  /** The marker names this database's device_id. */
  | 'same'
  /** No sync state, and the marker was missing or named another id: a new device_id, then the marker for it. */
  | 'fresh'
  /** A copy: new device_id, sync off with the device_copied notice. */
  | 'copied'
  /** The Keychain could not be read, or the database has no device_id: nothing was changed. */
  | 'unknown'

/**
 * The copied-device check (#279 F12). Never throws for a Keychain problem: then it
 * answers 'unknown' and nothing syncs until it can answer (the next run or action
 * checks again).
 *
 * A marker that is missing or names another id means this database may be a copy,
 * whether or not it has sync state: a copy made while sync was off (a restore or a
 * Quick Start to a new device while the old one is kept) has the same device_id and
 * no sync state, and both devices would otherwise claim that id. So the database gets
 * a new device_id either way, and the marker is written for it. Without sync state
 * nothing else changes (a stamp lives only in sync_records, which is sync state);
 * with it, sync is turned off with the device_copied notice in the same transaction.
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
  const next = generateId()
  const copied = await d.tx(async (t) => {
    const withState = await hasSyncState(t)
    await t.run('UPDATE kv SET value = ? WHERE key = ?', [next, KV_KEYS.deviceId])
    if (withState) await turnOffSync(t, { notice: 'device_copied' })
    return withState
  })
  try {
    await marker.write(next)
  } catch (err) {
    // No sync state is left: the next check gives the database another new id and tries again.
    onError?.(err)
    return copied ? 'copied' : 'unknown'
  }
  return copied ? 'copied' : 'fresh'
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
  turnOn(): Promise<TurnOnResult | MarkerFailed | AppBusy>
  /**
   * Use the household in iCloud (11.2, 7.5): join through the engine (12.4). `householdId` is
   * the household the question was about (the turn-on choice's): when Meta names another one
   * by then (another device ran Replace meanwhile), nothing is joined and the answer is
   * 'changed' (#331 item 3). Null or absent: not known, and the question assumed another
   * household already. `stopped`: the person was told that its upload stopped before it finished (7.2
   * step 4, #432); it is joined all the same, unless another device goes on with that upload by now ('not_ready').
   * `expectNoHousehold`: the question said that this device has no household; if it has one by now, nothing is joined ('household_here', #479).
   * `waiting`: the commands from Siri that the question mentioned (JoinImpact). They are deleted once the household is replaced.
   */
  useHouseholdInICloud(zone: ZoneRef, householdId?: string | null, opts?: { stopped?: boolean; expectNoHousehold?: boolean; waiting?: readonly string[] }): Promise<JoinResult | MarkerFailed | AppBusy>
  /**
   * Replace iCloud with this device's data (11.2); the caller asked for confirmation
   * and the PIN. Meta is read again first: an upload that another device resumed
   * meanwhile (fresh heartbeat) answers busy and nothing is claimed.
   */
  replace(zone: ZoneRef): Promise<TurnOnResult | MarkerFailed | AppBusy>
  /** Merge this device's data with a household whose upload stopped (7.2 step 4, #432), with the same checks as Replace. */
  merge(zone: ZoneRef): Promise<TurnOnResult | MarkerFailed | AppBusy>
  /**
   * Delete the household from iCloud after another device's upload stopped (7.2 step
   * 4); the caller asked for confirmation and the PIN. Meta is read again first, and
   * the zone is deleted only if that upload is still stopped: 'changed' otherwise (it
   * resumed or finished meanwhile), or 'gone' when Meta is no longer there (another
   * device deleted the household or is starting over), and nothing is deleted.
   */
  deleteFromICloud(zone: ZoneRef): Promise<'deleted' | 'changed' | 'gone' | 'app_busy'>
  /** Turn off sync on this device (11.1): local data stays. */
  turnOff(): Promise<void>
  /** Sync now: a run at once, or the one under way. Null when nothing ran (sync off, or a lock held). */
  syncNow(): Promise<CycleResult | null>
  /**
   * One run while the app is not on the screen, after a write by voice. Null when it is left to the next normal run:
   * the app is on the screen (the write has asked for a run already), a first upload or a Replace is under way (it is
   * long, and nobody can read the household before it ends), sync is off, or a lock is held.
   */
  syncOffScreen(): Promise<CycleResult | null>
  /** Forget the notice of a turn-off the person did not ask for. */
  dismissNotice(): Promise<void>
  /** The development-only CloudKit check; null when this build has none. */
  cloudKitCheck(): Promise<CloudKitCheckReport | null>
  /**
   * What Use the household in iCloud would do here, read now: the unsent changes it
   * loses, and whether the household in iCloud (`householdId`; null when not known, as
   * after a household_mismatch pause, which is always another household) is this
   * device's own, so its albums and photos stay, or another, which removes them.
   */
  joinPreview(householdId: string | null): Promise<JoinImpact>
  /**
   * "Use the household in my iCloud" (7.5, #479), on the welcome screen and from an invitation to
   * the own household: whether this Apple Account's iCloud has a household this device can use, and
   * what using it would do here. It only reads, in iCloud and on this device; useHouseholdInICloud
   * joins after the person confirmed. Rejects with SyncTransportError when iCloud cannot be reached.
   */
  lookInICloud(): Promise<ICloudHousehold>

  // Sharing across Apple IDs (phase 4, #280). Every owner action answers not_owner on a
  // device that does not sync the household as its owner.

  /** The people in the household's share (7.6), on the owner's device; null on any other. */
  people(): Promise<Participant[] | null>
  /** Invite a parent (7.3): the share (never public), Apple's sharing sheet, then the public-permission check. */
  invite(anchor: ShareAnchor | null): Promise<InviteResult>
  /** The share link as a QR code PNG (7.3 step 3), made on the device. */
  inviteCode(size: number): Promise<{ kind: 'done'; uri: string } | NotOwner>
  /** Remove a person (11.1): that device turns sync off with a notice and keeps its data. */
  removePerson(participantId: string): Promise<{ kind: 'removed' } | NotOwner>
  /** Stop sharing with everyone (11.1): the share goes, the zone stays, this device keeps syncing. */
  stopSharing(): Promise<{ kind: 'stopped' } | NotOwner>
  /** Leave the household (11.1), on a participant's device: sync turns off, local data stays. */
  leave(): Promise<'left' | 'not_participant' | 'app_busy'>
  /** The invitation waiting for the person's answer (tapped or pasted), or null. */
  invitation(): Invitation | null
  /** Called when the waiting invitation changes; returns the unsubscribe function. */
  onInvitation(fn: (invitation: Invitation | null) => void): () => void
  /** Take an invitation from the module's slot now (a link tapped before the app ran); the one already waiting when the slot is empty. */
  checkInvitations(): Promise<Invitation | null>
  /** The paste-link fallback (section 5): the invitation the pasted link names. Throws SharingError (invalidLink, unknownItem, ...). */
  resolveInvitationLink(text: string): Promise<Invitation>
  /**
   * What answering the invitation would do here, before the question and the PIN: its own
   * household, one this device already syncs, sync on with another household, or the question
   * with what it replaces.
   */
  previewInvitation(invitation: Invitation): Promise<InvitationPreview>
  /** Forget the waiting invitation (Cancel); tapping the link again brings it back. */
  dismissInvitation(): void
  /**
   * The person confirmed (7.4 step 2): accept the share, then join through the engine (12.4).
   * With `onlyRejoin` (the sheet's automatic path for a household this device already syncs, which
   * asked no question) it only ever accepts again: anything else answers ask_again (#335 B2), and
   * so does a run that did not happen (CloudKit's wait, sync.status.retryAt; a lock taken meanwhile)
   * or failed, which leaves what this device knows unchecked (#338).
   * `expectNoHousehold`: the question said that this device has no household. If it has one by now,
   * the answer is household_here and nothing changes here (#479). `waiting`: as for useHouseholdInICloud.
   */
  joinInvitation(invitation: Invitation, opts?: { onlyRejoin?: boolean; expectNoHousehold?: boolean; waiting?: readonly string[] }): Promise<InvitationJoinResult>
  /** Forget the warning that the share was public and was set back to none. */
  dismissShareWarning(): Promise<void>
}

export function createSyncRuntime(deps: SyncRuntimeDeps): SyncRuntime {
  const db = deps.db
  const now = deps.now ?? (() => new Date())
  const listeners = new Set<() => void>()
  const engines = new Map<string, SyncEngine>()
  // The app is on the screen. 'inactive' (Control Center, Siri over the app) changes nothing here (appState).
  let onScreen = false
  let started: Promise<void> | null = null
  let stopped = false
  let running = false
  // The copied-device check has answered (same, fresh or copied). Until it has (the
  // Keychain could not be read at start), every run checks again first and calls nothing.
  let copyChecked = false
  // The copied-device check under way: a run and an action that ask together share it.
  let copyCheckRunning: Promise<CopyCheck> | null = null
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

  /**
   * One engine per database scope, made after the copied-device check (the engine keeps the device_id). `rowsOnly`: one
   * without this device's files, which leaves the photos and pictures out of a run off the screen.
   */
  const engine = (scope: Scope, rowsOnly = false): SyncEngine => {
    const key = rowsOnly ? `${scope} rows` : scope
    let e = engines.get(key)
    if (!e) {
      e = new SyncEngine({
        ...(deps.files && !rowsOnly ? { files: deps.files } : {}),
        ...deps.engine,
        db,
        transport: deps.transport(scope),
        now,
        build: deps.build,
        osVersion: deps.osVersion,
        emit: engineEmit,
        emitAll: engineEmitAll,
      })
      engines.set(key, e)
    }
    return e
  }

  /**
   * The copied-device check, one at a time (#331 item 4): a scheduled run and "Use the
   * household in iCloud" can both ask while the Keychain was unreadable at start, and two
   * checks would move device_id twice; the second could then turn off a join that the
   * first let through. Any answer but 'same' may have given the database a new device_id,
   * so the engines, which keep it, are made again.
   */
  const runCopyCheck = (): Promise<CopyCheck> => {
    if (copyCheckRunning) return copyCheckRunning
    const running = (async () => {
      try {
        const c = await checkDeviceCopy(db, deps.marker, deps.onError)
        if (c !== 'unknown') copyChecked = true
        if (c !== 'same') engines.clear()
        return c
      } finally {
        copyCheckRunning = null
      }
    })()
    copyCheckRunning = running
    return running
  }

  /**
   * Answer the copied-device check if start could not (the Keychain was unreadable):
   * false while it still cannot. A copy found now is turned off.
   */
  const settleCopyCheck = async (): Promise<{ ok: boolean; copied: boolean }> => {
    if (copyChecked) return { ok: true, copied: false }
    const c = await runCopyCheck()
    if (c === 'unknown') return { ok: false, copied: false }
    return { ok: true, copied: c === 'copied' }
  }

  /** The engine for the zone this device syncs: the owner's private database, or the shared one of a participant. */
  const current = async (): Promise<SyncEngine> => engine((await readZone(db))?.scope ?? 'private')

  /**
   * The owner's device, before each run (7.3 step 1): when the share is public (another
   * build or device made it so), set it back to none and keep a warning for the screen.
   * A failed check changes nothing; the run that follows reports a connection problem
   * itself.
   */
  const checkSharePermission = async (zone: StoredZone): Promise<void> => {
    if (!deps.sharing || (await readUploadMarker(db))) return
    let answer: 'none' | 'reset' | 'no_share'
    try {
      answer = await deps.sharing.resetPublicPermission(zone)
    } catch {
      return
    }
    if (answer !== 'reset') return
    await db.tx(async (t) => {
      if (await isSyncEnabled(t)) await writeStatus(t, { shareReset: now().toISOString() })
    })
  }

  const scheduler: SyncScheduler = createSyncScheduler({
    db,
    run: async () => {
      running = true
      notify()
      try {
        // The session this run belongs to: a turn-off or a join while the check waits for the Keychain gets no status of it.
        const epoch = await currentEpoch(db)
        const check = await settleCopyCheck()
        if (!check.ok) {
          // Shown on the screen: nothing syncs until the Keychain can be read (the device unlocked).
          await db
            .tx(async (t) => {
              if (epoch !== null && (await currentEpoch(t)) === epoch) await writeStatus(t, { lastError: 'keychainUnavailable' })
            })
            .catch((err: unknown) => deps.onError?.(err))
          return { kind: 'error', code: 'keychainUnavailable' }
        }
        if (check.copied) return { kind: 'turned_off', notice: 'device_copied' }
        const zone = await readZone(db)
        if (zone?.scope === 'private') await checkSharePermission(zone)
        return await engine(zone?.scope ?? 'private', !onScreen).run()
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
    now: () => now().getTime(),
    onError: deps.onError,
  })

  /** Where the upload in the zone stands, read now (7.2 step 4). */
  const uploadState = async (zone: ZoneRef): Promise<'none' | 'ready' | 'mine' | 'busy' | 'stalled'> => {
    const rec = await deps.transport('private').fetchMeta(zone)
    if (!rec) return 'none'
    const meta = readMeta(rec)
    if (meta.ready === 1) return 'ready'
    if (meta.uploader === (await kvRead(db, KV_KEYS.deviceId))) return 'mine'
    return (await uploadStopped(db, rec.changeTag, now().getTime())) ? 'stalled' : 'busy'
  }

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

  // --- sharing across Apple IDs (phase 4) ----------------------------------------------

  let pendingInvitation: Invitation | null = null
  const invitationListeners = new Set<(invitation: Invitation | null) => void>()
  /** Invitations already accepted in this session whose join did not finish, by id: a retry joins without accepting again. */
  const accepted = new Map<string, ZoneRef>()

  const setInvitation = (next: Invitation | null) => {
    pendingInvitation = next
    for (const fn of [...invitationListeners]) {
      try {
        fn(next)
      } catch (err) {
        deps.onError?.(err)
      }
    }
  }

  /**
   * Take an invitation out of the module's slot; a failure is reported and nothing
   * changes. One take at a time, in turn: the start, a return to the foreground and the
   * module's event can ask together, and a tap that lands while a take runs is found by
   * the next one.
   */
  let takeQueue: Promise<unknown> = Promise.resolve()
  const takeInvitation = (): Promise<Invitation | null> => {
    const sharing = deps.sharing
    if (!sharing || stopped) return Promise.resolve(null)
    const next = takeQueue.then(async (): Promise<Invitation | null> => {
      try {
        const inv = await sharing.takePendingInvitation()
        if (inv) setInvitation(inv)
        return inv
      } catch (err) {
        deps.onError?.(err)
        return null
      }
    })
    takeQueue = next
    return next
  }

  /** The zone this device owns and syncs, or why an owner action cannot run here. */
  const ownedZone = async (): Promise<StoredZone | NotOwner> => {
    const zone = await readZone(db)
    if (!deps.sharing || !zone || zone.scope !== 'private' || !(await isSyncEnabled(db))) return { kind: 'not_owner' }
    if (await readUploadMarker(db)) return { kind: 'not_ready' }
    return zone
  }

  const isNotOwner = (z: StoredZone | NotOwner): z is NotOwner => 'kind' in z

  /**
   * What an invitation is for this device, read before any question: its own household, not a
   * household at all, the household it already syncs as a participant, another household while
   * sync is on here, or one to ask about.
   */
  const classifyInvitation = async (inv: Invitation): Promise<'ask' | 'own_household' | 'not_household' | 'already_joined' | 'sync_on'> => {
    if (inv.isOwner) return 'own_household'
    if (inv.zone.zoneName !== ZONE_NAME) return 'not_household'
    if (!(await isSyncEnabled(db))) return 'ask'
    const syncing = await readZone(db)
    if (syncing && syncing.scope === 'shared' && syncing.zoneName === inv.zone.zoneName && syncing.ownerName === inv.zone.ownerName) return 'already_joined'
    return 'sync_on'
  }

  /** What Use the household in iCloud, or joining from an invitation, would do here (SyncRuntime.joinPreview). */
  const joinPreview = async (householdId: string | null): Promise<JoinImpact> => {
    const local = (await db.get<{ id: string }>('SELECT id FROM households'))?.id ?? null
    const count = async (table: 'albums' | 'media') => (await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`))?.n ?? 0
    // Albums and photos with a change not sent (added or edited while sharing was off): the join removes them (phase 5).
    const unsent = async (table: 'albums' | 'media') => {
      const logged = new Set((await db.all<{ row_id: string }>(`SELECT DISTINCT row_id FROM change_log WHERE table_name = ?`, [table])).map((r) => r.row_id))
      if (logged.size === 0) return 0
      return (await db.all<{ id: string }>(`SELECT id FROM ${table}`)).filter((r) => logged.has(r.id)).length
    }
    const waiting = deps.waitingCommands?.ids() ?? []
    return {
      ...(waiting.length > 0 ? { waiting } : {}),
      pending: await pendingChangeCount(db),
      sameHousehold: householdId !== null && local === householdId,
      albums: await count('albums'),
      photos: await count('media'),
      hasHousehold: local !== null,
      unsentAlbums: await unsent('albums'),
      unsentPhotos: await unsent('media'),
    }
  }

  const replace = async (zone: ZoneRef, opts?: { merge: boolean }): Promise<TurnOnResult | MarkerFailed | AppBusy> => {
    await ready()
    if (deps.isBlocked()) return { kind: 'app_busy' }
    if (!(await ensureMarker())) return { kind: 'marker_failed' }
    try {
      if ((await uploadState(zone)) === 'busy') return { kind: 'busy' }
      const r = await engine('private').replace(zone, opts)
      if (r.kind === 'uploading') kick()
      return r
    } finally {
      notify()
    }
  }

  /** A join. When it has replaced the data here, the commands from Siri that its question mentioned go too, and no others. */
  const joinWith = async (e: SyncEngine, zone: ZoneRef, opts: JoinOptions, waiting: readonly string[] = []): Promise<JoinResult> => {
    let cleared = true
    const r = await e.join(zone, { ...opts, onReplaced: () => void (cleared = deps.waitingCommands?.clear(waiting) ?? true) })
    return r.kind === 'joined' && !cleared ? { ...r, commandsLeft: true } : r
  }

  /** The share's title: the household's name. */
  const householdName = async (): Promise<string> => (await db.get<{ name: string }>('SELECT name FROM households'))?.name ?? ''

  return {
    start() {
      if (started) return started
      started = (async () => {
        try {
          await runCopyCheck()
          await compactTombstones(db, now())
        } catch (err) {
          deps.onError?.(err)
        }
        if (stopped) return
        unsubscribe = [
          deps.appState.subscribe((active) => {
            onScreen = active
            if (!active) {
              scheduler.background()
              return
            }
            scheduler.foreground()
            // A link tapped while the app was in the background (section 5: the slot, checked on every return).
            void takeInvitation()
          }),
          deps.bus.subscribe((table) => {
            if (own.has(table)) return
            if (table === ALL_TABLES || isSyncTable(table)) scheduler.localWrite()
          }),
        ]
        if (deps.sharing) unsubscribe.push(deps.sharing.onInvitation(() => void takeInvitation()))
        // The screensaver going away cuts a slow timer short (#330 N3).
        if (deps.subscribeDimmed) unsubscribe.push(deps.subscribeDimmed(() => scheduler.setDimmed(deps.isDimmed())))
        scheduler.setDimmed(deps.isDimmed())
        // Without a screen (iOS started the app for Siri) no timer starts and no invitation is taken, because its
        // question needs a person. Both follow when the app comes to the screen, in the subscription above.
        onScreen = deps.appState.isActive()
        if (onScreen) {
          scheduler.start()
          // A link that launched the app: iOS held it before JavaScript ran.
          void takeInvitation()
        }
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
      const [enabled, status, upload, zone] = await Promise.all([kvRead(db, KV_KEYS.syncEnabled), readStatus(db), readUploadMarker(db), readZone(db)])
      const pending = upload ? 0 : await pendingChangeCount(db)
      const heldBack = enabled === '1' && status.heldBack > 0 ? await heldBackItems(db, status.heldBackRecords ?? []) : []
      return { enabled: enabled === '1', running, status, upload, zone, pending, heldBack }
    },

    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },

    async turnOn() {
      await ready()
      if (deps.isBlocked()) return { kind: 'app_busy' }
      if (!(await ensureMarker())) return { kind: 'marker_failed' }
      try {
        const r = await engine('private').turnOn()
        if (r.kind === 'uploading') kick()
        return r
      } finally {
        notify()
      }
    },

    async useHouseholdInICloud(zone, householdId, opts = {}) {
      await ready()
      if (deps.isBlocked()) return { kind: 'app_busy' }
      if (!(await ensureMarker())) return { kind: 'marker_failed' }
      try {
        if (opts.stopped && (await uploadState(zone)) === 'busy') return { kind: 'not_ready' }
        const r = await joinWith(await current(), zone, { householdId: householdId ?? null, stopped: opts.stopped, expectNoHousehold: opts.expectNoHousehold }, opts.waiting)
        if (r.kind === 'joined') kick()
        return r
      } finally {
        notify()
      }
    },

    replace: (zone) => replace(zone),

    merge: (zone) => replace(zone, { merge: true }),

    async deleteFromICloud(zone) {
      await ready()
      if (deps.isBlocked()) return 'app_busy'
      try {
        const state = await uploadState(zone)
        if (state === 'none') return 'gone'
        if (state !== 'stalled') return 'changed'
        await engine('private').deleteHouseholdFromCloud(zone)
        return 'deleted'
      } finally {
        notify()
      }
    },

    async turnOff() {
      await turnOffSync(db)
      notify()
    },

    async syncNow() {
      // Not before the start's copied-device check has run: a second check alongside it would move device_id twice.
      await ready()
      return scheduler.runNow()
    },

    async syncOffScreen() {
      await ready()
      if (await readUploadMarker(db)) return null
      // Asked last: the app may have come to the screen meanwhile, and then its own run has begun.
      return onScreen ? null : scheduler.runNow()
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

    joinPreview(householdId) {
      return joinPreview(householdId)
    },

    async lookInICloud() {
      await ready()
      if (await isSyncEnabled(db)) {
        // Paused because iCloud has another household than this device (8.9): not that one yet.
        const own = (await readZone(db))?.scope === 'private' && (await readStatus(db)).paused !== 'household_mismatch'
        return { kind: own ? 'already_joined' : 'sync_on' }
      }
      const found = await lookForHousehold(deps.transport('private'), {
        setTimer: deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms)),
        clearTimer: deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)),
      })
      return found.kind === 'found' ? { ...found, impact: await joinPreview(found.householdId) } : found
    },

    async people() {
      await ready()
      const zone = await ownedZone()
      if (isNotOwner(zone)) return null
      return deps.sharing!.participants(zone)
    },

    async invite(anchor) {
      await ready()
      const zone = await ownedZone()
      if (isNotOwner(zone)) return zone
      const sharing = deps.sharing!
      try {
        await sharing.ensureShare(zone, await householdName())
        const { changed } = await sharing.presentShareSheet(zone, anchor)
        // When the sheet closes (7.3 step 1): anything but none is set back, with a warning.
        const after = await sharing.resetPublicPermission(zone)
        return { kind: 'done', changed, publicReset: after === 'reset' }
      } finally {
        notify()
      }
    },

    async inviteCode(size) {
      await ready()
      const zone = await ownedZone()
      if (isNotOwner(zone)) return zone
      const { url } = await deps.sharing!.ensureShare(zone, await householdName())
      return { kind: 'done', uri: await deps.sharing!.qrCode(url, size) }
    },

    async removePerson(participantId) {
      await ready()
      const zone = await ownedZone()
      if (isNotOwner(zone)) return zone
      try {
        await deps.sharing!.removeParticipant(zone, participantId)
        return { kind: 'removed' }
      } finally {
        notify()
      }
    },

    async stopSharing() {
      await ready()
      const zone = await ownedZone()
      if (isNotOwner(zone)) return zone
      try {
        await deps.sharing!.stopSharing(zone)
        return { kind: 'stopped' }
      } finally {
        notify()
      }
    },

    async leave() {
      await ready()
      const zone = await readZone(db)
      // The session this leave belongs to: a join that commits while the leave call runs is never turned off.
      const epoch = await currentEpoch(db)
      if (!deps.sharing || !zone || zone.scope !== 'shared' || epoch === null) return 'not_participant'
      if (deps.isBlocked()) return 'app_busy'
      try {
        await deps.sharing.leaveShare(zone)
      } catch (err) {
        if (!(err instanceof SharingError && ALREADY_LEFT.has(err.code))) throw err
      }
      // Local data stays as this device's own household (11.1); the epoch stops a run in flight (8.10).
      await turnOffSync(db, { epoch })
      notify()
      return 'left'
    },

    invitation() {
      return pendingInvitation
    },


    onInvitation(fn) {
      invitationListeners.add(fn)
      return () => {
        invitationListeners.delete(fn)
      }
    },

    async checkInvitations() {
      // What the slot held, or the invitation already waiting (a take that ran a moment ago found it).
      return (await takeInvitation()) ?? pendingInvitation
    },

    async resolveInvitationLink(text) {
      if (!deps.sharing) throw new SharingError('notConfigured')
      const url = parseInvitationLink(text)
      if (!url) throw new SharingError('invalidLink')
      const inv = await deps.sharing.fetchInvitation(url)
      setInvitation(inv)
      return inv
    },

    dismissInvitation() {
      setInvitation(null)
    },

    async previewInvitation(inv) {
      await ready()
      const kind = await classifyInvitation(inv)
      if (kind !== 'ask') return { kind }
      return { kind: 'ask', impact: await joinPreview(null) }
    },

    async joinInvitation(inv, opts = {}) {
      await ready()
      if (!deps.sharing) return { kind: 'not_household' }
      let kind = await classifyInvitation(inv)
      if (kind === 'own_household' || kind === 'not_household') return { kind }
      if (deps.isBlocked()) return { kind: 'app_busy' }
      if (kind === 'already_joined') {
        // The local state may be stale: the run that coming to the front started (with the tap
        // that brought this invitation) may be about to find this device removed and turn sync
        // off. Wait for any run in flight, then look again (#335 B2).
        const run = await scheduler.runNow()
        // A removal is seen only by a run that reached iCloud. One that did not happen (CloudKit asked
        // the app to wait, a lock was taken meanwhile) or failed (no answer, iCloud busy, the
        // Keychain) leaves what this device knows unchecked: the automatic path never trusts it, and
        // the sheet asks again instead (#338). So does a pause because the iCloud account is signed
        // out or changed (account_changed), or because this device may no longer change the
        // household (permission): each comes from a call that failed, often the database fetch
        // itself, so the change feed that reports a removal was not read (#342). A permission pause
        // after a fetch that worked is not one a re-accept clears either. Other pauses still
        // re-accept: iCloud must verify the device is what the automatic path is for, and a
        // household_mismatch or newer_shape pause comes after a fetch that succeeded.
        const unread = run !== null && run.kind === 'paused' && (run.reason === 'account_changed' || run.reason === 'permission')
        if (opts.onlyRejoin && (run === null || run.kind === 'error' || unread)) return { kind: 'ask_again' }
        kind = await classifyInvitation(inv)
      }
      // The automatic path asked no question: it never joins, only re-accepts.
      if (opts.onlyRejoin && kind !== 'already_joined') return { kind: 'ask_again' }
      // Joining replaces this device's sync session: never while it shares another household (N1, #335).
      if (kind === 'sync_on' || kind === 'own_household' || kind === 'not_household') return { kind }
      try {
        if (kind === 'already_joined') {
          // Already in this household: accepting the invitation again lets iOS verify this
          // device (8.9, participantMayNeedVerification); then it syncs.
          const epoch = await currentEpoch(db)
          let zone = accepted.get(inv.id)
          if (!zone) {
            zone = await deps.sharing.acceptInvitation(inv.id)
            accepted.set(inv.id, zone)
          }
          // A run that turned sync off while the accept was under way: the device was removed,
          // so this is a join after all. It waits for the question; the accept is kept for it.
          if (epoch === null || (await currentEpoch(db)) !== epoch || (await classifyInvitation(inv)) !== 'already_joined') {
            return { kind: 'ask_again' }
          }
          accepted.delete(inv.id)
          setInvitation(null)
          kick()
          return { kind: 'already_joined' }
        }
        // Checked again inside the join; here too, so that the invitation is not accepted for nothing.
        if (opts.expectNoHousehold && (await joinPreview(null)).hasHousehold) return { kind: 'household_here' }
        if (!(await ensureMarker())) return { kind: 'marker_failed' }
        let zone = accepted.get(inv.id)
        if (!zone) {
          zone = await deps.sharing.acceptInvitation(inv.id)
          accepted.set(inv.id, zone)
        }
        const r = await joinWith(engine('shared'), zone, { expectNoHousehold: opts.expectNoHousehold }, opts.waiting)
        if (r.kind === 'joined') {
          accepted.delete(inv.id)
          if (pendingInvitation?.id === inv.id) setInvitation(null)
          kick()
        }
        return r
      } finally {
        notify()
      }
    },

    async dismissShareWarning() {
      await db.tx(async (t) => {
        if ((await isSyncEnabled(t)) && (await readStatus(t)).shareReset) await writeStatus(t, { shareReset: null })
      })
      notify()
    },
  }
}
