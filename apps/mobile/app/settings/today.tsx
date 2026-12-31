import React, { useMemo } from 'react'
import { Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { Text } from '../../components/ui/Text'
import { ToggleRow } from '../../components/ui/ToggleRow'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { TODAY_TILES } from '../../components/today/TodayTiles'
import { isPadDevice } from '../../hooks/useDeviceMode'
import { useSetTodayDevice, useSetTodayTile, useTodaySettings, useTodayTiles } from '../../hooks/useTodaySettings'
import { tileOn, todayOffered } from '../../lib/today/settings'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

/**
 * Settings > Display > Today screen (docs/specs/today-screen.md 6). Like Appearance it asks for no PIN: nothing here
 * deletes or reveals anything new. The row that leads here is not there on Android, but a link can open it anywhere.
 */
export default function TodaySettingsScreen() {
  const router = useRouter()
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const { show, start, goBack } = useTodaySettings()
  const setDevice = useSetTodayDevice()
  const offered = todayOffered(Platform.OS)
  const tiles = useTodayTiles(offered) ?? {}
  const setTile = useSetTodayTile()

  if (!offered) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
        <Text style={styles.note}>The Today screen is not available on this device yet.</Text>
      </ScrollView>
    )
  }
  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        On this device
      </Text>
      <View style={styles.card}>
        <ToggleRow
          label="Show Today"
          hint={isPadDevice() ? 'The first tab. The other tabs stay where they are.' : 'The first tab. More becomes a button on Today.'}
          value={show}
          onValueChange={(next) => void setDevice({ show: next })}
        />
        {show ? (
          <>
            <ToggleRow label="Open the app on Today" value={start} onValueChange={(next) => void setDevice({ start: next })} />
            <ToggleRow
              label="Go back to Today"
              hint="When the screensaver or sleep mode has been on for 5 minutes."
              value={goBack}
              onValueChange={(next) => void setDevice({ goBack: next })}
            />
          </>
        ) : null}
        <TouchableOpacity
          style={styles.link}
          onPress={() => router.push('/settings/screensaver' as never)}
          accessibilityRole="button"
          accessibilityLabel="Today on the screensaver"
          accessibilityHint="Opens the screensaver settings"
        >
          <Text style={styles.linkLabel}>Today on the screensaver</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textDisabled} accessibilityElementsHidden importantForAccessibility="no" />
        </TouchableOpacity>
      </View>
      <Text style={styles.note}>
        Today shows the calendars that are turned on for this device: to keep a calendar off this display, turn it
        off in Settings, Calendars.
      </Text>
      <Text style={[styles.sectionTitle, styles.nextSection]} accessibilityRole="header">
        What Today shows
      </Text>
      <View style={styles.card}>
        {TODAY_TILES.map(({ name, label }) => (
          <ToggleRow key={name} label={label} value={tileOn(tiles, name)} onValueChange={(on) => void setTile(name, on)} />
        ))}
      </View>
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 20 },
    sectionTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 8,
      marginLeft: 4,
    },
    nextSection: { marginTop: 24 },
    card: { backgroundColor: colors.surface, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10 },
    // As a ToggleRow, but it leads to another screen.
    link: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: MIN_TAP_TARGET },
    linkLabel: { flex: 1, fontSize: 15, color: colors.textPrimary },
    note: { fontSize: 13, color: colors.textSecondary, marginTop: 8, marginHorizontal: 4 },
  })
