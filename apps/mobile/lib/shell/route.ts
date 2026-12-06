/**
 * Which shell the app shows, decided from LOCAL state only (no accounts):
 *   - the database failed to open and no household is loaded -> 'error'
 *     (Retry screen). A failed background refresh with a household already
 *     loaded keeps the stale data and routes as usual.
 *   - still loading                    -> 'loading'
 *   - no household, or kv onboarding_complete unset -> 'onboarding'
 *   - otherwise                        -> 'ready' (the tab shell)
 *
 * Pure so it can be tested without React or expo-router.
 */
export type ShellRoute = 'loading' | 'error' | 'onboarding' | 'ready'

export interface ShellState {
  loading: boolean
  error: Error | null
  hasHousehold: boolean
  onboardingComplete: boolean
}

export function decideShellRoute(s: ShellState): ShellRoute {
  // A retry sets loading while the old error is still set: show progress.
  if (s.loading) return 'loading'
  // Only before anything loaded: once a household is shown, a failed
  // refresh must not bounce the current screen to the Retry screen.
  if (s.error && !s.hasHousehold) return 'error'
  if (!s.hasHousehold || !s.onboardingComplete) return 'onboarding'
  return 'ready'
}

export const ONBOARDING_PATH = '/onboarding'
export const HOME_PATH = '/(tabs)/calendar'
/** app/index.tsx renders the error screen. */
export const ROOT_PATH = '/'

/**
 * Where the first-run gate should send the user, or null to stay put.
 * `rootSegment` is the first expo-router segment (undefined on app/index).
 */
export function shellRedirect(route: ShellRoute, rootSegment: string | undefined): string | null {
  switch (route) {
    case 'loading':
      return null
    case 'error':
      // app/index shows the Retry screen; elsewhere the screens cannot load data.
      return rootSegment === undefined ? null : ROOT_PATH
    case 'onboarding':
      return rootSegment === 'onboarding' ? null : ONBOARDING_PATH
    case 'ready':
      return rootSegment === 'onboarding' ? HOME_PATH : null
  }
}
