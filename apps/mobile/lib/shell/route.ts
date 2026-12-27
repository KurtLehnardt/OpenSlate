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
/**
 * Where a ready app lands: the Calendar tab (the first tab), with the last
 * used profile restored and no picker or PIN prompt (issue #96).
 */
export const HOME_PATH = '/(tabs)/calendar'
/** The tab layout's initial route (app/(tabs)/_layout.tsx unstable_settings). */
export const INITIAL_TAB_ROUTE = 'calendar/index'
/**
 * Tab order, first to last. Today (docs/specs/today-screen.md 5) comes before them where it is turned on; elsewhere the
 * layout keeps it registered and hidden, behind More.
 */
export const TAB_ORDER = ['calendar', 'tasks', 'lists', 'meals', 'more'] as const

/** app/index.tsx: where to redirect at launch, or null to render (loading / error). */
export function indexRedirect(route: ShellRoute): string | null {
  if (route === 'onboarding') return ONBOARDING_PATH
  if (route === 'ready') return HOME_PATH
  return null
}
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
