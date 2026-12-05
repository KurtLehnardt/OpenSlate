import { Platform, Linking, Alert } from 'react-native'
import Constants from 'expo-constants'

const ANDROID_PACKAGE = Constants.expoConfig?.android?.package ?? 'com.openslate.app'

/**
 * Resolve the store listing URL.
 *
 * Both call sites previously hardcoded `https://apps.apple.com/app/skylite/id000000000`
 * — a placeholder that 404s. The app has not shipped yet, so there is no real
 * App Store ID to hardcode; read one from config/env when it exists and fall
 * back to a search URL that actually resolves in the meantime.
 *
 * To wire up the real ID, add `extra.iosAppStoreId` in app.config.ts (or set
 * EXPO_PUBLIC_IOS_APP_STORE_ID) — no code change needed here.
 */
export function getAppStoreUrl(): string {
  const extra = Constants.expoConfig?.extra as Record<string, unknown> | undefined

  if (Platform.OS === 'ios') {
    const configuredId =
      (typeof extra?.iosAppStoreId === 'string' && extra.iosAppStoreId) ||
      process.env.EXPO_PUBLIC_IOS_APP_STORE_ID
    return configuredId
      ? `https://apps.apple.com/app/id${configuredId}`
      : 'https://apps.apple.com/search?term=openslate'
  }

  return `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`
}

/**
 * Open the store listing, telling the user what to do if the link cannot be
 * opened rather than silently doing nothing.
 */
export async function openAppStore(): Promise<boolean> {
  const url = getAppStoreUrl()
  const storeName = Platform.OS === 'ios' ? 'App Store' : 'Play Store'

  try {
    const supported = await Linking.canOpenURL(url)
    if (!supported) throw new Error('Store URL not supported on this device')
    await Linking.openURL(url)
    return true
  } catch {
    Alert.alert(
      `Could not open the ${storeName}`,
      `Search for "OpenSlate" in the ${storeName} to update.\n\n${url}`
    )
    return false
  }
}
