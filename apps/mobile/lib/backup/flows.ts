/**
 * The user-facing backup, restore and erase interactions, with every platform
 * piece (PIN prompt, file picker, files, share sheet, alerts) injected so the
 * ordering and the gates are unit-tested. components/backup/restoreFlow.ts
 * supplies the real dependencies.
 *
 * A backup changes nothing, but its file holds the whole household, calendar
 * addresses included: when a parental PIN is set it is asked for first, and the
 * unlock window must still be open right before the file is written
 * (backupFlow). With no PIN set a backup is open to every profile. Who forgot
 * the PIN can set a new one with "Forgot PIN?", on a device with a passcode.
 *
 * Gates for restore and erase, per issue #96 (lib/pin-guard.ts):
 *   - a parental PIN is set: the PIN decides, whichever profile is selected
 *     (requestPin is requireAdminAccess, so the unlock window applies). It is
 *     asked before anything else is presented, so the PIN modal is gone
 *     before the picker or an alert appears.
 *   - no PIN set: the current profile must be an admin (isAdminMember),
 *     checked first AND again right before the write, so a deep link to
 *     /settings/data or a profile switch mid-flow cannot act for a child.
 *   Both are skipped during onboarding (no household, or onboarding not
 *   complete: there is nobody to protect yet), via Gate.
 */
import { COMMANDS_LEFT, waitingNote } from '../commands/held'
import type { MemberRecord } from '../db/rows'
import type { Driver } from '../db/driver'
import { formatDateTime } from '../dates'
import { loadTimeFormat } from '../time-format-store'
import {
  BackupError,
  MAX_BACKUP_CHARS,
  RESTORE_WHILE_SYNC_MESSAGE,
  assertRestorable,
  backupFileName,
  eraseAll,
  exportBackup,
  importBackup,
  utf8Length,
  validateBackup,
  type BackupCounts,
  type BackupRow,
  type ExportResult,
  type EraseOptions,
  type EraseResult,
  type ImportResult,
  type ValidatedBackup,
} from '../db/backup'
import { KV_KEYS, kvGet, kvSet } from '../db/kv'
import { recipeImageFileNameOf } from '../recipe-image'
import { rewardImageFileNameOf } from '../reward-image'
import {
  ARCHIVE_JSON_TEMP,
  MAX_ARCHIVE_BYTES,
  archiveBytes,
  archiveFileName,
  extractArchive,
  formatBytes,
  hasRoomFor,
  isArchiveFile,
  joinUri,
  notEnoughSpaceMessage,
  photoBytes,
  photoFilesOf,
  placeStagedFiles,
  readArchiveBackupText,
  scanArchive,
  wantedFilesOf,
  writeBackupArchive,
  type BackupIo,
  type BackupPaths,
  type FileRows,
} from './archive'
import { BACKUP_BUSY_TITLE, backupBusyMessage, currentBackupJob, endBackupJob, tryStartBackupJob, type BackupJob } from './busy'
import { ADMIN_ACCESS_EXPIRED_MESSAGE, ADMIN_ACCESS_EXPIRED_TITLE, isAdminMember } from '../pin-guard'

export type ConfirmStyle = 'destructive' | 'default'

export interface FlowUi {
  /**
   * Two-button confirmation; resolves true for the confirm button. `style`
   * is how that button looks: 'destructive' (red, the default, for actions
   * that replace or delete data) or 'default'.
   */
  confirm(title: string, message: string, confirmText: string, style?: ConfirmStyle): Promise<boolean>
  /** Resolves once dismissed. */
  alert(title: string, message: string): Promise<void>
}

export interface GateDeps {
  /** The current profile at the moment of the call (read fresh each time). */
  currentMember(): Pick<MemberRecord, 'role'> | null | undefined
  /** Whether a parental PIN is set (hasPinOrUnknown: unreadable counts as set). */
  isPinSet(): Promise<boolean>
  /** Ask for the PIN (requireAdminAccess: honours the unlock window). */
  requestPin(title: string): Promise<boolean>
  /**
   * The unlock window is still open (hasAdminAccessNow: never prompts). The
   * re-check right before a write, so a PIN entered earlier cannot be used
   * by someone else after the window closed (idle, or 2+ minutes away).
   */
  hasAdminAccessNow(): Promise<boolean>
}

