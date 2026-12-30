import { useEffect } from 'react'
import { useRouter, useSegments } from 'expo-router'
import { useHousehold } from '../contexts/HouseholdContext'
import { decideShellRoute, homePath, shellRedirect } from '../lib/shell/route'

/**
 * The single place that decides which shell the device belongs in, from
 * local state only (lib/shell/route.ts): the Retry screen when the database
 * failed to open, the onboarding wizard until a household exists and kv
 * onboarding_complete is set, the tab shell otherwise. There are no accounts
 * and no session.
 */
export function useFirstRunGate(): void {
  const { household, onboardingComplete, startOnToday, loading, error } = useHousehold()
  // expo-router types `useSegments()` as a fixed-length tuple per route.
  const segments = useSegments() as string[]
  const router = useRouter()
  const root: string | undefined = segments[0]

  useEffect(() => {
    const route = decideShellRoute({ loading, error, hasHousehold: !!household, onboardingComplete })
    const target = shellRedirect(route, root, homePath(startOnToday))
    if (target) router.replace(target as never)
  }, [household, onboardingComplete, startOnToday, loading, error, root, router])
}
