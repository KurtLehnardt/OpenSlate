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
import type { EraseDeps, FlowUi, Gate, GateDeps, RestoreDeps } from '../../lib/backup/flows'
import { restoreFlow } from '../../lib/backup/flows'
import type { ImportResult } from '../../lib/db/backup'
import { hasAdminAccessNow, requireAdminAccess } from '../../lib/pin-guard'
import { hasPinOrUnknown } from '../../lib/pin'
import { logError } from '../../lib/logger'
import { cancelScheduledNotifications } from '../../hooks/useNotificationScheduler'

export const appUi: FlowUi = {
  confirm: (title, message, confirmText) =>
    new Promise((resolve) => {
      Alert.alert(
        title,
        message,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: confirmText, style: 'destructive', onPress: () => resolve(true) },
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

export function appRestoreDeps(currentMember: GateDeps['currentMember']): RestoreDeps {
  return {
    ...appUi,
    currentMember,
    isPinSet: hasPinOrUnknown,
    requestPin: (title) => requireAdminAccess(title),
    hasAdminAccessNow: () => hasAdminAccessNow(),
    getDb,
    pickFile: async () => {
      const picked = await DocumentPicker.getDocumentAsync({
        type: 'application/json',
        copyToCacheDirectory: true,
        multiple: false,
      })
      const asset = picked.canceled ? null : picked.assets?.[0]
      return asset ? { uri: asset.uri, size: asset.size } : null
    },
    readText: (uri) => new File(uri).text(),
    deleteFile: (uri) => void deleteFileQuietly(uri),
    // 'restore' never deletes a photo, even while an erase is pending.
    afterRestore: (d) => sweepOrphanFiles(d, { mode: 'restore' }),
    onError: onError('restore'),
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
    cancelNotifications: cancelScheduledNotifications,
    sweepCaches: eraseLocalFiles,
    onError: onError('erase'),
  }
}

/** The restore interaction with the real dependencies. */
export function runRestoreFlow(currentMember: GateDeps['currentMember'], gate: Gate): Promise<ImportResult | null> {
  return restoreFlow(appRestoreDeps(currentMember), gate)
}