/**
 * The commands from Siri that have not been done yet (components/commands/commandRuntime.ts). They were said about the
 * household that a restore or an erase takes away, so they are deleted with it, and the question says so.
 */
export interface WaitingCommands {
  /** Read once, for the question. */
  ids(): readonly string[]
  /** Deletes these and no later one. `withAside`: also what is only shown any more. False when something is left. */
  clear(ids: readonly string[], opts?: { withAside?: boolean }): boolean
}

/** The sentence for the question, as a paragraph of its own. Empty when nothing waits. */
const waitingParagraph = (ids: readonly string[]): string => {
  const note = waitingNote(ids.length)
  return note && `\n\n${note}`
}

export interface Gate {
  /** False during onboarding (see the header comment). */
  requireAdmin: boolean
  /** Ask for the parental PIN. */
  pin: boolean
}

export const NOT_ADMIN_TITLE = 'Admins only'
export const NOT_ADMIN_MESSAGE =
  'Only an admin profile can restore a backup or erase data. Switch to an admin profile, or set a Security PIN.'

/**
 * Run a flow holding the app-wide backup lock (lib/backup/busy). While
 * another backup, restore or erase runs, says so and resolves `none`.
 */
async function withJob<T>(deps: Pick<FlowUi, 'alert'>, job: BackupJob, none: T, run: () => Promise<T>): Promise<T> {
  if (!tryStartBackupJob(job)) {
    await deps.alert(BACKUP_BUSY_TITLE, backupBusyMessage(currentBackupJob() ?? job))
    return none
  }
  try {
    return await run()
  } finally {
    endBackupJob(job)
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof BackupError) return err.message
  return err instanceof Error ? err.message : String(err)
}

const COUNT_LABELS: [keyof BackupCounts, string][] = [
  ['members', 'members'],
  ['events', 'events'],
  ['tasks', 'chores'],
  ['task_completions', 'chore completions'],
  ['lists', 'lists'],
  ['list_items', 'list items'],
  ['recipes', 'recipes'],
  ['meals', 'meals'],
  ['rewards', 'rewards'],
  ['reward_redemptions', 'redemptions'],
  ['albums', 'photo albums'],
  ['media', 'photos and videos'],
  ['ics_subscriptions', 'calendar subscriptions'],
  ['meal_series', 'repeating meals'],
]

/** A backup holds the address of every calendar subscription, and an address may be a secret. */
export const BACKUP_ADDRESS_NOTE =
  'It includes the addresses of the calendars you subscribe to, and an address can let anyone who has it read that calendar, so keep the file private.'

/**
 * Restore confirm note about photo files. Backups carry photo references only
 * (lib/db/backup.ts); files the restored data does not name are moved to the
 * photos trash for 30 days, not deleted (lib/backup/orphan-files.ts).
 */
export const RESTORE_PHOTOS_NOTE =
  'Photos not in this backup are kept for 30 days in case you restore a newer backup.'

export function describeCounts(counts: BackupCounts, tables: ValidatedBackup['backup']['tables'] = {}): string {
  // A section of a list is a row of list_items (#250), but nobody would call it a list item.
  const sections = (tables.list_items ?? []).filter((r) => r.is_section === 1).length
  const shown = { ...counts, list_items: (counts.list_items ?? 0) - sections }
  return COUNT_LABELS.map(([key, label]) => `${shown[key] ?? 0} ${label}`).join('\n')
}

async function formatExportedAt(d: Driver, iso: string): Promise<string> {
  const when = new Date(iso)
  return iso && !Number.isNaN(when.getTime()) ? formatDateTime(when, await loadTimeFormat(d)) : 'an unknown date'
}

async function adminOk(deps: GateDeps & FlowUi, gate: Gate): Promise<boolean> {
  if (!gate.requireAdmin || isAdminMember(deps.currentMember())) return true
  await deps.alert(NOT_ADMIN_TITLE, NOT_ADMIN_MESSAGE)
  return false
}

/** Never throws: an unreadable Keychain counts as "PIN set". */
async function pinSetSafe(deps: Pick<GateDeps, 'isPinSet'>): Promise<boolean> {
  try {
    return await deps.isPinSet()
  } catch {
    return true
  }
}

