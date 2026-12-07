import React from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Linking } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Constants from 'expo-constants'
import { useAppTheme } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { PRIVACY_URL, SUPPORT_EMAIL } from '../../lib/constants'

export default function AboutScreen() {
  const { accent, colors } = useAppTheme()
  const contentStyle = useContentStyle('form')
  const appVersion =
    Constants.expoConfig?.version ?? Constants.manifest2?.extra?.expoClient?.version ?? '1.0.0'
  const buildNumber = Constants.expoConfig?.ios?.buildNumber ?? Constants.expoConfig?.android?.versionCode ?? ''

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]}>
      {/* App Info */}
      <View style={styles.card}>
        <View style={[styles.appLogo, { backgroundColor: accent }]}>
          <Text style={[styles.logoText, { color: colors.textOnAccent }]}>S</Text>
        </View>
        <Text style={styles.appName}>OpenSlate</Text>
        <Text style={styles.versionText}>Version {appVersion}{buildNumber ? ` (${buildNumber})` : ''}</Text>

        <Text style={styles.localNote}>
          Everything is stored on this device. No account, no cloud.
        </Text>
      </View>

      {/* Links */}
      <View style={styles.linksCard}>
        <TouchableOpacity
          style={styles.linkItem}
          onPress={() => Linking.openURL(PRIVACY_URL)}
          accessibilityLabel="Privacy Policy"
          accessibilityRole="link"
        >
          <Text style={styles.linkText}>Privacy Policy</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </TouchableOpacity>

        <View style={styles.linkDivider} />

        <TouchableOpacity
          style={styles.linkItem}
          onPress={() =>
            Linking.openURL(
              `mailto:${SUPPORT_EMAIL}?subject=Bug%20Report%20-%20OpenSlate%20v${appVersion}`
            )
          }
          accessibilityLabel="Report an issue"
          accessibilityRole="link"
        >
          <Text style={styles.linkText}>Report Issue</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </TouchableOpacity>
      </View>

      <Text style={styles.footer}>
        Made with care for families everywhere.
      </Text>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  // Side padding comes from useContentStyle.
  content: {
    paddingVertical: 24,
    alignItems: 'center',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    width: '100%',
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },
  appLogo: {
    width: 64,
    height: 64,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  logoText: {
    fontSize: 28,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  appName: {
    fontSize: 22,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 4,
  },
  versionText: {
    fontSize: 14,
    color: '#6B7280',
    marginBottom: 16,
  },
  localNote: {
    fontSize: 14,
    color: '#6B7280',
    textAlign: 'center',
  },
  linksCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    width: '100%',
    marginBottom: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },
  linkItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    minHeight: 44,
  },
  linkText: {
    fontSize: 16,
    color: '#111827',
  },
  linkDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: '#E5E7EB',
    marginHorizontal: 16,
  },
  footer: {
    fontSize: 13,
    color: '#9CA3AF',
    textAlign: 'center',
  },
})
