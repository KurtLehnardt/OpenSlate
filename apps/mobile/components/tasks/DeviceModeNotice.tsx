import React, { useEffect, useMemo } from 'react'
import { AccessibilityInfo, Platform, View, TouchableOpacity, StyleSheet } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { deviceModeNoticeText, type DeviceMode } from '../../lib/device-mode'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

interface DeviceModeNoticeProps {
  mode: DeviceMode
  isPad: boolean
  /** Opens Settings > Shared display (behind the PIN). */
  onChange: () => void
  /** "OK": keeps the mode and never shows the notice again. */
  onAcknowledge: () => void
}

/**
 * The one-time notice for an install that existed before the shared display
 * setting (issue #366): it got the default for its kind (an iPad is a shared
 * display, an iPhone is personal), and this says so and offers to change it.
 * It is announced when it appears (VoiceOver; Android's live region speaks
 * it), so whoever is at the screen hears that the completion rule changed.
 */
export function DeviceModeNotice({ mode, isPad, onChange, onAcknowledge }: DeviceModeNoticeProps) {
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const text = deviceModeNoticeText(mode, isPad)
  useEffect(() => {
    if (Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(text)
  }, [text])
  return (
    <View style={styles.banner} accessibilityRole="summary" accessibilityLiveRegion="polite" testID="device-mode-notice">
      <Ionicons name={mode === 'shared' ? 'people-outline' : 'person-outline'} size={22} color={colors.textPrimary} />
      <Text style={styles.text}>{text}</Text>
      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.action}
          onPress={onChange}
          accessibilityRole="button"
          accessibilityLabel="Change shared display setting"
        >
          <Text style={[styles.actionText, { color: accent }]}>Change</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.action}
          onPress={onAcknowledge}
          accessibilityRole="button"
          accessibilityLabel="OK, keep this setting"
        >
          <Text style={[styles.actionText, { color: colors.textPrimary }]}>OK</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    banner: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: colors.primaryLight,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    text: { flex: 1, minWidth: 220, fontSize: 15, color: colors.textPrimary },
    actions: { flexDirection: 'row', gap: 4 },
    action: { minHeight: MIN_TAP_TARGET, minWidth: MIN_TAP_TARGET, paddingHorizontal: 10, justifyContent: 'center', alignItems: 'center' },
    actionText: { fontSize: 15, fontWeight: '700' },
  })
