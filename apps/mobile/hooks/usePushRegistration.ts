import { useEffect } from 'react'
import { Platform } from 'react-native'
import Constants from 'expo-constants'
import { db } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { useHousehold } from '../contexts/HouseholdContext'
import { logError, logWarn } from '../lib/logger'

let Notifications: typeof import('expo-notifications') | null = null
try {
  Notifications = require('expo-notifications')
} catch (err) {
  // expo-notifications is genuinely unavailable in Expo Go on Android (SDK 53+).
  logWarn('push', 'expo-notifications unavailable; push disabled', {
    reason: err instanceof Error ? err.message : String(err),
  })
}

/**
 * Registers for push notifications and stores the Expo push token on
 * `push_subscriptions` once auth and household are ready.
 */
export function usePushRegistration() {
  const { user } = useAuth()
  const { currentMember, household } = useHousehold()

  useEffect(() => {
    if (!user || !currentMember || !household) return

    registerAndSave(currentMember.id, household.id).catch((err) => {
      logError('push', err, { memberId: currentMember.id, householdId: household.id })
    })
  }, [user, currentMember?.id, household?.id])
}

/**
 * `getExpoPushTokenAsync` needs the EAS project id. It is read from
 * `app.config.ts` -> `extra.eas.projectId`, which in turn comes from
 * `EXPO_PUBLIC_EAS_PROJECT_ID`; if that is unset the config throws at build
 * time, but a dev client built before the env var existed can still reach
 * here, so it is validated rather than assumed.
 */
function resolveProjectId(): string | null {
  const fromExtra = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)
    ?.eas?.projectId
  const fromEasConfig = Constants.easConfig?.projectId
  const projectId = fromExtra ?? fromEasConfig ?? process.env.EXPO_PUBLIC_EAS_PROJECT_ID

  if (!projectId || projectId === 'your-project-id') {
    return null
  }
  return projectId
}

async function registerAndSave(memberId: string, householdId: string) {
  if (Platform.OS === 'web' || !Notifications) return

  const { status: existingStatus } = await Notifications.getPermissionsAsync()
  let finalStatus = existingStatus
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync()
    finalStatus = status
  }
  if (finalStatus !== 'granted') {
    logWarn('push', 'Notification permission not granted', { finalStatus })
    return
  }

  const projectId = resolveProjectId()
  if (!projectId) {
    logError(
      'push',
      new Error(
        'Missing EAS project id. Set EXPO_PUBLIC_EAS_PROJECT_ID and rebuild; ' +
          'getExpoPushTokenAsync() cannot issue a token without it.'
      )
    )
    return
  }

  let token: string
  try {
    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId })
    token = tokenData.data
  } catch (err) {
    // Simulators and unregistered builds legitimately fail here — but it used
    // to be swallowed by a bare catch, which is why push silently never worked.
    logError('push', err, { phase: 'getExpoPushTokenAsync', projectId })
    return
  }

  const platform = Platform.OS === 'ios' ? 'ios' : 'android'
  const deviceId = `${platform}-${token.slice(-8)}`

  /*
   * This used to be a single `.upsert(..., { onConflict: 'member_id,platform' })`,
   * which raised Postgres 42P10 because no such unique constraint existed.
   *
   * 00032 adds one, but only as a *partial* index over the mobile platforms:
   * web push legitimately stores one row per browser endpoint, so a full
   * UNIQUE (member_id, platform) would break it. PostgREST cannot pair
   * `on_conflict` with a partial index predicate, so the upsert is expressed
   * explicitly as update-then-insert. The partial index still guarantees at
   * most one mobile row per (member, platform) if two devices race.
   */
  const { data: updated, error: updateError } = await db
    .from('push_subscriptions')
    .update({
      household_id: householdId,
      expo_push_token: token,
      device_id: deviceId,
    })
    .eq('member_id', memberId)
    .eq('platform', platform)
    .select('id')

  if (updateError) {
    logError('push', updateError, { phase: 'update', memberId, platform })
    return
  }

  if (updated && updated.length > 0) return

  const { error: insertError } = await db.from('push_subscriptions').insert({
    member_id: memberId,
    household_id: householdId,
    expo_push_token: token,
    platform,
    device_id: deviceId,
  })

  if (insertError) {
    logError('push', insertError, { phase: 'insert', memberId, platform })
  }
}