/** The PIN when one is set (any profile), else the admin role. True when the action may go ahead. */
export async function passGate(deps: GateDeps & FlowUi, gate: Gate, title: string): Promise<boolean> {
  if (!gate.requireAdmin && !gate.pin) return true
  if (await pinSetSafe(deps)) return !gate.pin || (await deps.requestPin(title))
  return adminOk(deps, gate)
}

/** Whether the unlock window is still open; when it is not, the user is told to start again. */
async function windowOpen(deps: Pick<GateDeps, 'hasAdminAccessNow'> & Pick<FlowUi, 'alert'>): Promise<boolean> {
  let open = false
  try {
    open = await deps.hasAdminAccessNow()
  } catch {
    open = false
  }
  if (!open) await deps.alert(ADMIN_ACCESS_EXPIRED_TITLE, ADMIN_ACCESS_EXPIRED_MESSAGE)
  return open
}

/**
 * The re-check right before the write. With a PIN set: the unlock window must
 * still be open (a parent who entered the PIN and left the picker or a
 * confirmation open does not hand the action to whoever finds it later);
 * otherwise nothing is written and the user is told to start again. With no
 * PIN: the role is read again (a profile switch while confirming is caught).
 */
async function stillAllowed(deps: GateDeps & FlowUi, gate: Gate): Promise<boolean> {
  if (gate.pin && (await pinSetSafe(deps))) return windowOpen(deps)
  return adminOk(deps, gate)
}

// ---------------------------------------------------------------- restore

export interface RestoreDeps extends GateDeps, FlowUi {
  waiting?: WaitingCommands
  getDb(): Promise<Driver>
  /** The picked file (already copied to the cache), or null when cancelled. */
  pickFile(): Promise<{ uri: string; size?: number } | null>
  readText(uri: string): Promise<string>
  /** Never throws. */
  deleteFile(uri: string): void
  /**
   * Runs once after the data was replaced (the app deletes reward pictures
   * no restored reward names and moves photos and recipe pictures no restored
   * row names to the photos trash for 30 days). A failure is reported to onError and ignored.
   */
  afterRestore?(d: Driver): Promise<unknown>
  onError?(err: unknown): void
  /**
   * Whether this build has household sync (components/sync/syncStore.ts). Only then is
   * sync.enabled read before the PIN, to refuse early with the reason; a build without
   * it (the default, false) reads nothing new, and importBackup still refuses inside
   * its transaction if sync.enabled is somehow set (docs/specs/household-sync.md 12.2).
   */
  isSyncAvailable?(): boolean
  /**
   * File access for backups with photos (a tar archive, lib/backup/archive).
   * Without it only plain JSON backups are read.
   */
  archive?: ArchiveDeps
}

export interface ArchiveDeps {
  io: BackupIo
  paths: BackupPaths
  /** Awaited between files during a long copy, so the UI can update. */
  tick?: () => Promise<void>
}

/** Restore confirm note for a backup that carries photo files. */
export function restoreArchiveNote(scan: { files: number; bytes: number; present: number }): string {
  const total = scan.files + scan.present
  return (
    `This backup also contains ${total} photo, video and picture file(s).` +
    (scan.present > 0 ? ` ${scan.present} of them are already on this device.` : '') +
    (scan.files > 0 ? ` About ${formatBytes(scan.bytes)} will be copied.` : '')
  )
}

export const RESTORE_FILES_FAILED =
  'Some photos from the backup could not be put in place; they show a placeholder.'

/**
 * Gate -> picker -> read (then delete the cached copy) -> validate -> confirm
 * with counts -> admin re-check -> importBackup -> result alert. Resolves the
 * import result when the data was replaced, else null. Every failure is
 * shown with deps.alert.
 *
 * A backup with photos (a tar archive, recognised by its header) is read the
 * same way, except: its JSON entry is validated, then the whole archive is
 * checked (headers only) before the confirmation; after the admin re-check
 * the files the restored rows name are extracted to a staging folder, the
 * database is replaced, and only then are the files moved into place. If
 * anything fails before the commit the staging folder is removed and nothing
 * on the device has changed. The picked copy and the staging folder are
 * always removed at the end.
 */
export function restoreFlow(deps: RestoreDeps, gate: Gate): Promise<ImportResult | null> {
  return withJob(deps, 'restore', null, () => restoreUnlocked(deps, gate))
}

/** The title of the refusal while household sharing is on (docs/specs/household-sync.md 12.2). */
export const RESTORE_WHILE_SYNC_TITLE = 'Household sharing is on'

