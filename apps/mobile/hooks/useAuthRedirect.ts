import { useEffect } from 'react'
import { useRouter, useSegments } from 'expo-router'
import { useAuth } from '../contexts/AuthContext'
import { useHousehold } from '../contexts/HouseholdContext'

/**
 * Single place that decides which "shell" the user belongs in.
 *
 * Three bugs this replaces:
 *  1. Signed-in users were always sent to `/(tabs)/calendar`, even with no
 *     household — a fresh signup landed on a permanently empty calendar and
 *     `app/onboarding/index.tsx` was unreachable (nothing linked to it).
 *  2. The auth-group test was `segments[0] === '(auth)'`, but the OAuth return
 *     screen `app/auth/callback.tsx` has `'auth'` as its first segment, so a
 *     session-less OAuth return was bounced to `/login` before
 *     `handleCallback` could exchange the code.
 *  3. Redirecting while the household is still loading briefly threw signed-in
 *     users at onboarding.
 */
export function useAuthRedirect() {
  const { session, isLoading: authLoading } = useAuth()
  const { household, isLoading: householdLoading } = useHousehold()
  // expo-router types `useSegments()` as a fixed-length tuple for the current
  // route, so index 1 is not addressable without widening.
  const segments = useSegments() as string[]
  const router = useRouter()

  useEffect(() => {
    if (authLoading) return

    const root: string | undefined = segments[0]

    // `auth/callback` navigates itself once it has inspected the deep link
    // (OAuth return, password recovery). Redirecting out from under it is the
    // bug, not the fix.
    if (root === 'auth') return

    // `(auth)/join/[token]` is an invite-acceptance deep link: it creates the
    // member row and routes on its own, for signed-in and signed-out users
    // alike. Redirecting a household-less invitee to onboarding would make
    // invite links impossible to accept.
    if (root === '(auth)' && segments[1] === 'join') return

    const inAuthGroup = root === '(auth)'
    const inOnboarding = root === 'onboarding'

    if (!session) {
      if (!inAuthGroup) router.replace('/(auth)/login')
      return
    }

    // Signed in: wait for the household lookup before choosing a destination.
    if (householdLoading) return

    if (!household) {
      if (!inOnboarding) router.replace('/onboarding')
      return
    }

    if (inAuthGroup || inOnboarding) {
      router.replace('/(tabs)/calendar')
    }
  }, [session, authLoading, household, householdLoading, segments, router])
}
