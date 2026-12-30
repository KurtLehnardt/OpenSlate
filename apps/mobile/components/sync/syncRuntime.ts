/**
 * The real platform pieces for household sync (docs/specs/household-sync.md 4,
 * 8.8; issue #279): the CloudKit transport, the database, the app state, the db
 * bus, the Keychain marker, the app's locks and the screensaver. The rules live in
 * lib/sync/ (the runtime in lib/sync/runtime.ts, the engine, the scheduler and the
 * screen's wording in lib/sync/sharing-copy.ts).
 *
 * This is the only app file that builds the engine with the CloudKit transport,
 * and the only one outside lib/sync that imports lib/sync (lib/no-cloud-code.test.ts,
 * rule 5). Screens and hooks reach sync through it, or read the plain flags in
 * ./syncStore.ts.
 *
 * In a build made without OPENSLATE_ICLOUD_SYNC=1 (and in Expo Go, on Android and
 * on the web) createCloudKitTransport answers null, and startHouseholdSync does
 * nothing else: no database read or write, no Keychain access, no listener, no
 * timer and no CloudKit call. The app then behaves exactly as without sync, and
 * Settings shows no Household sharing row (./syncStore.ts stays all false).
 *
 * Phase 4 (#280) adds the household share and the invitations (createCloudKitSharing):
 * an invitation the runtime takes from the module's slot (a tapped link) or resolves
 * (a pasted one) is offered to the join sheet through ./syncStore.ts
 * (householdJoin), which ./HouseholdJoinHost.tsx shows.
 */
