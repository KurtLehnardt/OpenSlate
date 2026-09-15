import React, { useCallback } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useOfflineQueue } from '../hooks/useOfflineQueue'
import { useAppTheme, MIN_TAP_TARGET } from '../theme'

/**
 * Surfaces unsynced writes.
 *
 * Without this the offline queue is invisible: a write that the server rejects
 * is retried a few times and then sits in SQLite forever, while the UI has
 * already shown the optimistic result. The user never learns their change did
 * not land. Renders nothing when the queue is clean.
 */
export function OfflineQueueBanner() {
  const { pending, failed, syncing, lastError, hasUnsyncedChanges, retryFailed, discardFailed, syncNow } =
    useOfflineQueue()
  const { colors } = useAppTheme()

  const handleDiscard = useCallback(() => {
    Alert.alert(
      'Discard unsaved changes?',
      `${failed} change${failed === 1 ? '' : 's'} will be permanently lost.`,
      [
        { text: 'Keep', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => void discardFailed() },
      ]
    )
  }, [failed, discardFailed])

  if (!hasUnsyncedChanges) return null

  const hasFailures = failed > 0

  return (
    <View
      style={[
        styles.container,
        hasFailures
          ? { backgroundColor: colors.dangerLight, borderColor: colors.danger }
          : { backgroundColor: colors.warningLight, borderColor: colors.warning },
      ]}
      accessible
      accessibilityRole="alert"
      accessibilityLabel={
        hasFailures
          ? `${failed} change${failed === 1 ? '' : 's'} could not be saved`
          : `${pending} change${pending === 1 ? '' : 's'} waiting to sync`
      }
    >
      <View style={styles.row}>
        {syncing ? (
          <ActivityIndicator size="small" color={colors.warning} />
        ) : (
          <Ionicons
            name={hasFailures ? 'alert-circle' : 'cloud-offline-outline'}
            size={20}
            color={hasFailures ? colors.danger : colors.warning}
          />
        )}
        <View style={styles.text}>
          <Text style={[styles.title, { color: hasFailures ? colors.danger : colors.goldText }]}>
            {hasFailures
              ? `${failed} change${failed === 1 ? '' : 's'} couldn't be saved`
              : `${pending} change${pending === 1 ? '' : 's'} waiting to sync`}
          </Text>
          {hasFailures && lastError ? (
            <Text style={styles.detail} numberOfLines={2}>
              {lastError}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.action}
          onPress={() => void (hasFailures ? retryFailed() : syncNow())}
          disabled={syncing}
          accessibilityRole="button"
          accessibilityLabel={hasFailures ? 'Retry failed changes' : 'Sync now'}
          accessibilityState={{ disabled: syncing, busy: syncing }}
        >
          <Text style={[styles.actionText, { color: hasFailures ? colors.danger : colors.goldText }]}>
            {hasFailures ? 'Retry' : 'Sync now'}
          </Text>
        </TouchableOpacity>

        {hasFailures && (
          <TouchableOpacity
            style={styles.action}
            onPress={handleDiscard}
            accessibilityRole="button"
            accessibilityLabel="Discard failed changes"
          >
            <Text style={[styles.actionText, styles.discardText]}>Discard</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  text: {
    flex: 1,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
  },
  detail: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  action: {
    paddingHorizontal: 10,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  actionText: {
    fontSize: 13,
    fontWeight: '700',
  },
  discardText: {
    color: '#6B7280',
  },
})
