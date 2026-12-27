import React, { useCallback, useMemo } from 'react'
import { View, TouchableOpacity, StyleSheet, Platform } from 'react-native'
import { useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { Text } from '../ui/Text'
import { ToggleRow } from '../ui/ToggleRow'
import { useKeepScreenOn } from '../../hooks/useKeepScreenOn'
import { requireAdminAccess } from '../../lib/pin-guard'
import { guidedAccessGuide } from '../../lib/wall-display/guide'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * Settings > Display > Wall display (issue #180): the "Keep the screen on" switch of this device, and, on iOS, the
 * way to the Guided Access guide. A change asks for admin access, like the screensaver and sleep mode switches.
 */
export function WallDisplaySection() {
  const router = useRouter()
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { on, setOn } = useKeepScreenOn()

  const change = useCallback(
    async (next: boolean) => {
      if (!(await requireAdminAccess('Change wall display settings'))) return
      await setOn(next)
    },
    [setOn]
  )
  const lockTitle = Platform.OS === 'ios' ? guidedAccessGuide(Platform.isPad === true).title : null

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        Wall display
      </Text>
      <View style={styles.card}>
        <View style={styles.toggle}>
          <ToggleRow
            label="Keep the screen on"
            hint="This device does not lock by itself while OpenSlate is open, so keep it plugged in. Sleep mode still darkens it at night. Off: normal Auto-Lock, unless the screensaver is on."
            value={on}
            onValueChange={(next) => void change(next)}
          />
        </View>
        {lockTitle ? (
          <TouchableOpacity
            style={styles.link}
            onPress={() => router.push('/settings/guided-access' as never)}
            accessibilityRole="button"
            accessibilityLabel={lockTitle}
            accessibilityHint="Steps for Guided Access"
          >
            <View style={styles.linkText}>
              <Text style={styles.linkLabel}>{lockTitle}</Text>
              <Text style={styles.linkHint}>Steps for Guided Access</Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textDisabled}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  )
}

// The card and row look of SettingsMenuSection, which holds no switches.
const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    section: { marginBottom: 20 },
    sectionTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 8,
      marginLeft: 4,
    },
    card: { backgroundColor: colors.surface, borderRadius: 12, overflow: 'hidden' },
    toggle: { paddingHorizontal: 16, paddingVertical: 14 },
    link: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: MIN_TAP_TARGET,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderTopWidth: 1,
      borderTopColor: colors.borderLight,
    },
    linkText: { flex: 1 },
    linkLabel: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    linkHint: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
  })
