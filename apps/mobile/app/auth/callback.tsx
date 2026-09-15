import { useEffect } from 'react'
import { View, ActivityIndicator, StyleSheet } from 'react-native'
import { useRouter, useLocalSearchParams } from 'expo-router'
import { db } from '../../lib/supabase'
import { useHousehold } from '../../contexts/HouseholdContext'
import { logError } from '../../lib/logger'

/**
 * Handles deep link callbacks from OAuth flows.
 * URL: skylite://auth/callback
 *
 * `useAuthRedirect` deliberately leaves this route alone (its first segment is
 * `auth`, not `(auth)`), so this screen is the only thing that navigates away
 * from it.
 */
export default function AuthCallbackScreen() {
  const router = useRouter()
  const params = useLocalSearchParams()
  const { refetch } = useHousehold()

  useEffect(() => {
    let cancelled = false

    const handleCallback = async () => {
      // Check if this is a password recovery callback
      if (params.type === 'recovery') {
        router.replace('/(auth)/forgot-password')
        return
      }

      // For OAuth callbacks, the session should already be set
      // by the openAuthSessionAsync handler in the login screen
      const { data, error } = await db.auth.getSession()
      if (cancelled) return

      if (error) {
        logError('auth-callback', error)
        router.replace('/(auth)/login')
        return
      }

      if (!data.session) {
        router.replace('/(auth)/login')
        return
      }

      // A first-time OAuth user has no member row yet. Refresh the household
      // lookup and hand off to `/`, which routes to onboarding or the calendar.
      await refetch()
      if (cancelled) return
      router.replace('/')
    }

    void handleCallback()

    return () => {
      cancelled = true
    }
    // Deliberately keyed on `params.type` alone. `router` and `refetch` are
    // stable for the life of the screen, and re-running this effect would fire
    // a second navigation at a screen whose whole job is to navigate once.
    //
    // No `eslint-disable` for react-hooks/exhaustive-deps here: apps/mobile's
    // flat config does not register eslint-plugin-react-hooks, so a disable
    // directive naming that rule is itself an error ("Definition for rule ...
    // was not found"). Restore the directive if the plugin is ever added.
  }, [params.type])

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#3B82F6" />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
})
