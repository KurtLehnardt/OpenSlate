import React, { useEffect, useState } from 'react'
import { Modal, View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Constants from 'expo-constants'
import { compareVersions } from '@skylite/shared'
import { supabase } from '../lib/supabase'
import { openAppStore } from './store-link'
import { useAppTheme } from '../theme'

/**
 * Blocks app usage when the installed version is below the minimum required
 * version stored in app_config.
 *
 * Deliberately NOT a hard lock. It previously had no `onRequestClose` and no
 * way out, so an iOS user who tripped the gate was stranded on a modal whose
 * only button led to a placeholder store URL that 404s. Until real store
 * listings exist, the gate stays insistent but escapable.
 */
export function ForceUpdateModal() {
  const [forceUpdate, setForceUpdate] = useState(false)
  const [minVersion, setMinVersion] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)
  const [dismissed, setDismissed] = useState(false)
  const { accent, colors } = useAppTheme()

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

  if (checking || !forceUpdate || dismissed) return null

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={() => setDismissed(true)}
    >
      <View style={styles.overlay}>
        <View style={styles.container}>
          <View style={styles.iconContainer}>
            <Ionicons name="warning" size={32} color={colors.warning} />
          </View>

          <Text style={styles.title}>Update Required</Text>
          <Text style={styles.message}>
            A new version of OpenSlate ({minVersion}) is required. Please update to
            continue using the app.
          </Text>
          <Text style={styles.currentVersion}>
            Current version: {appVersion}
          </Text>

          <TouchableOpacity
            style={[styles.updateButton, { backgroundColor: accent }]}
            onPress={openAppStore}
            accessibilityLabel="Update now"
            accessibilityRole="button"
          >
            <Text style={styles.updateButtonText}>Update Now</Text>
          </TouchableOpacity>

          {/* Escape hatch — see the note on the component. */}
          <TouchableOpacity
            style={styles.dismissButton}
            onPress={() => setDismissed(true)}
            accessibilityLabel="Continue without updating"
            accessibilityRole="button"
          >
            <Text style={styles.dismissButtonText}>Continue Anyway</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  )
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
  dismissButton: {
    marginTop: 12,
    paddingHorizontal: 24,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissButtonText: {
    color: '#6B7280',
    fontSize: 15,
  },
})
