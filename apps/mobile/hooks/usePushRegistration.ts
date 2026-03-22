import { useEffect } from 'react'
import { Platform } from 'react-native'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { useHousehold } from '../contexts/HouseholdContext'

let Notifications: typeof import('expo-notifications') | null = null
try {
  Notifications = require('expo-notifications')
} catch {
  // expo-notifications unavailable (Expo Go on Android)
}

/**
 * Registers for push notifications and upserts the Expo push token
 * to the push_subscriptions table once auth and household are ready.
 */
export function usePushRegistration() {
  const { user } = useAuth()
  const { currentMember, household } = useHousehold()

  useEffect(() => {
    if (!user || !currentMember || !household) return

    registerAndSave(currentMember.id, household.id)
  }, [user, currentMember?.id, household?.id])
}

async function registerAndSave(memberId: string, householdId: string) {
  if (Platform.OS === 'web' || !Notifications) return

  const { status: existingStatus } = await Notifications.getPermissionsAsync()
  let finalStatus = existingStatus
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync()
    finalStatus = status
  }
  if (finalStatus !== 'granted') return

  try {
    const tokenData = await Notifications.getExpoPushTokenAsync()
    const token = tokenData.data
    const platform = Platform.OS === 'ios' ? 'ios' : 'android'

    await supabase.from('push_subscriptions').upsert({
      member_id: memberId,
      household_id: householdId,
      expo_push_token: token,
      platform,
      device_id: `${platform}-${token.slice(-8)}`,
    }, { onConflict: 'member_id,platform' })
  } catch {
    // Token retrieval can fail in simulators
  }
}
