/**
 * The real platform pieces for lib/backup/flows (React Native Alert,
 * expo-document-picker, expo-file-system, the PIN gate with its unlock window).
 */
import { Alert } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { getDb } from '../../lib/db/client'
import { deleteFileQuietly } from '../../lib/backup/cache-files'
import { eraseLocalFiles } from '../../lib/backup/erase-files'
import { sweepOrphanFiles } from '../../lib/backup/orphan-files'
import { ARCHIVE_MIME_TYPE } from '../../lib/backup/archive'
import { appBackupPaths, expoBackupIo, yieldToUi } from '../../lib/backup/expo-io'
import type { ArchiveDeps, EraseDeps, FlowUi, Gate, GateDeps, RestoreDeps } from '../../lib/backup/flows'
import { restoreFlow } from '../../lib/backup/flows'
import type { ImportResult } from '../../lib/db/backup'
import { hasAdminAccessNow, requireAdminAccess } from '../../lib/pin-guard'
import { hasPinOrUnknown } from '../../lib/pin'
import { logError } from '../../lib/logger'
import { eraseSharedItems } from '../../lib/share/inbox'
import { eraseWidgetFile } from '../../lib/widgets/run'
import { getIcsRefresher } from '../external-calendar/icsRuntime'
import { waitingCommands } from '../commands/commandRuntime'
import { householdSyncFlags } from '../sync/syncStore'
import { cancelScheduledNotifications } from '../../hooks/useNotificationScheduler'

export const appUi: FlowUi = {
  confirm: (title, message, confirmText, style = 'destructive') =>
    new Promise((resolve) => {
      Alert.alert(
        title,
        message,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: confirmText, style, onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      )
    }),
  alert: (title, message) =>
    new Promise((resolve) => {
      Alert.alert(title, message, [{ text: 'OK', onPress: () => resolve() }], {
        cancelable: true,
        onDismiss: () => resolve(),
      })
    }),
}

const onError = (op: string) => (err: unknown) => logError('backup', err, { op })

/** File access for backups with photos (tar archives, lib/backup/archive). */
export function appArchiveDeps(): ArchiveDeps {
  return { io: expoBackupIo, paths: appBackupPaths(), tick: yieldToUi }
}

/**
 * What the restore picker offers: plain JSON backups and backups with photos.
 * On iOS the picker maps each mime type to a UTType: application/json is
 * public.json, and application/x-tar is the system type public.tar-archive
 * (the .tar extension), so no type has to be declared in Info.plist.
 */
export const RESTORE_PICKER_TYPES = ['application/json', ARCHIVE_MIME_TYPE]

export function appRestoreDeps(currentMember: GateDeps['currentMember']): RestoreDeps {
  return {
    ...appUi,
    currentMember,
    isPinSet: hasPinOrUnknown,
    requestPin: (title) => requireAdminAccess(title),
    hasAdminAccessNow: () => hasAdminAccessNow(),
    getDb,
    waiting: waitingCommands,
    pickFile: async () => {
      const picked = await DocumentPicker.getDocumentAsync({
        type: RESTORE_PICKER_TYPES,
        copyToCacheDirectory: true,
        multiple: false,
      })
      const asset = picked.canceled ? null : picked.assets?.[0]
      return asset ? { uri: asset.uri, size: asset.size } : null
    },
    readText: (uri) => new File(uri).text(),
    deleteFile: (uri) => void deleteFileQuietly(uri),
    // 'restore' never deletes a photo, even while an erase is pending.
    afterRestore: async (d) => {
      // A restored subscription has no saved copy on this device (the copy is never in a backup): start downloading them now.
      void getIcsRefresher().refreshStale().catch(() => undefined)
      return sweepOrphanFiles(d, { mode: 'restore' })
    },
    onError: onError('restore'),
    archive: appArchiveDeps(),
    // Only a build with household sync reads sync.enabled before the PIN.
    isSyncAvailable: () => householdSyncFlags.get().available,
  }
}

export function appEraseDeps(currentMember: GateDeps['currentMember']): EraseDeps {
  return {
    ...appUi,
    currentMember,
    isPinSet: hasPinOrUnknown,
    requestPin: (title) => requireAdminAccess(title),
    hasAdminAccessNow: () => hasAdminAccessNow(),
    getDb,
    waiting: waitingCommands,
    cancelNotifications: cancelScheduledNotifications,
    sweepCaches: eraseLocalFiles,
    deleteWidgetFile: eraseWidgetFile,
    deleteSharedItems: eraseSharedItems,
    onError: onError('erase'),
  }
}

/** The restore interaction with the real dependencies. */
export function runRestoreFlow(currentMember: GateDeps['currentMember'], gate: Gate): Promise<ImportResult | null> {
  return restoreFlow(appRestoreDeps(currentMember), gate)
}
