/**
 * Pure tab-shell geometry. No react-native import so it stays unit-testable
 * under plain node.
 *
 * On iPad the tab bar becomes a narrow left rail (bottom-tabs 'material'
 * variant with labels below the icons) instead of the bottom bar. The rail
 * costs RAIL_WIDTH points of content width, so it is only worth showing when
 * the content that remains is still wide enough for the widest two-pane
 * screens (Lists and More split at a container width of >= 900).
 */

/**
 * Rail width in points. It is pinned through tabBarStyle.width because
 * bottom-tabs 7.15.6 sizes a sidebar from its content when labels sit below
 * the icons (minWidth is only applied for beside-icon labels, where
 * getDefaultSidebarWidth gives the 360pt drawer). The bar pads 12pt each side
 * and each item pads 10pt each side, so 96 leaves 52pt for the widest label
 * ("Calendar", 10pt, about 42pt).
 */
export const RAIL_WIDTH = 96

/** Smallest content width at which every two-pane screen still splits. */
export const MIN_CONTENT_WIDTH_FOR_RAIL = 900

/** Content width left beside a rail of `railWidth` in a window of `windowWidth`. */
export function contentWidth(windowWidth: number, railWidth: number): number {
  return Math.max(0, windowWidth - railWidth)
}

/**
 * True when the tab bar should be the left rail: an iPad (iPhone Pro Max
 * landscape is 926-956pt wide and keeps the bottom bar) whose window leaves
 * at least MIN_CONTENT_WIDTH_FOR_RAIL beside the rail, i.e. window >= 996.
 */
export function useSidebar(windowWidth: number, isPad: boolean): boolean {
  return isPad && contentWidth(windowWidth, RAIL_WIDTH) >= MIN_CONTENT_WIDTH_FOR_RAIL
}

/** Route name of the tab pinned to the bottom of the rail. */
const RAIL_BOTTOM_ROUTE = 'more'

/**
 * expo-router names a tab folder's route `<folder>/index` (e.g. `more/index`)
 * unless the folder has its own _layout. Drop that suffix so callers can match
 * on the folder name. Only for matching: never show a route name to the user.
 */
export function routeBaseName(name: string): string {
  return name.replace(/\/index$/, '')
}

/**
 * Split tab routes for the left rail: everything in order at the top, "More"
 * pinned alone to the bottom. The stock bottom-tabs left bar cannot do this.
 * The bottom bar (narrow windows) keeps the plain route order, More last.
 */
export function railItems<T extends { name: string }>(routes: readonly T[]): { top: T[]; bottom: T[] } {
  const top: T[] = []
  const bottom: T[] = []
  for (const route of routes) {
    ;(routeBaseName(route.name) === RAIL_BOTTOM_ROUTE ? bottom : top).push(route)
  }
  return { top, bottom }
}