/** Whether household sharing is on on this device: then a restore is refused (importBackup checks it again). */
export async function isRestoreRefusedForSync(d: Driver): Promise<boolean> {
  return (await kvGet(d, KV_KEYS.syncEnabled)) === '1'
}

/** A restore that failed: reported (unless it is a BackupError, the person's file) and shown. */
async function cannotRestore(deps: RestoreDeps, err: unknown): Promise<null> {
  if (!(err instanceof BackupError)) deps.onError?.(err)
  await deps.alert('Cannot restore', errorMessage(err))
  return null
}

async function restoreUnlocked(deps: RestoreDeps, gate: Gate): Promise<ImportResult | null> {
  // Household sharing on (only in a build that has it): refused before the PIN or the
  // file picker, with the reason (12.2). importBackup refuses again inside its transaction.
  if (deps.isSyncAvailable?.() === true) {
    try {
      if (await isRestoreRefusedForSync(await deps.getDb())) {
        await deps.alert(RESTORE_WHILE_SYNC_TITLE, RESTORE_WHILE_SYNC_MESSAGE)
        return null
      }
    } catch (err) {
      return cannotRestore(deps, err)
    }
  }
  if (!(await passGate(deps, gate, 'Restore from backup'))) return null
  try {
    const picked = await deps.pickFile()
    if (!picked) return null
    const archive = deps.archive
    let isArchive = false
    try {
      isArchive = !!archive && (picked.size === undefined || picked.size >= 512) && isArchiveFile(archive.io, picked.uri)
    } catch {
      isArchive = false // unreadable here: the plain reader reports it
    }
    if (isArchive && archive) {
      try {
        return await restoreArchive(deps, gate, archive, picked)
      } finally {
        try {
          archive.io.remove(archive.paths.staging)
        } catch {
          // a leftover staging folder is removed by the next restore, launch or erase
        }
        deps.deleteFile(picked.uri)
      }
    }
    let text: string | null
    try {
      if (picked.size !== undefined && picked.size > MAX_BACKUP_CHARS) {
        throw new BackupError('This file is too large to be an OpenSlate backup.')
      }
      text = await deps.readText(picked.uri)
    } finally {
      deps.deleteFile(picked.uri)
    }
    const d = await deps.getDb()
    const checked = await validateBackup(d, text)
    text = null // only the validated copy is kept from here on

    const waiting = deps.waiting?.ids() ?? []
    const ok = await deps.confirm(
      'Replace all data on this device?',
      `This backup from ${await formatExportedAt(d, checked.backup.exportedAt)} contains:\n\n${describeCounts(checked.counts, checked.backup.tables)}\n\n` +
        'Everything currently on this device will be replaced. The Security PIN is not part of a backup and will ' +
        `need to be set again.\n\n${RESTORE_PHOTOS_NOTE}${waitingParagraph(waiting)}`,
      'Replace'
    )
    if (!ok) return null
    if (!(await stillAllowed(deps, gate))) return null

    const result = await importBackup(d, checked)
    await finishRestore(deps, d, result, { waiting, filesFailed: false })
    return result
  } catch (err) {
    return cannotRestore(deps, err)
  }
}

/** The archive branch of restoreFlow (errors are shown by the caller). */
async function restoreArchive(
  deps: RestoreDeps,
  gate: Gate,
  archive: ArchiveDeps,
  picked: { uri: string; size?: number }
): Promise<ImportResult | null> {
  const { io, paths } = archive
  if (picked.size !== undefined && picked.size > MAX_ARCHIVE_BYTES) {
    throw new BackupError('This file is too large to be an OpenSlate backup.')
  }
  let text: string | null = await readArchiveBackupText(io, picked.uri, paths)
  const d = await deps.getDb()
  const checked = await validateBackup(d, text)
  text = null
  const wanted = wantedFilesOf(checked.backup.tables)
  const scan = await scanArchive(io, picked.uri, paths, wanted, { tick: archive.tick })
  if (!hasRoomFor(io, scan.bytes)) throw new BackupError(notEnoughSpaceMessage(scan.bytes))

  const waiting = deps.waiting?.ids() ?? []
  const ok = await deps.confirm(
    'Replace all data on this device?',
    `This backup from ${await formatExportedAt(d, checked.backup.exportedAt)} contains:\n\n${describeCounts(checked.counts, checked.backup.tables)}\n\n` +
      `${restoreArchiveNote(scan)}\n\n` +
      'Everything currently on this device will be replaced. The Security PIN is not part of a backup and will ' +
      `need to be set again.\n\n${RESTORE_PHOTOS_NOTE}${waitingParagraph(waiting)}`,
    'Replace'
  )
  if (!ok) return null
  if (!(await stillAllowed(deps, gate))) return null

  // Staged first; nothing outside the staging folder changes until the commit.
  const staged = await extractArchive(io, picked.uri, paths, wanted, { tick: archive.tick })
  const result = await importBackup(d, checked)
  const placed = placeStagedFiles(io, paths, staged)
  await finishRestore(deps, d, result, { waiting, filesFailed: placed.failed > 0 })
  return result
}

