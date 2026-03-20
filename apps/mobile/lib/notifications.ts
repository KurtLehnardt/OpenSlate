import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { supabase } from './supabase'

// Configure notification handler — show alerts even when app is foregrounded
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
})

/**
 * Register the device for push notifications.
 * Requests permission, obtains an Expo push token, and upserts it
 * into the push_subscriptions table so the backend can send notifications.
 */
export async function registerForPushNotifications(
  memberId: string,
  householdId: string
): Promise<string | null> {
  // Check / request permissions
  const { status: existingStatus } = await Notifications.getPermissionsAsync()
  let finalStatus = existingStatus
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync()
    finalStatus = status
  }
  if (finalStatus !== 'granted') return null

  // Get Expo push token
  const tokenData = await Notifications.getExpoPushTokenAsync()
  const expoPushToken = tokenData.data

  // Persist to Supabase — upsert on expo_push_token to avoid duplicates
  const platform = Platform.OS === 'ios' ? 'ios' : 'android'
  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      member_id: memberId,
      household_id: householdId,
      expo_push_token: expoPushToken,
      platform,
      device_id: `${platform}-${Date.now()}`,
    },
    { onConflict: 'expo_push_token' }
  )

  if (error) {
    console.error('Failed to register push token:', error.message)
    return null
  }

  // Android-specific channel setup
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Default',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
    })
  }

  return expoPushToken
}

/**
 * Unregister push notifications for the current device.
 * Removes the Expo push token from the push_subscriptions table.
 */
export async function unregisterPushNotifications(expoPushToken: string): Promise<void> {
  await supabase
    .from('push_subscriptions')
    .delete()
    .eq('expo_push_token', expoPushToken)
}

/**
 * Set up listeners for notification interactions.
 * Returns a cleanup function to remove the listener.
 */
export function setupNotificationListeners(
  onNotificationTap: (url: string) => void
): () => void {
  // Handle notification tap (when app is in background/closed)
  const subscription = Notifications.addNotificationResponseReceivedListener(
    (response) => {
      const url = response.notification.request.content.data?.url as string
      if (url) onNotificationTap(url)
    }
  )

  return () => subscription.remove()
}

/**
 * Get the last notification response (for cold starts).
 */
export async function getInitialNotification(): Promise<string | null> {
  const response = await Notifications.getLastNotificationResponseAsync()
  if (response) {
    return (response.notification.request.content.data?.url as string) ?? null
  }
  return null
}
