/**
 * Going back to Today while the screensaver or sleep mode covers the app (docs/specs/today-screen.md 7): which screens
 * may be left, and when. Pure; hooks/useReturnHome.ts reads the clock and the router. When in doubt the app stays.
 */

/** How long the cover must be up without a break. */
export const RETURN_AFTER_MS = 5 * 60_000

/** The layout that holds the tabs. Leaving a tab does not unmount it. */
export const TABS = '(tabs)'
export const TODAY_SCREEN = `${TABS}/today/index`

/**
 * Every screen, by its file under app/ without the extension. "leave" holds nothing a person entered, or reports it with
 * useUnsavedInput. return-home.test.ts fails for a file that is missing here.
 */
export const SCREENS: Readonly<Record<string, 'leave' | 'stay'>> = {
  '(tabs)/today/index': 'leave',
  '(tabs)/calendar/index': 'leave',
  '(tabs)/tasks/index': 'leave',
  '(tabs)/lists/index': 'leave',
  '(tabs)/meals/index': 'leave',
  '(tabs)/more/index': 'leave',
  'event/external': 'leave',
  'list/[id]': 'leave',
  'rewards/index': 'leave',
  'settings/about': 'leave',
  'settings/menu/[category]': 'leave',

  index: 'stay',
  'onboarding/index': 'stay',
  // Forms.
  'event/[id]': 'stay',
  'task/[id]': 'stay',
  'recipe/new': 'stay',
  'pantry/index': 'stay',
  'pantry/[id]': 'stay',
  // Someone may be cooking from it, or looking for what to cook.
  'recipe/[id]': 'stay',
  'recipe/ideas': 'stay',
  'recipe/index': 'stay',
  'recipe/starter': 'stay',
  // An import or a transfer may be running.
  'event/import': 'stay',
  'recipe/import': 'stay',
  'recipe/import-link': 'stay',
  'recipe/import-list': 'stay',
  'recipe/import-photo': 'stay',
  'photos/index': 'stay',
  'photos/[albumId]': 'stay',
  'grocery/kroger-send': 'stay',
  // Settings, until one is shown to save every change at once.
  'settings/ai': 'stay',
  'settings/alexa': 'stay',
  'settings/appearance': 'stay',
  'settings/calendar-subscription': 'stay',
  'settings/calendar-subscriptions': 'stay',
  'settings/calendars': 'stay',
  'settings/data': 'stay',
  'settings/grocery': 'stay',
  'settings/guided-access': 'stay',
  'settings/household': 'stay',
  'settings/labs': 'stay',
  'settings/meal-categories': 'stay',
  'settings/meal-planning': 'stay',
  'settings/notifications': 'stay',
  'settings/profile': 'stay',
  'settings/recipe-ideas': 'stay',
  'settings/report-issue': 'stay',
  'settings/routines': 'stay',
  'settings/screensaver': 'stay',
  'settings/screensaver-albums': 'stay',
  'settings/security': 'stay',
  'settings/shared-display': 'stay',
  'settings/sharing': 'stay',
  'settings/siri': 'stay',
  'settings/sleep': 'stay',
  'settings/today': 'stay',
  'settings/weather': 'stay',
}

/** The part of a React Navigation state that is read here. */
export interface NavState {
  type?: string
  index?: number
  routes: readonly NavRoute[]
}
export interface NavRoute {
  name: string
  key?: string
  params?: object
  state?: NavState
}

/** expo-router's own navigator around the root layout. It is no folder. */
const ROOT = '__root'

/**
 * The routes that going to Today would leave: the tab in front and every screen pushed over the tabs, also one that
 * another screen covers, because all of them are popped. What lies below the tabs stays where it is.
 */
function openRoutes(state: NavState | undefined, prefix = ''): { screen: string; route: NavRoute }[] {
  if (!state) return []
  const focused = state.index ?? state.routes.length - 1
  const shown = state.routes.slice(0, focused + 1)
  const from = state.type === 'tab' ? focused : Math.max(0, shown.map((r) => r.name).lastIndexOf(TABS))
  return shown.slice(from).flatMap((route) => {
    const path = route.name === ROOT ? '' : `${prefix}${route.name}`
    return route.state ? openRoutes(route.state, path && `${path}/`) : [{ screen: path, route }]
  })
}

/** Those screens as SCREENS names them, the one in front last. */
export const openScreens = (state: NavState | undefined): string[] => openRoutes(state).map((r) => r.screen)

/** Changes with every navigation: a link or a notification that arrived while the app was covered. */
export const placeOf = (state: NavState | undefined): string =>
  JSON.stringify(openRoutes(state).map(({ screen, route }) => [screen, route.key, route.params]))

export interface ReturnQuestion {
  /** "Go back to Today" is on, and Today has its tab. */
  enabled: boolean
  coveredMs: number
  /** openScreens() now. */
  screens: readonly string[]
  /** Text that was typed and not saved, anywhere in the app. */
  unsaved: boolean
  /** A sheet, a dialog or a system alert is open. */
  presented: boolean
  /** Something else navigated since the cover came up. */
  moved: boolean
}

export function mayReturnHome({ enabled, coveredMs, screens, unsaved, presented, moved }: ReturnQuestion): boolean {
  if (!enabled || coveredMs < RETURN_AFTER_MS || unsaved || presented || moved) return false
  return screens.length > 0 && screens.every((screen) => SCREENS[screen] === 'leave')
}