/** `waiting`: the commands from Siri that the question mentioned. They go only now: a backup can still be refused by the import. */
async function finishRestore(
  deps: RestoreDeps,
  d: Driver,
  result: ImportResult,
  { waiting, filesFailed }: { waiting: readonly string[]; filesFailed: boolean }
): Promise<void> {
  const cleared = deps.waiting?.clear(waiting) ?? true
  try {
    await deps.afterRestore?.(d)
  } catch (err) {
    deps.onError?.(err)
  }
  const base = result.secureCleared
    ? 'Your data has been restored. Set a Security PIN again in More > Security & data > Security PIN.'
    : 'Your data has been restored, but the old Security PIN could not be removed from this device yet ' +
      '(it may be locked). It will be removed automatically; until then you cannot set a new PIN.'
  await deps.alert('Restore complete', [base, filesFailed && RESTORE_FILES_FAILED, !cleared && COMMANDS_LEFT].filter(Boolean).join('\n\n'))
}

// ---------------------------------------------------------------- erase

export interface EraseDeps
  extends GateDeps, FlowUi, Required<Pick<EraseOptions, 'cancelNotifications' | 'sweepCaches' | 'deleteWidgetFile'>>, Pick<EraseOptions, 'deleteSharedItems'> {
  waiting?: WaitingCommands
  getDb(): Promise<Driver>
  onError?(err: unknown): void
}

export const ERASE_CACHES_FAILED =
  'All data was erased, but some files (backup copies, reward pictures or photos) could not be deleted. ' +
  'They are removed the next time OpenSlate starts.'

/** The next start deletes it, or writes over it with the new household (lib/widgets/writer.ts). */
export const ERASE_WIDGETS_FAILED =
  'All data was erased, but the copy that the Home Screen widgets show could not be deleted. ' +
  'It is removed the next time OpenSlate starts.'

/** No start of this version removes it: it has no access to the place where the other one wrote it. */
export const ERASE_WIDGETS_UNREACHABLE =
  'All data was erased, but an earlier version of OpenSlate had Home Screen widgets, and its copy of your next days ' +
  '(event titles, names and chore counts) may still be on this device. This version cannot delete it. ' +
  'A version with widgets removes it when it starts.'

export const ERASE_SHARED_FAILED =
  'All data was erased, but something that you shared to OpenSlate could not be deleted. ' +
  'It is removed the next time OpenSlate starts.'

/** As for the widgets: this version has no access to the place (docs/specs/share-extension.md, section 3.4). */
export const ERASE_SHARED_UNREACHABLE =
  'All data was erased, but you could share to an earlier version of OpenSlate, and something from there may still be ' +
  'on this device. This version cannot delete it. A version that you can share to removes it when it starts.'

/** Some of them can be gone already. */
export const ERASE_COMMANDS_FAILED =
  'Not everything you told Siri could be deleted, so nothing else was erased. Please try again.'

export const ERASE_SECURE_FAILED =
  'All data was erased, but the Security PIN could not be removed from this device (it may be locked). ' +
  'It will be removed automatically the next time OpenSlate starts; until then a new PIN cannot be set.'

/**
 * Gate -> two confirmations -> admin re-check -> eraseAll. A Keychain that
 * kept the PIN, or temporary files that could not be deleted, are reported
 * with a visible alert before resolving. Resolves
 * the erase result, or null when cancelled, denied or failed.
 */
