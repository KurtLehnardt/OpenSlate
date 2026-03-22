import React, { useEffect, useState } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Linking,
  Alert,
  ActivityIndicator,
  Platform,
} from 'react-native'
import Constants from 'expo-constants'
import { supabase } from '../../lib/supabase'

export default function AboutScreen() {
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
              { text: 'Update Now', onPress: openStore },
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

  const openStore = () => {
    const storeUrl =
      Platform.OS === 'ios'
        ? 'https://apps.apple.com/app/skylite/id000000000'
        : 'https://play.google.com/store/apps/details?id=com.skylite.app'
    Linking.openURL(storeUrl)
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.screenTitle}>About</Text>

      {/* App Info */}
      <View style={styles.card}>
        <View style={styles.appLogo}>
          <Text style={styles.logoText}>S</Text>
        </View>
        <Text style={styles.appName}>Skylite</Text>
        <Text style={styles.versionText}>Version {appVersion}{buildNumber ? ` (${buildNumber})` : ''}</Text>

        <TouchableOpacity
          style={styles.updateButton}
          onPress={checkForUpdate}
          disabled={checking}
          accessibilityLabel="Check for updates"
          accessibilityRole="button"
        >
          {checking ? (
            <ActivityIndicator size="small" color="#4F46E5" />
          ) : (
            <Text style={styles.updateButtonText}>
              {updateAvailable ? 'Update Required' : 'Check for Updates'}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Links */}
      <View style={styles.linksCard}>
        <TouchableOpacity
          style={styles.linkItem}
          onPress={() => Linking.openURL('https://skylite.app/privacy')}
          accessibilityLabel="Privacy Policy"
          accessibilityRole="link"
        >
          <Text style={styles.linkText}>Privacy Policy</Text>
          <Text style={styles.linkArrow}>{'>'}</Text>
        </TouchableOpacity>

        <View style={styles.linkDivider} />

        <TouchableOpacity
          style={styles.linkItem}
          onPress={() => Linking.openURL('https://skylite.app/terms')}
          accessibilityLabel="Terms of Service"
          accessibilityRole="link"
        >
          <Text style={styles.linkText}>Terms of Service</Text>
          <Text style={styles.linkArrow}>{'>'}</Text>
        </TouchableOpacity>

        <View style={styles.linkDivider} />

        <TouchableOpacity
          style={styles.linkItem}
          onPress={() =>
            Linking.openURL(
              'mailto:support@skylite.app?subject=Bug%20Report%20-%20Skylite%20v' + appVersion
            )
          }
          accessibilityLabel="Report an issue"
          accessibilityRole="link"
        >
          <Text style={styles.linkText}>Report Issue</Text>
          <Text style={styles.linkArrow}>{'>'}</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.footer}>
        Made with care for families everywhere.
      </Text>
    </ScrollView>
  )
}

/**
 * Compare two semver strings. Returns:
 *  -1 if a < b
 *   0 if a == b
 *   1 if a > b
 */
function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  const len = Math.max(pa.length, pb.length)

  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0
    const vb = pb[i] ?? 0
    if (va < vb) return -1
    if (va > vb) return 1
  }
  return 0
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  content: {
    padding: 24,
    alignItems: 'center',
  },
  screenTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: '#111827',
    marginBottom: 24,
    alignSelf: 'flex-start',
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
    backgroundColor: '#4F46E5',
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
    borderColor: '#4F46E5',
    minWidth: 160,
    alignItems: 'center',
  },
  updateButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4F46E5',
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
  },
  linkText: {
    fontSize: 16,
    color: '#111827',
  },
  linkArrow: {
    fontSize: 16,
    color: '#9CA3AF',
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
