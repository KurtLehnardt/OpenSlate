import React, { useCallback, useMemo } from 'react'
import { View, StyleSheet, ScrollView, TouchableOpacity, Alert } from 'react-native'
import { Text } from '../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { useAdminGate } from '../../hooks/useAdminGate'
import { useDeviceMode } from '../../hooks/useDeviceMode'
import { DEVICE_MODES, DEVICE_MODE_CHOICES, DEVICE_MODE_QUESTION, type DeviceMode } from '../../lib/device-mode'
import { logError } from '../../lib/logger'
import { requireAdminAccess } from '../../lib/pin-guard'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * Settings > Display > Shared display (issue #366): whether this device is a
 * shared family display or a personal one. This device only: it is never
 * synced and never in a backup. Behind the admin gate (useAdminGate), and each
 * change re-checks with requireAdminAccess, like the other settings screens.
 */
export default function SharedDisplaySettingsScreen() {
  const { allowed } = useAdminGate('Shared display settings')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { mode, loading, setMode } = useDeviceMode()

  const choose = useCallback(
    async (next: DeviceMode) => {
      if (next === mode) return
      if (!(await requireAdminAccess('Change shared display'))) return
      try {
        await setMode(next)
      } catch (err) {
        logError('shared-display', err)
        Alert.alert('Could not save', 'Please try again.')
      }
    },
    [mode, setMode]
  )

  if (!allowed || loading) return <View style={styles.container} />

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]}>
      <Text style={styles.question} accessibilityRole="header">
        {DEVICE_MODE_QUESTION}
      </Text>
      <View style={styles.section} accessibilityRole="radiogroup">
        {DEVICE_MODES.map((m) => {
          const selected = m === mode
          return (
            <TouchableOpacity
              key={m}
              style={[styles.row, selected && { borderColor: accent, backgroundColor: colors.primaryLight }]}
              onPress={() => void choose(m)}
              accessibilityRole="radio"
              accessibilityLabel={`${DEVICE_MODE_CHOICES[m].label}. ${DEVICE_MODE_CHOICES[m].hint}`}
              accessibilityState={{ selected, checked: selected }}
            >
              <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={22} color={selected ? accent : colors.textTertiary} />
              <View style={styles.rowText}>
                <Text style={styles.label}>{DEVICE_MODE_CHOICES[m].label}</Text>
                <Text style={styles.hint}>{DEVICE_MODE_CHOICES[m].hint}</Text>
              </View>
            </TouchableOpacity>
          )
        })}
      </View>
      <Text style={styles.note}>
        On every device, deleting a list, a task, an event or a recipe asks for the Security PIN when one is set. This
        setting applies to this device only.
      </Text>
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 20, paddingBottom: 40 },
    question: { fontSize: 17, fontWeight: '700', color: colors.textPrimary, marginBottom: 12 },
    section: { gap: 10, marginBottom: 16 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: MIN_TAP_TARGET,
      padding: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    rowText: { flex: 1 },
    label: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 4 },
    note: { fontSize: 13, color: colors.textSecondary },
  })
