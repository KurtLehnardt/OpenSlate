import React, { useMemo } from 'react'
import { useRouter } from 'expo-router'
import { View, TouchableOpacity, StyleSheet, ScrollView, Linking } from 'react-native'
import { Text } from '../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useAppTheme, type Palette } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'
import { useHouseholdSyncFlags } from '../../hooks/useHouseholdSyncFlags'
import { getAppVersionInfo } from '../../lib/app-info'
import { PRIVACY_URL } from '../../lib/constants'

export default function AboutScreen() {
  const router = useRouter()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const contentStyle = useContentStyle('form')
  const sharingInBuild = useHouseholdSyncFlags().available
  const { version: appVersion, build: buildNumber, sha, builtAt } = getAppVersionInfo()

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]}>
      {/* App Info */}
      <View style={styles.card}>
        <View style={[styles.appLogo, { backgroundColor: accent }]}>
          <Text style={[styles.logoText, { color: colors.textOnAccent }]}>S</Text>
        </View>
        <Text style={styles.appName}>OpenSlate</Text>
        <Text style={styles.versionText}>Version {appVersion}{buildNumber ? ` (${buildNumber})` : ''}</Text>
        {/* Only a build made by scripts/ios-device-install.sh has these (app.config.ts, buildIdentity). */}
        {sha || builtAt ? (
          <Text style={styles.buildText} selectable>
            {[sha ? `Commit ${sha}` : '', builtAt ? `built ${builtAt}` : ''].filter(Boolean).join(', ')}
          </Text>
        ) : null}

        <Text style={styles.localNote}>
          {sharingInBuild
            ? 'Everything is stored on this device, and in your own iCloud if you turn on Household sharing. There is no OpenSlate account.'
            : 'Everything is stored on this device. There is no OpenSlate account.'}{' '}
          Sign in with Kroger (Labs) passes through OpenSlate's token server.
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
          onPress={() => router.push('/settings/report-issue')}
          accessibilityLabel="Report an issue"
          accessibilityRole="button"
        >
          <Text style={styles.linkText}>Report an issue</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </TouchableOpacity>
      </View>

      <Text style={styles.footer}>
        Made with care for families everywhere.
      </Text>
    </ScrollView>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  // Side padding comes from useContentStyle.
  content: {
    paddingVertical: 24,
    alignItems: 'center',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    width: '100%',
    marginBottom: 16,
    shadowColor: colors.black,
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
    color: colors.textOnAccent,
  },
  appName: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  versionText: {
    fontSize: 14,
    color: colors.textSecondary,
    marginBottom: 16,
  },
  // Sits under the version, so it takes the version's bottom margin.
  buildText: {
    fontSize: 13,
    color: colors.textTertiary,
    marginTop: -12,
    marginBottom: 16,
  },
  localNote: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  linksCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    width: '100%',
    marginBottom: 24,
    shadowColor: colors.black,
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
    color: colors.textPrimary,
  },
  linkDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginHorizontal: 16,
  },
  footer: {
    fontSize: 13,
    color: colors.textTertiary,
    textAlign: 'center',
  },
})