export function eraseFlow(deps: EraseDeps, opts: { stale: boolean }): Promise<EraseResult | null> {
  return withJob(deps, 'erase', null, () => eraseUnlocked(deps, opts))
}

async function eraseUnlocked(deps: EraseDeps, opts: { stale: boolean }): Promise<EraseResult | null> {
  const gate: Gate = { requireAdmin: true, pin: true }
  if (!(await passGate(deps, gate, 'Erase all data'))) return null
  const waiting = deps.waiting?.ids() ?? []
  const first = await deps.confirm(
    'Erase all data?',
    'This deletes every member, event, chore, list, meal, recipe, reward, photo album, photo and video on this ' +
      `device, and the Security PIN.${waitingParagraph(waiting)}`,
    'Continue'
  )
  if (!first) return null
  const second = await deps.confirm(
    'Are you absolutely sure?',
    opts.stale
      ? 'You have not backed up recently. Erased data cannot be recovered without a backup.'
      : 'Erased data cannot be recovered without a backup.',
    'Erase everything'
  )
  if (!second) return null
  if (!(await stillAllowed(deps, gate))) return null

  try {
    // First, because nothing that was said before the question may outlive an erase, also when the app ends in the middle of it.
    if (deps.waiting?.clear(waiting, { withAside: true }) === false) throw new BackupError(ERASE_COMMANDS_FAILED)
    const result = await eraseAll(await deps.getDb(), {
      cancelNotifications: deps.cancelNotifications,
      sweepCaches: deps.sweepCaches,
      deleteWidgetFile: deps.deleteWidgetFile,
      deleteSharedItems: deps.deleteSharedItems,
    })
    if (!result.secureCleared) await deps.alert('PIN not removed yet', ERASE_SECURE_FAILED)
    if (!result.cachesSwept) await deps.alert('Some files remain', ERASE_CACHES_FAILED)
    if (result.widgetFile === 'left') await deps.alert('A copy for the widgets remains', ERASE_WIDGETS_FAILED)
    if (result.widgetFile === 'unreachable') await deps.alert('A copy for the widgets may remain', ERASE_WIDGETS_UNREACHABLE)
    if (result.sharedItems === 'left') await deps.alert('Something you shared remains', ERASE_SHARED_FAILED)
    if (result.sharedItems === 'unreachable') await deps.alert('Something you shared may remain', ERASE_SHARED_UNREACHABLE)
    return result
  } catch (err) {
    deps.onError?.(err)
    await deps.alert('Erase failed', errorMessage(err))
    return null
  }
}

// ---------------------------------------------------------------- backup

export interface BackupDeps extends Pick<FlowUi, 'alert'>, Pick<GateDeps, 'isPinSet' | 'requestPin' | 'hasAdminAccessNow'> {
  getDb(): Promise<Driver>
  appVersion: string
  now(): Date
  /** Write the cache copy; returns its uri. */
  writeFile(name: string, text: string): string
  /** Present the share sheet; resolves true when the user completed a share. */
  share(uri: string): Promise<boolean>
  /** Never throws. */
  deleteFile(uri: string): void
  onError?(err: unknown): void
  /**
   * Include photo, recipe picture and reward picture files (Settings > Backup > Include
   * photos). Needs `archive` and `confirm`; the backup is then a tar archive.
   */
  includePhotos?: boolean
  archive?: ArchiveDeps
  confirm?: FlowUi['confirm']
}

/** The fields a backup with photos needs from the exported rows, copied. */
function fileRowsOf(tables: { media?: BackupRow[]; rewards?: BackupRow[]; recipes?: BackupRow[] }): FileRows {
  return {
    media: (tables.media ?? []).map((r) => ({ file_name: r.file_name })),
    rewards: (tables.rewards ?? [])
      .filter((r) => rewardImageFileNameOf(typeof r.image_url === 'string' ? r.image_url : null) !== null)
      .map((r) => ({ image_url: r.image_url })),
    recipes: (tables.recipes ?? [])
      .filter((r) => recipeImageFileNameOf(typeof r.image_url === 'string' ? r.image_url : null) !== null)
      .map((r) => ({ image_url: r.image_url })),
  }
}

export const INCLUDE_PHOTOS_PRIVACY_NOTE =
  'A backup with photos holds your private family pictures. Keep the file somewhere safe and share it only with ' +
  'people you trust.'

