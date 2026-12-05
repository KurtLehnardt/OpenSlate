import * as SecureStore from 'expo-secure-store'

const BIOMETRIC_ENABLED_KEY = 'skylite_biometric_enabled'

/**
 * Check if biometric authentication is available on this device.
 */
export async function isBiometricAvailable(): Promise<boolean> {
  try {
    const LocalAuth = await import('expo-local-authentication')
    const hasHardware = await LocalAuth.hasHardwareAsync()
    const isEnrolled = await LocalAuth.isEnrolledAsync()
    return hasHardware && isEnrolled
  } catch {
    return false
  }
}

/**
 * Check if user has enabled biometric unlock.
 */
export async function isBiometricEnabled(): Promise<boolean> {
  const value = await SecureStore.getItemAsync(BIOMETRIC_ENABLED_KEY)
  return value === 'true'
}

/**
 * Enable or disable biometric unlock.
 */
export async function setBiometricEnabled(enabled: boolean): Promise<void> {
  await SecureStore.setItemAsync(BIOMETRIC_ENABLED_KEY, enabled ? 'true' : 'false')
}

/**
 * Prompt for biometric authentication.
 * Returns true if authenticated, false if cancelled or failed.
 */
export async function authenticateWithBiometric(): Promise<boolean> {
  try {
    const LocalAuth = await import('expo-local-authentication')
    const result = await LocalAuth.authenticateAsync({
      promptMessage: 'Unlock OpenSlate',
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    })
    return result.success
  } catch {
    return false
  }
}
