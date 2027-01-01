import React, { useMemo } from 'react'
import { Alert, Linking, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { HeldCommandList } from '../../components/commands/HeldCommands'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { Text } from '../../components/ui/Text'
import { ToggleRow } from '../../components/ui/ToggleRow'
import { useOutLoud } from '../../hooks/useOutLoud'
import { OWN_SHORTCUT_STEPS, siriAvailable, SIRI_PHRASES, siriPhrasesUncertain } from '../../lib/settings/siri'
import { MIN_TAP_TARGET, useAppTheme, type Palette } from '../../theme'

/**
 * Settings > Tasks & meals > Siri (issue #560): what to say, the way to the Shortcuts app, what a HomePod needs, and what
 * was said and still needs a person. The page asks for no PIN, like the card on Lists that shows the same commands. Only the
 * switch for what a locked device may say does (issue #562). The row that leads here is shown from iOS 17 on, but a link can
 * open it anywhere.
 */
export default function SiriSettingsScreen() {
  const { colors, accent } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const outLoud = useOutLoud()
  const ownShortcut = siriPhrasesUncertain(Platform.Version)

  const openShortcuts = () => {
    Linking.openURL('shortcuts://').catch(() => Alert.alert('Could not open Shortcuts'))
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={[contentStyle, styles.content]}>
      {siriAvailable(Platform.OS, Platform.Version) ? (
        <>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            Say to Siri
          </Text>
          {ownShortcut ? (
            <View style={[styles.card, styles.ownShortcut]}>
              <Text style={styles.body}>Siri may not know the phrases below. Make a shortcut of your own instead:</Text>
              {OWN_SHORTCUT_STEPS.map((step, index) => (
                <Text key={step} style={styles.body}>{`${index + 1}. ${step}`}</Text>
              ))}
            </View>
          ) : null}
          <View style={styles.card}>
            {SIRI_PHRASES.map(({ title, phrases }) => (
              <View key={title} style={styles.group}>
                <Text style={styles.label}>{title}</Text>
                {phrases.map((phrase) => (
                  <Text key={phrase} style={styles.phrase}>{`“${phrase}”`}</Text>
                ))}
              </View>
            ))}
            <Text style={styles.hint}>To add, Siri then asks what.</Text>
          </View>

          <View style={[styles.card, styles.switchCard]}>
            <ToggleRow
              label="Say calendar and meals out loud"
              hint="Also while locked, and on a HomePod."
              value={outLoud.on === true}
              onValueChange={(on) => void outLoud.change(on)}
              disabled={outLoud.on === undefined}
            />
          </View>
          <TouchableOpacity style={styles.button} onPress={openShortcuts} accessibilityRole="button" accessibilityLabel="Open Shortcuts">
            <Text style={[styles.buttonText, { color: accent }]}>Open Shortcuts</Text>
          </TouchableOpacity>
          {ownShortcut ? null : <Text style={styles.note}>There you can give an action a shorter name of your own.</Text>}

          <Text style={[styles.sectionTitle, styles.nextSection]} accessibilityRole="header">
            HomePod
          </Text>
          <View style={styles.card}>
            <Text style={styles.body}>
              HomePod uses your iPad or iPhone, which needs OpenSlate and the same Wi-Fi. Set My Location to it: Settings &gt; your name &gt; Find My &gt; My Location.
            </Text>
            <Text style={styles.body}>In the Home app, turn on Recognize My Voice and Personal Content (or Personal Requests).</Text>
          </View>

          <Text style={[styles.sectionTitle, styles.nextSection]} accessibilityRole="header">
            Waiting from Siri
          </Text>
          <HeldCommandList />
        </>
      ) : (
        <Text style={styles.note}>Siri is not available on this device.</Text>
      )}
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    // Side padding comes from useContentStyle.
    content: { paddingVertical: 20, paddingBottom: 40 },
    sectionTitle: { fontSize: 13, fontWeight: '600', color: colors.textSecondary, textTransform: 'uppercase', marginBottom: 8 },
    nextSection: { marginTop: 24 },
    card: { backgroundColor: colors.surface, borderRadius: 12, padding: 16, gap: 12 },
    switchCard: { marginTop: 12, paddingVertical: 8 },
    ownShortcut: { marginBottom: 12 },
    group: { gap: 4 },
    label: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    phrase: { fontSize: 16, color: colors.textPrimary },
    body: { fontSize: 16, color: colors.textPrimary },
    hint: { fontSize: 13, color: colors.textSecondary },
    note: { fontSize: 13, color: colors.textSecondary, marginTop: 8 },
    button: {
      backgroundColor: colors.surface,
      borderRadius: 12,
      minHeight: MIN_TAP_TARGET,
      justifyContent: 'center',
      alignItems: 'center',
      marginTop: 12,
    },
    buttonText: { fontSize: 16, fontWeight: '600' },
  })
