import { Alert } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { getDb } from '../../lib/db/client'
import { BackupError, MAX_BACKUP_CHARS, importBackup, validateBackup, type BackupCounts } from '../../lib/db/backup'
import { requestPin } from '../../lib/pin-guard'
import { logError } from '../../lib/logger'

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
]

export function describeCounts(counts: BackupCounts): string {
  return COUNT_LABELS.map(([key, label]) => `${counts[key] ?? 0} ${label}`).join('\n')
}

export function errorMessage(err: unknown): string {
  if (err instanceof BackupError) return err.message
  return err instanceof Error ? err.message : String(err)
}

/** Promise-wrapped two-button Alert; resolves true when the destructive button is pressed. */
export function confirmDestructive(title: string, message: string, confirmText: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: confirmText, style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  })
}

function formatExportedAt(iso: string): string {
  const d = new Date(iso)
  return iso && !Number.isNaN(d.getTime()) ? d.toLocaleString() : 'an unknown date'
}

export interface RestoreFlowOptions {
  /**
   * Ask for the parental PIN first (through the root PinPromptHost; opens at
   * once when no PIN is set). False only during onboarding, where there is no
   * household and so no PIN to protect.
   */
  gate: boolean
}

/**
 * The whole "Restore from backup" interaction: PIN gate, document picker
 * (application/json), validation, a confirmation listing what the backup
 * contains, then importBackup. Every failure is shown to the user. Resolves
 * true only when the data was replaced; the caller then refreshes
 * HouseholdContext and routes to the tabs.
 *
 * The PIN comes first so its modal is fully dismissed before the picker and
 * the Alerts are presented.
 */
export async function runRestoreFlow({ gate }: RestoreFlowOptions): Promise<boolean> {
  if (gate && !(await requestPin('Restore from backup'))) return false
  try {
    const picked = await DocumentPicker.getDocumentAsync({
      type: 'application/json',
      copyToCacheDirectory: true,
      multiple: false,
    })
    if (picked.canceled || !picked.assets?.[0]) return false
    const asset = picked.assets[0]
    if (asset.size !== undefined && asset.size > MAX_BACKUP_CHARS) {
      Alert.alert('Cannot restore', 'This file is too large to be an OpenSlate backup.')
      return false
    }
    const text = await new File(asset.uri).text()
    const d = await getDb()
    const { backup, counts } = await validateBackup(d, text)

    const ok = await confirmDestructive(
      'Replace all data on this iPad?',
      `This backup from ${formatExportedAt(backup.exportedAt)} contains:\n\n${describeCounts(counts)}\n\n` +
        'Everything currently on this iPad will be replaced. The parental PIN is not part of a backup and will ' +
        'need to be set again.',
      'Replace'
    )
    if (!ok) return false

    const { secureCleared } = await importBackup(d, backup)
    Alert.alert(
      'Restore complete',
      secureCleared
        ? 'Your data has been restored. Set a parental PIN again in More > Parental PIN.'
        : 'Your data has been restored, but the old parental PIN could not be removed from this iPad. ' +
            'Use "Forgot PIN" in More > Parental PIN to reset it.'
    )
    return true
  } catch (err) {
    if (!(err instanceof BackupError)) logError('backup', err, { op: 'restore' })
    Alert.alert('Cannot restore', errorMessage(err))
    return false
  }
}