import { AppState, Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import { Directory, File, Paths } from 'expo-file-system'
import { appBuildKey } from '../../lib/app-info'
import { getDb } from '../../lib/db/client'
import { emit, emitAll, subscribe } from '../../lib/db/bus'
import { logError } from '../../lib/logger'
import { presentation } from '../../lib/screensaver/presented'
import { createCloudKitSharing, createCloudKitTransport, runCloudKitCheck } from '../../lib/sync/cloudkit-transport'
import { createSyncRuntime, type DeviceMarker, type SyncRuntime } from '../../lib/sync/runtime'
import { appLocksHeld } from '../../lib/sync/scheduler'
import { FILE_FOLDER, fileCounts, includesFiles, isSafeSyncFileName, setIncludeFiles, type SyncFileStore } from '../../lib/sync/files'
import { waitingCommands } from '../commands/commandRuntime'
import { householdJoin, householdSyncFlags } from './syncStore'

export type { SyncRuntime, SyncView, HeldBackItem, ICloudHousehold, MarkerFailed, InviteResult, InvitationJoinResult, NotOwner } from '../../lib/sync/runtime'
export type { JoinResult, TurnOnResult, CycleResult } from '../../lib/sync/engine'
export type { CloudKitCheckReport, Invitation, Participant, ShareAnchor, ZoneRef } from '../../lib/sync/types'
export type { JoinImpact } from '../../lib/sync/sharing-copy'
export { SharingError } from '../../lib/sync/types'
import * as sharingCopy from '../../lib/sync/sharing-copy'

/** The words of Settings, Household sharing (lib/sync/sharing-copy.ts). */
export { sharingCopy }

/**
 * The Keychain item that names the database this device made (lib/sync/runtime.ts,
 * the copied-device check). Not a secret: it holds the random device identifier.
 * Saved "after first unlock, this device only", so an iOS restore or migration to
 * another device never carries it. Not one of SECURE_KEYS: erase and restore keep
 * it, because they keep device_id too.
 */
export const SYNC_DEVICE_MARKER_KEY = 'openslate.sync_device_marker'

const markerOptions = (): SecureStore.SecureStoreOptions => ({ keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY })

const keychainMarker: DeviceMarker = {
  read: () => SecureStore.getItemAsync(SYNC_DEVICE_MARKER_KEY, markerOptions()),
  write: (deviceId) => SecureStore.setItemAsync(SYNC_DEVICE_MARKER_KEY, deviceId, markerOptions()),
}

// Development builds only: the demo household never reaches iCloud. Metro leaves the file out of a release (lib/demo/not-in-release.test.ts).
const demoGuard = typeof __DEV__ !== 'undefined' && __DEV__ ? (require('../../lib/demo/guard') as typeof import('../../lib/demo/guard')) : null

const isDevBuild = (): boolean => typeof __DEV__ !== 'undefined' && __DEV__ === true

/**
 * This device's photo and picture files for the file step (phase 5, lib/sync/files.ts):
 * <documents>/photos, reward-images and recipe-images, the folders the app already keeps
 * them in. Only safe bare names are resolved; the native module checks the path again.
 */
const deviceFiles: SyncFileStore = {
  path: (kind, name) => {
    if (!isSafeSyncFileName(kind, name)) throw new Error('Invalid file name.')
    return new File(new Directory(Paths.document, FILE_FOLDER[kind]), name).uri
  },
  prepare: async (kind) => {
    const dir = new Directory(Paths.document, FILE_FOLDER[kind])
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
  },
  size: async (kind, name) => {
    if (!isSafeSyncFileName(kind, name)) return null
    try {
      const f = new File(new Directory(Paths.document, FILE_FOLDER[kind]), name)
      return f.exists ? f.size : null
    } catch {
      return null
    }
  },
}

/** How much room the photos and videos on this device take (the media folder), or null when that cannot be read. */
export function photosAndVideosBytes(): number | null {
  try {
    const dir = new Directory(Paths.document, FILE_FOLDER.photo)
    return dir.exists ? dir.size : null
  } catch {
    return null
  }
}

/** Include photos and videos (Settings, Household sharing; section 9): on unless turned off on this device. */
export async function getIncludePhotosAndVideos(): Promise<boolean> {
  return includesFiles(await getDb())
}

/** Turn Include photos and videos on or off on this device, then sync, so the change shows at once. */
export async function setIncludePhotosAndVideos(on: boolean): Promise<void> {
  await setIncludeFiles(await getDb(), on)
  void runtime?.syncNow().catch((err: unknown) => logError('sync', err, { op: 'includeFiles' }))
}

/** Files waiting to go up or come down, and files too large to share, for the status. */
export async function sharedFileCounts(): Promise<{ uploading: number; downloading: number; tooLarge: number }> {
  return fileCounts(await getDb())
}

/**
 * One run after a write by voice, while the app is not on the screen (components/commands/voiceSync.ts). iOS may have
 * started the app for the command alone. Then the runtime starts here, with the same checks, and the screen that comes
 * later uses it too. Resolves when the run has ended.
 */
export async function syncAfterVoiceWrite(): Promise<void> {
  await (await startHouseholdSync())?.syncOffScreen()
}

let runtime: SyncRuntime | null = null
let starting: Promise<SyncRuntime | null> | null = null

/** The running runtime, or null: this build has no sync, or the app has not started it yet. */
export function householdSyncRuntime(): SyncRuntime | null {
  return runtime
}

/**
 * Start household sync once, at app start (app/_layout.tsx) or for a write by voice. Resolves null, having
 * done nothing at all, in a build that cannot sync.
 */
export function startHouseholdSync(): Promise<SyncRuntime | null> {
  if (starting) return starting
  starting = (async () => {
    const privateTransport = createCloudKitTransport('private')
    if (!privateTransport) return null
    const db = await getDb()
    const sharing = createCloudKitSharing()
    const rt = createSyncRuntime({
      db,
      transport: (scope) => {
        const t = scope === 'private' ? privateTransport : createCloudKitTransport(scope)
        if (!t) throw new Error(`household sync has no transport for the ${scope} database`)
        return demoGuard ? demoGuard.guardTransport(t, () => demoGuard.isDemoHousehold(db)) : t
      },
      marker: keychainMarker,
      // Version, build number, commit and build time (lib/app-info.ts): any other build installed counts as an update.
      build: appBuildKey(),
      osVersion: String(Platform.Version),
      appState: {
        isActive: () => AppState.currentState === 'active',
        subscribe: (fn) => {
          // 'inactive' (the app switcher, a Face ID or PIN prompt, Control Center) is neither: the timer
          // keeps going, and coming back from it is not a return to the foreground. Only 'active' after
          // the app was in the background (or had not been active yet) is one (#341 N2).
          let away = AppState.currentState !== 'active'
          const sub = AppState.addEventListener('change', (state) => {
            if (state === 'active') {
              if (away) fn(true)
              away = false
            } else if (state === 'background') {
              away = true
              fn(false)
            }
          })
          return () => sub.remove()
        },
      },
      bus: { subscribe },
      emit,
      emitAll,
      isBlocked: appLocksHeld,
      isDimmed: () => presentation.isOverlayActive(),
      // The overlay going away cuts the 5-minute timer short (#330 N3). Subscribed only here, in a build with sync.
      subscribeDimmed: (fn) => presentation.subscribeOverlay(fn),
      onError: (err) => logError('sync', err),
      cloudKitCheck: isDevBuild() ? () => runCloudKitCheck() : undefined,
      sharing: (sharing && demoGuard ? demoGuard.guardSharing(sharing, () => demoGuard.isDemoHousehold(db)) : sharing) ?? undefined,
      files: deviceFiles,
      waitingCommands,
    })
    // An invitation the runtime took (a tapped link) or resolved (a pasted one) opens the join sheet.
    rt.onInvitation((invitation) => (invitation ? householdJoin.offer(invitation) : householdJoin.forget()))
    const refresh = () =>
      rt
        .view()
        .then((v) => householdSyncFlags.set({ available: true, enabled: v.enabled }))
        .catch((err: unknown) => logError('sync', err, { op: 'view' }))
    rt.subscribe(() => void refresh())
    runtime = rt
    householdSyncFlags.set({ available: true, enabled: false })
    await rt.start()
    await refresh()
    return rt
  })().catch((err: unknown) => {
    logError('sync', err, { op: 'start' })
    // A start without a screen must not leave the screen that comes later without sync.
    if (!runtime) starting = null
    return null
  })
  return starting
}

/** Forget the runtime (tests). */
export function resetHouseholdSyncForTests(): void {
  runtime?.stop()
  runtime = null
  starting = null
  householdSyncFlags.reset()
  householdJoin.reset()
}
