import { useEffect } from 'react'
import { View, ActivityIndicator, StyleSheet } from 'react-native'
import { useRouter, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'

/**
 * Handles deep link callbacks from OAuth flows.
 * URL: skylite://auth/callback
 */
export default function AuthCallbackScreen() {
  const router = useRouter()
  const params = useLocalSearchParams()

  useEffect(() => {
    handleCallback()
  }, [])

  const handleCallback = async () => {
    // Check if this is a password recovery callback
    if (params.type === 'recovery') {
      // Navigate to password reset screen
      router.replace('/(auth)/forgot-password')
      return
    }

    // For OAuth callbacks, the session should already be set
    // by the openAuthSessionAsync handler in the login screen
    const { data: { session } } = await supabase.auth.getSession()

    if (session) {
      router.replace('/(tabs)/calendar')
    } else {
      router.replace('/(auth)/login')
    }
  }

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#3B82F6" />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
})
