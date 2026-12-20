import React, { useCallback, useMemo, useState } from 'react'
import { View, Text, Switch, StyleSheet, ScrollView, Alert } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { useAdminGate } from '../../hooks/useAdminGate'
import { getDb } from '../../lib/db/client'
import { isKrogerLabsOn, setKrogerLabs } from '../../lib/grocery/kroger/labs'
import { logError } from '../../lib/logger'
import { requireAdminAccess } from '../../lib/pin-guard'
import { useAppTheme, MIN_TAP_TARGET, type Palette } from '../../theme'

/**
 * Settings > Labs. Experimental features that are off until you turn them on. Today: the Kroger
 * grocery cart. Turning it on changes nothing by itself: the app contacts Kroger only after you
 * connect your own Kroger developer app and tap Search on a shopping list.
 */
export default function LabsSettingsScreen() {
  const { allowed } = useAdminGate('Labs settings')
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const [kroger, setKroger] = useState(false)

  useFocusEffect(
    useCallback(() => {
      let current = true
      getDb()
        .then((d) => isKrogerLabsOn(d))
        .then((v) => current && setKroger(v))
        .catch((err) => logError('labs', err))
      return () => {
        current = false
      }
    }, [])
  )

  const toggle = useCallback(async (next: boolean) => {
    if (!(await requireAdminAccess('Change Labs settings'))) return
    try {
      await setKrogerLabs(await getDb(), next)
      setKroger(next)
    } catch (err) {
      logError('labs', err)
      Alert.alert('Could not save', 'Please try again.')
    }
  }, [])

  if (!allowed) return <View style={styles.container} />

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]}>
      <Text style={styles.notice}>Labs features are experimental. They are off until you turn them on.</Text>
      <View style={styles.section}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.label}>Kroger grocery cart</Text>
            <Text style={styles.hint}>
              Adds a Grocery store screen to More, and a Send to Kroger button on shopping lists. You use your own Kroger developer app.
              When you tap Search on a list, the item names on it, and the store you chose, are sent to Kroger. Your Kroger sign-in
              details stay in the iOS Keychain on this device.
            </Text>
          </View>
          <Switch
            value={kroger}
            onValueChange={toggle}
            trackColor={{ true: accent, false: colors.border }}
            accessibilityLabel="Kroger grocery cart"
            accessibilityHint="Turns the Kroger cart Labs feature on or off"
          />
        </View>
      </View>
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: 20, paddingBottom: 40 },
    notice: { fontSize: 14, color: colors.textSecondary, marginBottom: 12 },
    section: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, marginBottom: 16 },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: MIN_TAP_TARGET, gap: 12 },
    rowText: { flex: 1 },
    label: { fontSize: 16, fontWeight: '500', color: colors.textPrimary },
    hint: { fontSize: 13, color: colors.textSecondary, marginTop: 4 },
  })
