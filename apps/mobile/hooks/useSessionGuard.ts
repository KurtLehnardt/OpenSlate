import { useEffect } from 'react'
import { useRouter } from 'expo-router'
import { supabase } from '../lib/supabase'

/**
 * Redirects to login screen when session expires.
 * Listens to auth state changes and handles expired refresh tokens.
 */
export function useSessionGuard() {
  const router = useRouter()

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === 'SIGNED_OUT') {
          router.replace('/(auth)/login')
        }
        // Handle failed token refresh (session expired after inactivity)
        if (event === 'TOKEN_REFRESHED' && !session) {
          router.replace('/(auth)/login')
        }
      }
    )

    return () => subscription.unsubscribe()
  }, [router])
}
