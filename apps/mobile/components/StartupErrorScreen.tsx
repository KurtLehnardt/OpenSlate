import { useState } from 'react'
import { Platform, ScrollView, StyleSheet, TouchableOpacity, useColorScheme, View } from 'react-native'
import { Text } from './ui/Text'
import { startupDetails } from '../lib/startup/details'
import { resolveThemeName, THEMES } from '../theme/themes'

/**
 * Shown when startup stalled (lib/startup/watchdog.ts) or the app's code failed
 * to load or render (components/StartupGuard.tsx). With `updating`, it says the
 * data is being updated instead (a long migration: closing the app then would
 * only start it over). Self-contained on purpose: no theme context, no
 * database, no Expo module, no network. It names the last startup step and
 * copies the startup trace for a bug report.
 */
export function StartupErrorScreen({
  stuckAt,
  overlay = false,
  updating = false,
}: {
  stuckAt: string
  overlay?: boolean
  updating?: boolean
}) {
  // The plain light or dark theme by the device setting: the stored theme is in the database, which may be what failed.
  const colors = THEMES[resolveThemeName('auto', useColorScheme())].palette
  const [copied, setCopied] = useState(false)

  const copy = () => {
    try {
      // React Native's core clipboard (not expo-clipboard): this screen must work when Expo's native modules did not
      // load. Required directly: the `Clipboard` export of 'react-native' warns that it is deprecated.
      const Clipboard = require('react-native/Libraries/Components/Clipboard/Clipboard').default as {
        setString(content: string): void
      }
      Clipboard.setString(startupDetails(stuckAt, `${Platform.OS} ${String(Platform.Version)}`))
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <View style={[styles.container, overlay && StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
      <Text style={[styles.title, { color: colors.textPrimary }]} accessibilityRole="header">
        {updating ? 'Updating your data…' : 'OpenSlate did not finish starting'}
      </Text>
      <Text style={[styles.message, { color: colors.textSecondary }]}>
        {updating
          ? 'OpenSlate is updating the data stored on this device. This can take a few minutes. Keep OpenSlate open: it starts by itself when the update is done.'
          : 'Your data is stored on this device. Close OpenSlate from the app switcher and open it again. If this keeps happening, copy the details below into a bug report.'}
      </Text>
      <ScrollView style={styles.detailScroll}>
        <Text style={[styles.detail, { color: colors.textSecondary }]} selectable>
          {updating ? 'Current step' : 'Last startup step'}: {stuckAt}
        </Text>
      </ScrollView>
      <TouchableOpacity
        style={[styles.button, { backgroundColor: colors.primary }]}
        onPress={copy}
        accessibilityRole="button"
        accessibilityLabel="Copy details"
      >
        <Text style={[styles.buttonText, { color: colors.textOnAccent }]}>{copied ? 'Copied' : 'Copy details'}</Text>
      </TouchableOpacity>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, zIndex: 1000 },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 12, textAlign: 'center' },
  message: { fontSize: 16, lineHeight: 22, textAlign: 'center', maxWidth: 520, marginBottom: 16 },
  detailScroll: { flexGrow: 0, maxHeight: 120, marginBottom: 24 },
  detail: { fontSize: 14, textAlign: 'center' },
  button: { borderRadius: 8, paddingVertical: 14, paddingHorizontal: 24, minWidth: 180, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
})
