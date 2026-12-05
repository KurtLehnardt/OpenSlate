import React, { useState } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Linking,
  Alert,
  ActivityIndicator,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Constants from 'expo-constants'
import { compareVersions } from '@skylite/shared'
import { supabase } from '../../lib/supabase'
import { openAppStore } from '../../components/store-link'
import { useAppTheme } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'

// Web origin from app.config.ts (extra.appUrl). The /privacy and /terms pages
// do not exist on the web app yet; they are pending (T12), so these links
// 404 until then. They used to point at skylite.app, which is not our domain.
const APP_URL =
  (Constants.expoConfig?.extra as { appUrl?: string } | undefined)?.appUrl ??
  process.env.EXPO_PUBLIC_APP_URL ??
  ''

export default function AboutScreen() {
  const { accent, colors } = useAppTheme()
  const contentStyle = useContentStyle('form')
  const appVersion =
    Constants.expoConfig?.version ?? Constants.manifest2?.extra?.expoClient?.version ?? '1.0.0'
  const buildNumber = Constants.expoConfig?.ios?.buildNumber ?? Constants.expoConfig?.android?.versionCode ?? ''
  const [checking, setChecking] = useState(false)
  const [updateAvailable, setUpdateAvailable] = useState(false)

  const checkForUpdate = async () => {
    setChecking(true)
    try {
      const { data } = await supabase
        .from('app_config')
        .select('value')
        .eq('key', 'min_app_version')
        .single()

      if (data?.value) {
        const minVersion = data.value as string
        const needsUpdate = compareVersions(appVersion, minVersion) < 0
        setUpdateAvailable(needsUpdate)

        if (needsUpdate) {
          Alert.alert(
            'Update Available',
            `A new version (${minVersion}) is required. Please update.`,
            [
              { text: 'Later', style: 'cancel' },
              { text: 'Update Now', onPress: () => { openAppStore() } },
            ]
          )
        } else {
          Alert.alert('Up to Date', 'You are running the latest version.')
        }
      } else {
        Alert.alert('Up to Date', 'You are running the latest version.')
      }
    } catch {
      Alert.alert('Error', 'Could not check for updates.')
    } finally {
      setChecking(false)
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={[styles.content, contentStyle]}>
      {/* App Info */}
      <View style={styles.card}>
        <View style={[styles.appLogo, { backgroundColor: accent }]}>
          <Text style={styles.logoText}>S</Text>
        </View>
        <Text style={styles.appName}>OpenSlate</Text>
        <Text style={styles.versionText}>Version {appVersion}{buildNumber ? ` (${buildNumber})` : ''}</Text>

        <TouchableOpacity
          style={[styles.updateButton, { borderColor: accent }]}
          onPress={checkForUpdate}
          disabled={checking}
          accessibilityLabel="Check for updates"
          accessibilityRole="button"
        >
          {checking ? (
            <ActivityIndicator size="small" color={accent} />
          ) : (
            <Text style={[styles.updateButtonText, { color: accent }]}>
              {updateAvailable ? 'Update Required' : 'Check for Updates'}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Links */}
      <View style={styles.linksCard}>
        <TouchableOpacity
          style={styles.linkItem}
          onPress={() => Linking.openURL(`${APP_URL}/privacy`)}
          accessibilityLabel="Privacy Policy"
          accessibilityRole="link"
        >
          <Text style={styles.linkText}>Privacy Policy</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </TouchableOpacity>

        <View style={styles.linkDivider} />

        <TouchableOpacity
          style={styles.linkItem}
          onPress={() => Linking.openURL(`${APP_URL}/terms`)}
          accessibilityLabel="Terms of Service"
          accessibilityRole="link"
        >
          <Text style={styles.linkText}>Terms of Service</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </TouchableOpacity>

        <View style={styles.linkDivider} />

        <TouchableOpacity
          style={styles.linkItem}
          onPress={() =>
            Linking.openURL(
              'mailto:support@skylite.app?subject=Bug%20Report%20-%20OpenSlate%20v' + appVersion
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
  updateButton: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 8,
    borderWidth: 1,
    minWidth: 160,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateButtonText: {
    fontSize: 14,
    fontWeight: '600',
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
