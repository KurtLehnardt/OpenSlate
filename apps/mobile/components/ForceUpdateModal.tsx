import React, { useEffect, useState } from 'react'
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  Linking,
  ActivityIndicator,
} from 'react-native'
import Constants from 'expo-constants'
import { supabase } from '../lib/supabase'

/**
 * Non-dismissible modal that blocks app usage when the installed
 * version is below the minimum required version stored in app_config.
 */
export function ForceUpdateModal() {
  const [forceUpdate, setForceUpdate] = useState(false)
  const [minVersion, setMinVersion] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)

  const appVersion =
    Constants.expoConfig?.version ??
    Constants.manifest2?.extra?.expoClient?.version ??
    '1.0.0'

  useEffect(() => {
    checkVersion()
  }, [])

  const checkVersion = async () => {
    try {
      const { data } = await supabase
        .from('app_config')
        .select('value')
        .eq('key', 'min_app_version')
        .single()

      if (data?.value) {
        const required = data.value as string
        setMinVersion(required)
        const needsUpdate = compareVersions(appVersion, required) < 0
        setForceUpdate(needsUpdate)
      }
    } catch {
      // If we can't reach the server, don't block the user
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

  if (checking || !forceUpdate) return null

  return (
    <Modal visible transparent animationType="fade">
      <View style={styles.overlay}>
        <View style={styles.container}>
          <View style={styles.iconContainer}>
            <Text style={styles.icon}>!</Text>
          </View>

          <Text style={styles.title}>Update Required</Text>
          <Text style={styles.message}>
            A new version of Skylite ({minVersion}) is required. Please update to
            continue using the app.
          </Text>
          <Text style={styles.currentVersion}>
            Current version: {appVersion}
          </Text>

          <TouchableOpacity
            style={styles.updateButton}
            onPress={openStore}
            accessibilityLabel="Update now"
            accessibilityRole="button"
          >
            <Text style={styles.updateButtonText}>Update Now</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  )
}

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
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  container: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 32,
    width: '85%',
    maxWidth: 360,
    alignItems: 'center',
  },
  iconContainer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FEF3C7',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  icon: {
    fontSize: 32,
    color: '#F59E0B',
    fontWeight: '700',
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 12,
  },
  message: {
    fontSize: 15,
    color: '#555',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 8,
  },
  currentVersion: {
    fontSize: 13,
    color: '#999',
    marginBottom: 24,
  },
  updateButton: {
    backgroundColor: '#4F46E5',
    paddingHorizontal: 48,
    paddingVertical: 16,
    borderRadius: 12,
    width: '100%',
    alignItems: 'center',
    minHeight: 52,
    justifyContent: 'center',
  },
  updateButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
})