/** The confirmation before a backup with photos: what it adds, what is left out, and the privacy note. */
export function includePhotosConfirmMessage(
  files: number,
  extraBytes: number,
  left: { missing: number; skipped: number } = { missing: 0, skipped: 0 }
): string {
  return (
    `This backup includes ${files} photo, video and picture file(s), about ${formatBytes(extraBytes)} more than a ` +
    'backup without them, so the file will be much larger.' +
    (left.missing > 0 ? ` ${left.missing} file(s) are not on this device and are left out.` : '') +
    (left.skipped > 0 ? ` ${left.skipped} file(s) have names too long for a backup and are left out.` : '') +
    `\n\n${INCLUDE_PHOTOS_PRIVACY_NOTE}`
  )
}

/** Shown when exportBackup cleared references to rows that no longer exist. */
export function backupNulledMessage(n: number): string {
  return (
    `${n} link(s) to items that no longer exist (for example a chore that was deleted) were left out of this ` +
    'backup so that it can be restored. Nothing on this device was changed.'
  )
}

/**
 * The PIN when one is set -> export -> the unlock window again (a note or the
 * question about photos may have been left open) -> cache file -> share sheet
 * -> delete the cache file (always, once the sheet settles) -> record
 * last_backup_at when the share completed. Resolves true when a backup was
 * shared.
 */
export function backupFlow(deps: BackupDeps): Promise<boolean> {
  return withJob(deps, 'backup', false, async () => {
    if ((await pinSetSafe(deps)) && !(await deps.requestPin('Back up'))) return false
    return backupUnlocked(deps)
  })
}

async function backupUnlocked(deps: BackupDeps): Promise<boolean> {
  const mayWrite = async () => !(await pinSetSafe(deps)) || windowOpen(deps)
  try {
    const d = await deps.getDb()
    const now = deps.now()
    let exported: ExportResult | null = await exportBackup(d, { appVersion: deps.appVersion, now })
    let text: string | null = JSON.stringify(exported.backup)
    // Never hand out a backup this app would refuse to restore.
    await assertRestorable(d, exported, text)
    const nulled = exported.nulledReferences
    // Only the file names survive the export (when photos are included), so
    // the parsed backup can be collected while the file is written and shared.
    const fileRows = deps.includePhotos ? fileRowsOf(exported.backup.tables) : null
    exported = null
    if (nulled > 0) await deps.alert('Some broken links were left out', backupNulledMessage(nulled))

    let uri: string
    if (deps.includePhotos) {
      const { archive, confirm } = deps
      if (!archive || !confirm) throw new Error('Backups with photos are not available here.')
      const { io, paths } = archive
      const photos = photoFilesOf(fileRows ?? {}, io, paths)
      const jsonBytes = utf8Length(text)
      const total = archiveBytes(jsonBytes, photos.files)
      if (total > MAX_ARCHIVE_BYTES) {
        throw new BackupError(
          `This backup with photos would be too large (about ${formatBytes(total)}). Turn off Include photos, or ` +
            'delete photos or videos you no longer need, then try again.'
        )
      }
      // The archive and, while it is written, the JSON copy.
      if (!hasRoomFor(io, total + jsonBytes)) throw new BackupError(notEnoughSpaceMessage(total + jsonBytes))
      const ok = await confirm(
        'Back up with photos?',
        includePhotosConfirmMessage(photos.files.length, photoBytes(photos.files), photos),
        'Back up',
        'default'
      )
      if (!ok || !(await mayWrite())) return false
      io.makeDir(paths.cache)
      uri = joinUri(paths.cache, archiveFileName(now))
      await writeBackupArchive(io, {
        archiveUri: uri,
        jsonUri: joinUri(paths.cache, ARCHIVE_JSON_TEMP),
        text,
        files: photos.files,
        mtime: Math.floor(now.getTime() / 1000),
        tick: archive.tick,
      })
    } else {
      if (!(await mayWrite())) return false
      uri = deps.writeFile(backupFileName(now), text)
    }
    text = null
    let shared: boolean
    try {
      shared = await deps.share(uri)
    } finally {
      deps.deleteFile(uri)
    }
    if (shared) await kvSet(d, KV_KEYS.lastBackupAt, deps.now().toISOString())
    return shared
  } catch (err) {
    deps.onError?.(err)
    await deps.alert('Backup failed', errorMessage(err))
    return false
  }
}
