import React, { useMemo } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { Text } from '../ui/Text'
import type { ImportProgress } from '../../hooks/usePhotoImport'
import { importProgressLabel } from '../../lib/photo-import'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

/** Inline progress for a running import, with Cancel. Not a Modal: the system picker and alerts need the screen. */
export function ImportProgressBar({ progress, onCancel }: { progress: ImportProgress; onCancel: () => void }) {
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const label = progress.cancelling ? 'Stopping...' : importProgressLabel(progress.done, progress.total)
  const fraction = progress.total > 0 ? Math.min(1, progress.done / progress.total) : 0
  return (
    <View style={styles.box} accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: progress.total, now: progress.done }}>
      <View style={styles.row}>
        <Text style={styles.label}>{label}</Text>
        <TouchableOpacity
          style={styles.cancel}
          onPress={onCancel}
          disabled={progress.cancelling}
          accessibilityRole="button"
          accessibilityLabel="Cancel adding photos"
          accessibilityState={{ disabled: progress.cancelling }}
        >
          <Text style={[styles.cancelText, { color: progress.cancelling ? colors.textDisabled : accent }]}>Cancel</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(fraction * 100)}%`, backgroundColor: accent }]} />
      </View>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    box: { backgroundColor: colors.surface, borderRadius: 12, paddingHorizontal: 14, paddingTop: 6, paddingBottom: 12, marginBottom: 12 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    label: { color: colors.textPrimary, fontSize: 15, fontWeight: '600' },
    cancel: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, justifyContent: 'center', alignItems: 'flex-end' },
    cancelText: { fontSize: 16, fontWeight: '600' },
    track: { height: 6, borderRadius: 3, backgroundColor: colors.surfaceSecondary, overflow: 'hidden' },
    fill: { height: 6, borderRadius: 3 },
  })
