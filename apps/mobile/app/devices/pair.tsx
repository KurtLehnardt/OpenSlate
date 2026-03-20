import React, { useState } from 'react'
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native'
import { useRouter } from 'expo-router'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { supabase } from '../../lib/supabase'
import { useHousehold } from '../../contexts/HouseholdContext'

type PairMode = 'scan' | 'manual'

export default function PairDeviceScreen() {
  const router = useRouter()
  const { household } = useHousehold()
  const [mode, setMode] = useState<PairMode>('scan')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [scanned, setScanned] = useState(false)
  const [cameraPermission, requestCameraPermission] = useCameraPermissions()

  const handlePair = async (pairingCode: string) => {
    if (!household || !pairingCode.trim()) return

    setLoading(true)
    try {
      const { data, error } = await supabase.functions.invoke('pair-device', {
        body: {
          code: pairingCode.trim(),
          householdId: household.id,
        },
      })

      if (error || !data?.success) {
        Alert.alert('Pairing Failed', data?.error || 'Could not pair device. Check the code and try again.')
        setScanned(false)
      } else {
        Alert.alert('Success', 'Device paired successfully!', [
          { text: 'OK', onPress: () => router.back() },
        ])
      }
    } catch {
      Alert.alert('Error', 'An unexpected error occurred. Please try again.')
      setScanned(false)
    } finally {
      setLoading(false)
    }
  }

  const handleBarCodeScanned = ({ data }: { data: string }) => {
    if (scanned) return
    setScanned(true)

    // Extract pairing code from QR data
    // QR may contain a URL like skylite://pair?code=XXXXXX or just the code
    let pairingCode = data
    try {
      const url = new URL(data)
      const codeParam = url.searchParams.get('code')
      if (codeParam) pairingCode = codeParam
    } catch {
      // Not a URL — use raw data as the pairing code
    }

    handlePair(pairingCode)
  }

  const renderScanMode = () => {
    if (!cameraPermission?.granted) {
      return (
        <View style={styles.permissionContainer}>
          <Text style={styles.permissionText}>
            Camera permission is required to scan QR codes
          </Text>
          <TouchableOpacity
            style={styles.permissionButton}
            onPress={requestCameraPermission}
            accessibilityLabel="Grant camera permission"
            accessibilityRole="button"
          >
            <Text style={styles.permissionButtonText}>Grant Permission</Text>
          </TouchableOpacity>
        </View>
      )
    }

    return (
      <View style={styles.scannerContainer}>
        <CameraView
          style={styles.camera}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
        />
        <View style={styles.scanOverlay}>
          <View style={styles.scanFrame} />
        </View>
        <Text style={styles.scanHint}>
          Point your camera at the QR code on the device
        </Text>
      </View>
    )
  }

  const renderManualMode = () => (
    <View style={styles.manualContainer}>
      <Text style={styles.manualTitle}>Enter Pairing Code</Text>
      <Text style={styles.manualSubtitle}>
        Enter the 6-digit code shown on the device screen
      </Text>

      <TextInput
        style={styles.codeInput}
        value={code}
        onChangeText={(text) => setCode(text.replace(/[^A-Za-z0-9]/g, '').toUpperCase())}
        placeholder="XXXXXX"
        maxLength={6}
        autoCapitalize="characters"
        autoCorrect={false}
        autoFocus
        accessibilityLabel="6-digit pairing code"
      />

      <TouchableOpacity
        style={[styles.submitButton, (code.length < 6 || loading) && styles.disabled]}
        onPress={() => handlePair(code)}
        disabled={code.length < 6 || loading}
        accessibilityLabel="Submit pairing code"
        accessibilityRole="button"
      >
        {loading ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.submitButtonText}>Pair Device</Text>
        )}
      </TouchableOpacity>
    </View>
  )

  return (
    <View style={styles.container}>
      {/* Tab bar to switch modes */}
      <View style={styles.tabBar}>
        <TouchableOpacity
          style={[styles.tab, mode === 'scan' && styles.activeTab]}
          onPress={() => { setMode('scan'); setScanned(false) }}
          accessibilityLabel="Scan QR code mode"
          accessibilityRole="tab"
          accessibilityState={{ selected: mode === 'scan' }}
        >
          <Text style={[styles.tabText, mode === 'scan' && styles.activeTabText]}>
            Scan QR
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, mode === 'manual' && styles.activeTab]}
          onPress={() => setMode('manual')}
          accessibilityLabel="Enter code manually mode"
          accessibilityRole="tab"
          accessibilityState={{ selected: mode === 'manual' }}
        >
          <Text style={[styles.tabText, mode === 'manual' && styles.activeTabText]}>
            Enter Code
          </Text>
        </TouchableOpacity>
      </View>

      {mode === 'scan' ? renderScanMode() : renderManualMode()}

      {loading && mode === 'scan' && (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="large" color="#4F46E5" />
          <Text style={styles.loadingText}>Pairing...</Text>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    marginHorizontal: 20,
    marginTop: 16,
    borderRadius: 12,
    padding: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  activeTab: {
    backgroundColor: '#4F46E5',
  },
  tabText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#666',
  },
  activeTabText: {
    color: '#fff',
  },
  // Scanner mode
  scannerContainer: {
    flex: 1,
    marginTop: 20,
    alignItems: 'center',
  },
  camera: {
    width: '100%',
    flex: 1,
  },
  scanOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scanFrame: {
    width: 240,
    height: 240,
    borderWidth: 3,
    borderColor: '#4F46E5',
    borderRadius: 24,
    backgroundColor: 'transparent',
  },
  scanHint: {
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
    padding: 20,
  },
  // Permission
  permissionContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 40,
  },
  permissionText: {
    fontSize: 16,
    color: '#333',
    textAlign: 'center',
    marginBottom: 20,
  },
  permissionButton: {
    backgroundColor: '#4F46E5',
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 12,
    minHeight: 48,
    justifyContent: 'center',
  },
  permissionButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  // Manual mode
  manualContainer: {
    flex: 1,
    padding: 20,
    paddingTop: 40,
    alignItems: 'center',
  },
  manualTitle: {
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 8,
  },
  manualSubtitle: {
    fontSize: 14,
    color: '#888',
    textAlign: 'center',
    marginBottom: 32,
  },
  codeInput: {
    borderWidth: 2,
    borderColor: '#ddd',
    borderRadius: 12,
    padding: 16,
    fontSize: 28,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 8,
    width: '80%',
    maxWidth: 280,
    marginBottom: 24,
    minHeight: 60,
  },
  submitButton: {
    backgroundColor: '#4F46E5',
    paddingHorizontal: 48,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    minHeight: 52,
    justifyContent: 'center',
  },
  submitButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.5,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(255,255,255,0.9)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
    color: '#4F46E5',
    fontWeight: '600',
  },
})
