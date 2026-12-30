/**
 * What Settings, Household sharing says (docs/specs/household-sync.md 7.2, 8.9,
 * 11, 15): pure text for the sync status, the turn-on outcomes, the join and the
 * warnings, so the wording is unit-tested and the screen stays thin. Device
 * neutral: the app runs on iPhone and iPad alike.
 *
 * `responseLost` (an answer that never came) reads exactly as `networkUnavailable`
 * (no network): both are "waiting for a connection" and neither is an error of its
 * own (8.8, 8.9; #279 R2-4).
 */
import { COMMANDS_LEFT, waitingNote } from '../commands/held'
import { SYNC_TABLES } from './codec'
import type { JoinResult, TurnOnResult } from './engine'
import type { AppBusy, HeldBackItem, ICloudHousehold, InvitationJoinResult, MarkerFailed, NotOwner, SyncView } from './runtime'
import type { OffNotice, PauseReason, SyncStatus, UploadMarker } from './state'
import { CONNECTION_CODES, RETRYABLE_CODES, SharingError, SyncTransportError, type Invitation, type Participant } from './types'

export interface Message {
  title: string
  message: string
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** This device's albums and photos, naming only what it has: never "0 photo albums" (#331). */
const mediaPhrase = (albums: number, photos: number): string =>
  [albums > 0 ? plural(albums, 'photo album', 'photo albums') : null, photos > 0 ? plural(photos, 'photo or video', 'photos and videos') : null]
    .filter((p): p is string => p !== null)
    .join(' and ')

/** What the household in iCloud holds, said once (G6; photos and videos from phase 5, section 9). */
export const SHARED_DATA =
  'the calendar (OpenSlate events), chores and routines, rewards, lists, meals, recipes, pantry, family members, photo albums, photos and videos, and calendar subscriptions'

/** The explanation at the top of the screen (7.2 step 1, 15). */
export const SHARING_EXPLANATION = [
  `Household sharing keeps ${SHARED_DATA} the same on your devices.`,
  "It uses your own iCloud. Your devices on the same Apple Account and the people you invite can see and change the whole household.",
  'Each device has its own PIN and settings. Secret calendar subscription addresses are shared too.',
  "Photos and videos count against the owner's iCloud storage, also the ones the people you invite add. Turn off Include photos and videos on a device to stop sharing its files. Files over 100 MB are not shared. Using a household from iCloud that is not this device's own household removes this device's household, its albums and photos included; you are asked first.",
]

/** The Back up first button that opens Backup & Restore with Include photos turned on (#345 round 2). */
export const BACK_UP_WITH_PHOTOS = 'Back up first, with photos'

/** Where Back up first goes: Backup & Restore, with Include photos turned on for the label that asks for photos. */
export const backUpRoute = (label: string): string => (label === BACK_UP_WITH_PHOTOS ? '/settings/data?includePhotos=1' : '/settings/data')

/** The setting of section 9, on by default once sync is on. */
export const INCLUDE_FILES_LABEL = 'Include photos and videos'

/** What the setting does, with the iCloud storage note (section 9). */
export const INCLUDE_FILES_NOTE =
  "Shares this device's photos and videos, and its reward and recipe pictures, with the household. They count against the owner's iCloud storage, also the ones the people you invite add. Turned off, this device's new files stay on it and the other devices show \u201cNot shared yet\u201d; files it already shared stay in iCloud, and photos from the other devices still come to this one. Turning sharing off and on again turns this back on."

/** The file lines of the status (section 9): files waiting to go up or come down, and files too large to share. */
export function fileCountLines(c: { uploading: number; downloading: number; tooLarge: number }, includeFiles: boolean): string[] {
  const lines: string[] = []
  if (c.uploading > 0) {
    lines.push(
      includeFiles
        ? `${plural(c.uploading, 'file on this device is', 'files on this device are')} waiting to be shared.`
        : `${plural(c.uploading, 'file on this device is', 'files on this device are')} not shared (Include photos and videos is off).`
    )
  }
  if (c.downloading > 0) lines.push(`${plural(c.downloading, 'file is', 'files are')} not on this device yet.`)
  if (c.tooLarge > 0) {
    lines.push(`${plural(c.tooLarge, 'file is', 'files are')} too large to share (over 100 MB): ${c.tooLarge === 1 ? 'it stays on the device that has it' : 'they stay on the devices that have them'}.`)
  }
  return lines
}

/** The connection wording, for no network and for an answer that never came alike. */
export const WAITING_FOR_CONNECTION = 'Waiting for a connection. Changes stay on this device and are sent once it can reach iCloud.'

/** CloudKit's own names for no connection and no answer: a failed record or sharing call carries them as they are. */
const isConnection = (code: string): boolean => CONNECTION_CODES.has(code) || code === 'networkFailure' || code === 'serverResponseLost'

/** What the words about full iCloud storage need to know about this device. */
export interface StorageInfo {
  /** An invited device: the storage that is full is the owner's, not its own. */
  invited?: boolean
  /**
   * False when turning off Include photos and videos cannot help: it is off on this device already, or iCloud refuses
   * more than files (a first upload or a Replace, which send rows only, or changes still to be sent). Then neither it
   * nor the size of the files is said.
   */
  photosCanHelp?: boolean
  /** What waits for room, for a quota pause: the upload, this device's changes, or only its files (the default). */
  waiting?: 'upload' | 'changes' | 'files'
  /** The size of the photos and videos on this device, as a label ('1.2 GB'), when known. */
  mediaSize?: string | null
}

/** iCloud storage is full, and what helps while sharing is on (#461). */
function storageFullText({ invited, photosCanHelp = true, mediaSize }: StorageInfo): string {
  const room = invited
    ? "The owner's iCloud storage is full. The owner can free up space or get more iCloud storage"
    : 'iCloud storage is full. Free up space or get more iCloud storage'
  if (!photosCanHelp) return `${room}, then Sync now.`
  const help = `${room}, or ${invited ? 'you can turn off Include photos and videos on this device' : 'turn off Include photos and videos'}, then Sync now.`
  return mediaSize ? `${help} The photos and videos on this device take ${mediaSize}; those already shared stay in iCloud.` : help
}

/** What waits during a quota pause (8.9): the second half of its words. */
const QUOTA_WAITS: Readonly<Record<NonNullable<StorageInfo['waiting']>, string>> = {
  upload: 'The upload goes on once there is room.',
  changes: 'Changes from this device wait until there is room; changes from other devices still arrive.',
  files: 'Photos, videos and pictures wait until there is room; changes from other devices still arrive.',
}

/** Why the engine (or the copied-device check) turned sync off without being asked. */
export function noticeText(notice: OffNotice): string {
  switch (notice) {
    case 'zone_gone':
      return 'The household is no longer in iCloud, or no longer shared with this device (the owner removed it or stopped sharing). Sync is off on this device, and everything on it stays as its own household.'
    case 'upload_taken_over':
      return 'Another device replaced the household in iCloud. Sync is off on this device, and everything on it stays.'
    case 'device_copied':
      return 'This device looks like a copy of another one (restored, moved to new hardware or reinstalled). Sync is off on it; turn sync on again to use the household in iCloud.'
  }
}

/** Why sync is paused (8.9). */
export function pauseText(reason: PauseReason, record?: string | null, storage: StorageInfo = {}): string {
  switch (reason) {
    case 'newer_shape':
      return 'Update OpenSlate on this device to keep syncing. Another device wrote the household with a newer version.'
    case 'account_changed':
      return 'Sync is paused: this device is not signed in to the iCloud account that holds the household. Sign in again in the Settings app, or turn sync off. Everything on this device stays.'
    case 'quota':
      return `${storageFullText(storage)} ${QUOTA_WAITS[storage.waiting ?? 'files']}`
    case 'household_mismatch':
      return 'This device belongs to a different household than the one in iCloud. Use the household in iCloud, or turn sync off.'
    case 'needs_verification':
      return 'iCloud needs to check this device. Open the invitation link again, then sync.'
    case 'permission':
      return 'This device can no longer make changes to the household in iCloud. Ask the owner to check the sharing.'
    case 'deletion_refused':
      return `iCloud keeps refusing to delete a record${record ? ` (${record})` : ''}. Sync is paused until it takes it.`
  }
}

/**
 * The last error of a run that did not pause. Connection problems read alike; other passing errors as "tries again". A
 * code a person can act on has its own words, also when it did not pause (the first upload and a Replace, #461).
 */
export function errorText(code: string, storage: StorageInfo = {}): string {
  if (isConnection(code)) return WAITING_FOR_CONNECTION
  if (code === 'quotaExceeded') return `${storageFullText(storage)} Changes stay on this device.`
  if (code === 'notAuthenticated' || code === 'accountChanged') {
    return 'This device is not signed in to iCloud. Sign in with your Apple Account in the Settings app, then Sync now. Changes stay on this device.'
  }
  if (code === 'accountTemporarilyUnavailable') return 'iCloud needs attention in the Settings app. Then Sync now. Changes stay on this device.'
  if (code === 'keychainUnavailable') return "Sync waits: this device's Keychain cannot be read yet. Unlock the device, and sync goes on by itself."
  if (code === 'internalError' || code === 'internal' || code === 'brokenReference') {
    return 'Sync could not finish this time and tries again later. Changes stay on this device.'
  }
  if (RETRYABLE_CODES.has(code)) return 'iCloud is busy. Sync tries again shortly.'
  if (code === 'changeTokenExpired') return 'Sync is catching up with iCloud and tries again shortly.'
  return `Sync could not finish (${code}) and tries again later. Changes stay on this device.`
}

/** What an upload is for the person: the first one, a Replace, or a merge (7.2 step 4, #432). */
export type UploadKind = 'first' | 'replace' | 'merge'
export const uploadKind = (marker: UploadMarker): UploadKind => marker.how ?? marker.mode

const UPLOAD_TEXT: Readonly<Record<UploadKind, string>> = {
  first: 'Uploading the household to iCloud',
  replace: "Replacing the household in iCloud with this device's data",
  // Also what "Use the household in iCloud" does with an upload that stopped, so it names no merge.
  merge: 'Finishing the upload of the household to iCloud',
}

/** How far the first upload or a Replace has got (it runs table by table, 8.1 step 6). */
export function uploadText(marker: UploadMarker): string {
  const done = marker.table === null ? 0 : Math.max(0, SYNC_TABLES.indexOf(marker.table as (typeof SYNC_TABLES)[number]))
  return `${UPLOAD_TEXT[uploadKind(marker)]} (part ${Math.min(done + 1, SYNC_TABLES.length)} of ${SYNC_TABLES.length}). It goes on by itself, also after the app is closed and opened again.`
}

/** The counts the status shows (8.1 steps 2 and 3, 8.6): held back, waiting for it, waiting for a Replace, and held in quarantine. */
export function countLines(status: SyncStatus): string[] {
  const out: string[] = []
  if (status.heldBack > 0) {
    out.push(`${plural(status.heldBack, 'change on this device cannot', 'changes on this device cannot')} be shared. ${status.heldBack === 1 ? 'It is' : 'They are'} tried again after the next edit or an app update.`)
  }
  const waiting = (status.savesWaiting ?? 0) + (status.deletionsWaiting ?? 0)
  // "Them" are the changes of the sentence before; without it (they were sent since the last count) there is nothing to name.
  if (waiting > 0 && status.heldBack > 0) out.push(`${plural(waiting, 'more change waits', 'more changes wait')} for ${status.heldBack === 1 ? 'it' : 'them'}.`)
  else if (waiting > 0) out.push(`${plural(waiting, 'change on this device waits', 'changes on this device wait')} to be sent.`)
  const replace = status.replaceWaiting ?? 0
  if (replace > 0) {
    out.push(
      `${plural(replace, 'change on this device waits', 'changes on this device wait')} until another device has finished replacing the household in iCloud. If it does not finish, ${replace === 1 ? 'it is' : 'they are'} sent without waiting any longer after a while.`
    )
  }
  if (status.quarantined > 0) {
    out.push(`${plural(status.quarantined, 'change from another device cannot', 'changes from other devices cannot')} be shown on this device yet. Updating OpenSlate may fix this.`)
  }
  return out
}

/**
 * What kind of row a held-back change is, for every table but events (#342). Only the kind: a
 * member's name, a calendar subscription's address or anything else in the row is never shown.
 */
const ROW_KINDS: Readonly<Record<string, string>> = {
  households: 'The household itself',
  members: 'A family member',
  tasks: 'A chore or routine',
  task_completions: 'A chore marked done',
  lists: 'A list',
  list_items: 'An item on a list',
  recipes: 'A recipe',
  meals: 'A planned meal',
  events: 'An event',
  rewards: 'A reward',
  reward_redemptions: 'A reward redeemed',
  pantry_items: 'A pantry item',
  event_members: 'Who goes to an event',
  task_members: 'Who does a chore',
  albums: 'A photo album',
  media: 'A photo or video',
  ics_subscriptions: 'A calendar subscription',
  meal_series: 'A repeating meal',
}

/**
 * How the screen names one change that cannot be shared (8.1 step 3, #342): an event by its title
 * and when it is (a series by its first start, which `formatWhen` formats for this device), any
 * other row by its kind only.
 */
export function heldBackLabel(item: HeldBackItem, formatWhen: (start: string, allDay: boolean) => string): string {
  if (item.event) {
    const title = item.event.title.trim()
    const when = formatWhen(item.event.start, item.event.allDay)
    const what = title ? `"${title}"` : 'An event without a title'
    return item.event.recurring ? `${what}, repeating from ${when}` : `${what}, ${when}`
  }
  return ROW_KINDS[item.table] ?? 'A change on this device'
}

/** The held-back changes the screen does not name one by one (it names the first few). */
export function moreHeldBack(n: number): string | null {
  return n > 0 ? `And ${plural(n, 'other change', 'other changes')} that cannot be shared.` : null
}

/** Whether the words for this status are those of full iCloud storage: the quota pause, or the code without a pause. */
export function saysStorageFull(status: Pick<SyncStatus, 'paused' | 'lastError'>): boolean {
  return status.paused ? status.paused === 'quota' : status.lastError === 'quotaExceeded'
}

/** The status line: off, uploading, paused, waiting, or when it last synced. */
export function statusText(view: SyncView, formatTime: (iso: string) => string, info: Pick<StorageInfo, 'mediaSize' | 'photosCanHelp'> = {}): string {
  if (!view.enabled) return 'Off on this device.'
  const waiting = view.upload ? 'upload' : view.pending > 0 ? 'changes' : 'files'
  const storage: StorageInfo = { ...info, invited: view.zone?.scope === 'shared', waiting, photosCanHelp: waiting === 'files' && info.photosCanHelp !== false }
  // A run after room was made would still say full: while it goes on, say what it does (#461).
  const retrying = view.running && saysStorageFull(view.status)
  // The owner's device has no owner to ask: a permission refused there (a whole upload request) keeps the code.
  if (view.status.paused === 'permission' && !storage.invited) return errorText('permissionFailure')
  if (view.status.paused && !retrying) return pauseText(view.status.paused, view.status.pausedRecord, storage)
  if (view.upload) return uploadText(view.upload)
  if (view.status.lastError && !retrying) return errorText(view.status.lastError, storage)
  if (view.running) return 'Syncing...'
  return view.status.lastSuccessAt ? `On. Last synced ${formatTime(view.status.lastSuccessAt)}.` : 'On. Not synced yet.'
}

/** A backup, restore, erase, join or photo import is running (the app's locks). */
const APP_BUSY: Message = {
  title: 'Please wait',
  message: 'A backup, restore, erase, household join or photo import is running. Try again when it has finished.',
}

/** Another device's upload resumed or finished while the question was open: nothing was deleted. */
export const STALLED_CHANGED: Message = {
  title: 'The household in iCloud changed',
  message: 'The other device went on with its upload meanwhile, so nothing was deleted. Turn on again to see the choices.',
}

/** Delete found no household in iCloud any more (Meta is gone: deleted or started over on another device): nothing was deleted. */
export const STALLED_GONE: Message = {
  title: 'The household in iCloud changed',
  message: 'The household is no longer in iCloud: another device deleted it or is starting over. Nothing was deleted. Turn on again to see where it stands.',
}

/** What a turn-on, a Replace or a marker failure means, when it is not a success the screen shows by itself. */
export function turnOnMessage(r: TurnOnResult | MarkerFailed | AppBusy): Message | null {
  switch (r.kind) {
    case 'uploading':
    case 'already_on':
    case 'choose':
    case 'stalled':
      return null
    case 'no_account': {
      const why =
        r.status === 'restricted'
          ? 'iCloud is restricted on this device (Screen Time or device management).'
          : r.status === 'temporarilyUnavailable'
            ? 'iCloud needs attention in the Settings app.'
            : 'This device is not signed in to iCloud.'
      return { title: 'Sign in to iCloud', message: `${why} Open the Settings app, sign in with your Apple Account and turn on iCloud, then try again.` }
    }
    case 'no_household':
      return { title: 'No household yet', message: 'Set up the household first, then turn on sharing.' }
    case 'not_owner':
      return { title: 'Not available', message: 'Only the owner of the household can turn on sharing this way.' }
    case 'busy':
      return { title: 'Another device is uploading', message: 'Another device is uploading the household, or it stopped before it finished. Try again when it has finished. If it does not finish, try again after ten minutes or more: this device then shows what you can do, if that upload has not gone on since.' }
    case 'update_required':
      return { title: 'Update OpenSlate first', message: 'The household in iCloud was written by a newer version of OpenSlate. Update OpenSlate on this device, then try again.' }
    case 'other_household':
      return {
        title: 'Not the same household',
        message: 'iCloud has data of a household that is not the one on this device, so the two cannot be merged. Nothing was changed.',
      }
    case 'conflict':
      return { title: 'Choose again', message: 'Another device changed the household in iCloud at the same moment. Choose again.' }
    case 'marker_failed':
      return { title: 'Try again', message: 'This device could not save its sync marker in the Keychain. Unlock the device and try again.' }
    case 'app_busy':
      return APP_BUSY
  }
}

/** What a join means when it did not simply finish. */
export function joinMessage(r: JoinResult | MarkerFailed | AppBusy): Message | null {
  switch (r.kind) {
    case 'joined':
      return r.quarantined > 0 || r.commandsLeft
        ? {
            title: 'Household joined',
            message: [
              r.quarantined > 0 && `${plural(r.quarantined, 'change', 'changes')} from iCloud cannot be shown on this device yet. Updating OpenSlate may fix this.`,
              r.commandsLeft && COMMANDS_LEFT,
            ]
              .filter(Boolean)
              .join(' '),
          }
        : null
    case 'cancelled':
      return null
    case 'busy':
      return APP_BUSY
    case 'not_ready':
      return { title: 'Not ready yet', message: 'The household in iCloud is not ready: its first upload has not finished. Try again later.' }
    case 'update_required':
      return { title: 'Update OpenSlate first', message: 'The household in iCloud was written by a newer version of OpenSlate. Update OpenSlate on this device, then try again.' }
    case 'household_invalid':
      return { title: 'Update OpenSlate or iOS', message: `This device cannot use the household in iCloud yet (${r.detail}). Update OpenSlate or iOS on this device, then try again. Nothing on this device was changed.` }
    case 'changed':
      return {
        title: 'The household in iCloud changed',
        message: 'Another device replaced the household in iCloud while you were deciding, so nothing on this device was changed. Turn on again to see the choices.',
      }
    case 'household_here':
      return {
        title: 'This device has a household now',
        message: 'It was added while you were deciding, for example from a backup. Nothing was changed. The question now says what is removed from this device.',
      }
    case 'marker_failed':
    case 'app_busy':
      return turnOnMessage(r)
  }
}

/** What joining the household in iCloud does to this device (runtime joinPreview). */
export interface JoinImpact {
  /** Local changes not in iCloud yet: lost by the join. */
  pending: number
  /** The household in iCloud is this device's own household (same id): albums and photos stay. */
  sameHousehold: boolean
  /** This device's photo albums, and its photos and videos. */
  albums: number
  photos: number
  /** This device has a household of its own (absent: assume it has). A fresh install has none: nothing is replaced. */
  hasHousehold?: boolean
  /**
   * Albums and photos here with a change not sent to iCloud (added or edited while sharing was off; phase 5): joining
   * even the same household removes them, since the household in iCloud replaces the albums and photos here.
   */
  unsentAlbums?: number
  unsentPhotos?: number
  /** The upload of the household in iCloud stopped before it finished (7.2 step 4, #432). */
  stopped?: boolean
  /** The commands from Siri that have not been done yet. The join gets them back (`waiting`) and deletes these. */
  waiting?: readonly string[]
}

/** The question with a sentence about the commands that wait. */
const withWaiting = <Q extends Message>(q: Q, waiting: readonly string[]): Q => ({ ...q, message: `${q.message} ${waitingNote(waiting.length)}` })

/** Whether the question has its Back up first button. The wizard of the welcome screen has none: Backup & Restore is in Settings. */
export interface QuestionOptions {
  canBackUp?: boolean
}

/** What to do about the albums and photos that a join removes. */
const mediaAdvice = (canBackUp: boolean): string =>
  canBackUp ? ' A restore is not possible while sharing is on, so back up first with Include photos turned on to keep them.' : ''

/** The question before Use the household in iCloud (7.4 step 2, 11.2), and its Back up first button. */
export function joinQuestion(impact: JoinImpact, opts: QuestionOptions = {}): Message & { backUp: string } {
  const canBackUp = opts.canBackUp !== false
  if (impact.waiting?.length) return withWaiting(joinQuestion({ ...impact, waiting: [] }, opts), impact.waiting)
  if (impact.stopped) {
    const q = joinQuestion({ ...impact, stopped: false }, opts)
    return { ...q, message: `${q.message} The upload of the household in iCloud stopped before it finished, so some of it can be missing.` }
  }
  const lost =
    impact.pending > 0
      ? ` ${plural(impact.pending, 'change on this device has', 'changes on this device have')} not reached iCloud and will be lost.`
      : ''
  if (impact.sameHousehold) {
    const unsentAlbums = impact.unsentAlbums ?? 0
    const unsentPhotos = impact.unsentPhotos ?? 0
    if (unsentAlbums + unsentPhotos > 0) {
      return {
        title: 'Use the household in iCloud?',
        message: `The household in iCloud replaces ${SHARED_DATA} on this device. It is the same household, so the albums and photos in iCloud come back with it, but this device's ${mediaPhrase(unsentAlbums, unsentPhotos)} that ${unsentAlbums + unsentPhotos === 1 ? 'is' : 'are'} not in iCloud yet ${unsentAlbums + unsentPhotos === 1 ? 'is' : 'are'} removed.${mediaAdvice(canBackUp)} The PIN stays.${lost}`,
        backUp: BACK_UP_WITH_PHOTOS,
      }
    }
    return {
      title: 'Use the household in iCloud?',
      message: `The household in iCloud replaces ${SHARED_DATA} on this device. It is the same household, so its albums and photos in iCloud come back with it. The PIN stays.${lost}${lost && canBackUp ? ' Back up first to keep a copy.' : ''}`,
      backUp: 'Back up first',
    }
  }
  const media = impact.albums + impact.photos > 0
  const removed = media
    ? ` This device's own household is removed, with its ${mediaPhrase(impact.albums, impact.photos)}.${mediaAdvice(canBackUp)}`
    : " This device's own household is removed."
  return {
    title: 'Use a different household?',
    message: `The household in iCloud is not the one on this device. It replaces ${SHARED_DATA} on this device.${removed} The PIN stays.${lost}${!media && lost && canBackUp ? ' Back up first to keep a copy.' : ''}`,
    backUp: media ? BACK_UP_WITH_PHOTOS : 'Back up first',
  }
}

// --- Use the household in my iCloud (7.5, #479): the welcome screen, and an invitation to the own household ---

/** The entry on the welcome screen, and the button under "This is your household". */
export const USE_MY_ICLOUD = 'Use the household in my iCloud'

/** The button that joins, as in Settings, Household sharing. */
export const USE_ICLOUD_HOUSEHOLD = 'Use the household in iCloud'

export const LOOKING_IN_ICLOUD = 'Looking for your household in iCloud...'

/** The title when iCloud could not be asked; the reason comes from sharingErrorText. */
export const LOOK_FAILED_TITLE = 'Could not look in iCloud'

const NOT_IN_ICLOUD: Message = {
  title: 'No household in your iCloud',
  message:
    "The iCloud of this device's Apple Account has no OpenSlate household. If another device has the household, check there that it is signed in to the same Apple Account and that Household sharing is on. If the household belongs to another Apple Account, ask for an invitation.",
}

const SHARED_WITH_YOU: Message = {
  title: 'No household in your iCloud',
  message: "Another Apple Account shares a household with you, and your own iCloud has none. To use the shared one, open the invitation again on this device.",
}

/** Added to "Not ready yet" on the welcome screen, where nothing can be done about a stopped upload. */
const UPLOADER_GONE = ' If the device that was uploading it is gone, set up a new household here. Then Settings, Household sharing offers what to do with the one in iCloud.'

/** Another device replaced the household after the question: the sheet has looked again and asks about the new one. */
export const ICLOUD_HOUSEHOLD_CHANGED = 'Another device replaced the household in iCloud while you were deciding. Nothing on this device was changed. Choose again.'

/** The question before using the household in the own iCloud. With a household on this device it is the one of Settings (11.2). */
export function iCloudQuestion(name: string | null, impact: JoinImpact, opts: QuestionOptions = {}): Message & { backUp: string | null } {
  if (impact.hasHousehold !== false) return joinQuestion(impact, opts)
  if (impact.waiting?.length) return withWaiting(iCloudQuestion(name, { ...impact, waiting: [] }, opts), impact.waiting)
  return {
    title: name ? `Use ${name}?` : 'Use the household in iCloud?',
    message:
      "This household is in the iCloud of this device's Apple Account. Its calendar, chores, lists, meals and photos come to this device, and changes made on one of your devices reach the others.",
    backUp: null,
  }
}

/** Why the household in the own iCloud cannot be used now; null when it can (the question follows). `welcome`: on the welcome screen. */
export function iCloudMessage(r: ICloudHousehold, opts: { welcome?: boolean } = {}): Message | null {
  switch (r.kind) {
    case 'found':
      return null
    case 'not_found':
      return r.shared ? SHARED_WITH_YOU : NOT_IN_ICLOUD
    case 'no_account':
      return turnOnMessage(r)
    case 'not_ready': {
      const m = joinMessage(r)
      return m && opts.welcome ? { ...m, message: m.message + UPLOADER_GONE } : m
    }
    case 'update_required':
      return joinMessage(r)
    case 'already_joined':
    case 'sync_on':
      return invitationMessage(r)
  }
}

/** The question before Replace iCloud with this device's data (11.2). */
export const REPLACE_QUESTION: Message = {
  title: "Replace iCloud with this device's data?",
  message:
    "The household in iCloud becomes exactly what is on this device, for every device that shares it. Changes made on other devices that this device does not have are deleted, photos and videos included. Changes made on other devices after you choose this stay.",
}

/** The question before Merge with the household in iCloud (7.2 step 4, #432). */
export const MERGE_QUESTION: Message = {
  title: 'Merge with the household in iCloud?',
  message:
    'What is in iCloud and what is on this device both stay, for every device that shares the household. Of two dinners on the same day, only the one added last stays. Where the same thing was changed in both, the later change stays. What was deleted on this device is deleted in iCloud too, but not what was deleted before a backup was restored on it. Something that was deleted on another device can come back if this device still has it.',
}

/** The question before Delete the household from iCloud (7.2 step 4, 11.1). */
export const DELETE_QUESTION: Message = {
  title: 'Delete the household from iCloud?',
  message: 'The household is deleted from iCloud. Every device stops syncing and keeps its own data. Turning sharing on again starts a new upload from this device.',
}

/** What the person chooses between when the zone already holds a ready household (11.2). */
export const CHOOSE_TEXT = 'iCloud already has a household. Choose which copy to keep.'

/**
 * When an upload stopped (7.2 step 4, #432), and nobody can tell whether other devices use the household: merge with it,
 * or use it when it is not the household on this device, or Replace. Delete is offered for another device's upload.
 */
export function stalledText(info: { mine: boolean; sameHousehold: boolean }): string {
  const parts = [`${info.mine ? 'This device' : 'Another device'} started uploading the household to iCloud and stopped before it finished. Other devices may use it and may have added to it since.`]
  parts.push(
    info.sameHousehold
      ? "Merge keeps what is in iCloud and what is on this device. Replace keeps only this device's data."
      : "The household in iCloud is not the one on this device. Use it on this device, or replace it with this device's data."
  )
  if (!info.mine) parts.push('You can also delete it from iCloud and start again.')
  return parts.join(' ')
}

/** What turning off during an upload means (11.1): only a first upload goes on by itself after turning on again (#432). */
const TURN_OFF_UPLOAD: Readonly<Record<UploadKind, string>> = {
  first:
    'This device is still uploading the household. Turning off stops the upload, and the household in iCloud stays incomplete. Turning sharing on again on this device goes on with the upload.',
  replace:
    'This device is still replacing the household in iCloud. Turning off stops that before it is finished, and other devices can go on changing the household. Turning sharing on again on this device asks whether to merge with it or to replace it.',
  merge:
    'This device is still finishing the upload of the household to iCloud. Turning off stops that before it is finished, and other devices can go on changing the household. Turning sharing on again on this device asks whether to merge with it or to replace it.',
}

/** The warning before Turn off (11.1). */
export function turnOffQuestion(info: { pending: number; uploading: false | UploadKind; status: SyncStatus }): Message {
  const parts = ['Sync stops on this device. Everything on it stays, and other devices keep syncing with each other.']
  if (info.uploading) parts.push(TURN_OFF_UPLOAD[info.uploading])
  if (info.pending > 0) {
    parts.push(
      `${plural(info.pending, 'change on this device has', 'changes on this device have')} not been sent. They stay on this device, but if you later choose Use the household in iCloud they are replaced.`
    )
  }
  const waiting = info.status.heldBack + (info.status.savesWaiting ?? 0) + (info.status.deletionsWaiting ?? 0)
  if (waiting > 0) parts.push(`That includes ${plural(waiting, 'change that iCloud refuses or that waits', 'changes that iCloud refuses or that wait')} for one.`)
  const replace = info.status.replaceWaiting ?? 0
  if (replace > 0) parts.push(`${plural(replace, 'change waits', 'changes wait')} for another device to finish replacing the household in iCloud.`)
  return { title: 'Turn off sharing on this device?', message: parts.join(' ') }
}

// --- Sharing across Apple IDs (phase 4, #280; 7.3, 7.4, 7.6, 11.1) -------------------------

/** What the owner reads above the people and the invite buttons (7.1, 7.3). */
export const PEOPLE_EXPLANATION =
  "Invite the other parent by the email address or phone number of their Apple Account. Apple's sharing sheet sends the invitation from your own Messages or Mail. They need OpenSlate on their device, signed in to that Apple Account, and tap the link. Only the people you add can open the household: a forwarded link or a photographed QR code lets nobody else in."

/** Above Invite a parent (#479). */
export const OWN_DEVICES_HINT = 'Your own devices on the same Apple Account need no invitation.'

/** Next to the QR code (7.3 step 3). */
export const QR_CODE_HINT =
  'Scan this with the Camera app on the invited device. It holds the same link as the invitation: only people you added in the sharing sheet can open it.'

/** A share that was public was set back to private (7.3 step 1). */
export const PUBLIC_RESET_WARNING: Message = {
  title: 'Household made private again',
  message:
    'The household was set so that anyone with the link could open it. OpenSlate set it back: only the people you invite can open the household. Check the people listed here.',
}

/** A person's line in the people list (7.6). */
export function participantLine(p: Participant): { name: string; status: string } {
  const name = p.name.trim() || (p.owner ? 'The owner' : 'Someone you invited')
  if (p.owner) return { name, status: p.me ? 'Owner (this Apple Account)' : 'Owner' }
  const status = p.status === 'joined' ? 'Joined' : p.status === 'invited' ? 'Invited, not joined yet' : p.status === 'removed' ? 'Removed' : 'Unknown'
  return { name, status }
}

/** The question before Remove (11.1). */
export function removeQuestion(name: string): Message {
  const who = name.trim() || 'this person'
  return {
    title: `Remove ${who}?`,
    message: `${who} can no longer see or change the household. Their device keeps the copy it has and stops syncing.`,
  }
}

/** The question before Stop sharing with everyone (11.1). */
export const STOP_SHARING_QUESTION: Message = {
  title: 'Stop sharing with everyone?',
  message:
    "Everyone you invited loses access. Their devices keep the copy they have and stop syncing. This device, and your other devices on the same Apple Account, keep syncing. You can invite people again later.",
}

/** The question before Leave household on a participant's device (11.1). */
export const LEAVE_QUESTION: Message = {
  title: 'Leave the household?',
  message:
    "This device stops syncing and can no longer open the household in iCloud. Keep its data as this device's own household, or erase this device. The household stays in the owner's iCloud for everyone else.",
}

/** What an owner action means when it could not run on this device. */
export function ownerMessage(r: NotOwner): Message {
  return r.kind === 'not_ready'
    ? { title: 'Not ready yet', message: 'The household is still uploading to iCloud. Invite people once the upload has finished.' }
    : { title: 'Not available', message: 'Only the device that shares the household as its owner can do this.' }
}

/** The question before joining from an invitation (7.4 step 2). */
export function invitationQuestion(inv: Invitation, impact: JoinImpact, opts: QuestionOptions & { device?: string } = {}): Message & { backUp: string | null } {
  if (impact.waiting?.length) return withWaiting(invitationQuestion(inv, { ...impact, waiting: [] }, opts), impact.waiting)
  const device = opts.device ?? 'this device'
  const household = inv.title.trim() || 'a household'
  const owner = inv.ownerName.trim()
  const title = `Join ${household}?`
  // The owner's name comes from iCloud, not from the sender: without it, only the title (which the sender chose) is left.
  const shared = owner
    ? `Shared by ${owner}, as iCloud names the owner.`
    : "iCloud did not give the owner's name, so this cannot show who shares it. Join only if you expected an invitation to this household."
  if (impact.hasHousehold === false) {
    return {
      title,
      message: `${shared} The household's calendar, chores, lists, meals and photos come to ${device}. Everyone in the household can see and change it.`,
      backUp: null,
    }
  }
  const lost =
    impact.pending > 0
      ? ` ${plural(impact.pending, 'change on this device has', 'changes on this device have')} not reached iCloud and will be lost.`
      : ''
  const media = impact.albums + impact.photos > 0
  const removed = media
    ? ` This device's own household goes, with its ${mediaPhrase(impact.albums, impact.photos)}.${mediaAdvice(opts.canBackUp !== false)}`
    : " This device's own household goes."
  return {
    title,
    message: `${shared} The household's calendar, chores, lists and meals replace what is on ${device}.${removed} The PIN on ${device} stays.${lost}`,
    backUp: media ? BACK_UP_WITH_PHOTOS : 'Back up first',
  }
}

/** What joining from an invitation means when it did not simply finish. */
export function invitationMessage(r: InvitationJoinResult): Message | null {
  switch (r.kind) {
    case 'own_household':
      return {
        title: 'This is your household',
        message: 'This invitation is for the household this Apple Account owns. Your own devices need no invitation: this one can use the household in your iCloud.',
      }
    case 'not_household':
      return { title: 'Not a household invitation', message: 'This link is not an invitation to an OpenSlate household.' }
    case 'already_joined':
      return { title: 'Already in this household', message: 'This device is already in this household. Settings, Household sharing shows its status.' }
    case 'sync_on':
      return {
        title: 'Turn off Household sharing on this device first',
        message:
          'This device shares another household now. Turn off Household sharing on this device (Settings, Household sharing), then open the invitation again. Nothing was changed.',
      }
    case 'app_busy':
      return APP_BUSY
    case 'ask_again':
      // Not a result to show: the sheet asks the question (and the PIN) instead.
      return null
    default:
      return joinMessage(r)
  }
}

/**
 * The code a failed sharing or transport call carries, to say in words; null for anything else, a fault of the app or of
 * the module (internalError of the transport) included.
 */
export function failureCode(err: unknown): string | null {
  if (err instanceof SharingError) return err.code
  return err instanceof SyncTransportError && err.code !== 'internalError' ? err.code : null
}

/**
 * Why a sharing call failed, in plain words (CloudKit's code, or the app's own). `invited`: the call was for an
 * invitation or on an invited device; otherwise it is the owner's, whom a refused permission cannot send to the owner.
 */
export function sharingErrorText(code: string, { invited }: Pick<StorageInfo, 'invited'> = {}): string {
  if (isConnection(code)) return 'There is no connection to iCloud. Connect to the internet and try again.'
  const other = RETRYABLE_CODES.has(code) ? 'iCloud is busy. Try again in a moment.' : `iCloud could not do this (${code}). Try again.`
  switch (code) {
    case 'invalidLink':
      return 'That is not an iCloud invitation link. Copy the whole link from the invitation (it starts with https://www.icloud.com/share/) and paste it here.'
    case 'notHousehold':
      return 'This link is not an invitation to an OpenSlate household.'
    case 'permissionFailure':
      if (!invited) return other
    // falls through
    case 'unknownItem':
      return "This invitation was withdrawn, or it is not for the Apple Account this device is signed in to. Ask the owner to add this device's Apple Account and send the invitation again."
    case 'participantMayNeedVerification':
      return 'iCloud needs to check this device. Open the invitation link from the message again.'
    case 'notAuthenticated':
    case 'accountChanged':
      return 'This device is not signed in to iCloud. Sign in with your Apple Account in the Settings app, then try again.'
    case 'quotaExceeded':
      return invited
        ? "The owner's iCloud storage is full. The owner can free up space or get more iCloud storage; then try again."
        : 'iCloud storage is full. Free up space or get more iCloud storage, then try again.'
    case 'accountTemporarilyUnavailable':
      return 'iCloud needs attention in the Settings app. Open it, then try again.'
    case 'participantNotFound':
      return "That person is no longer in the household's share, or iCloud could not find them. The list has been read again."
    case 'tooManyParticipants':
      return 'The household has as many people as iCloud allows.'
    case 'notConfigured':
      return 'This build of OpenSlate has no household sharing.'
    default:
      return other
  }
}

/** Joining was refused at the PIN (or, with no PIN set, a profile that is not an admin): nothing changed. */
export const JOIN_NOT_ALLOWED =
  'Joining replaces the household on this device, so it needs the Security PIN, or an admin profile when no PIN is set. Nothing was changed.'

/** What the join question could not read (joinPreview failed); Retry reads it again. */
export const JOIN_PREVIEW_FAILED = 'OpenSlate could not read what joining would change on this device. Try again.'

/**
 * The automatic re-accept could not check with iCloud that this device is still in the household
 * (the sync run did not happen, CloudKit asked the app to wait, or it failed: #338), and it is
 * not tried again by itself; Retry tries once more.
 */
export const REJOIN_WAIT =
  'OpenSlate could not check with iCloud whether this device is still in this household, so nothing was accepted. Try again later.'
