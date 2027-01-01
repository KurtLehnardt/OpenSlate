/**
 * Over which screens a shared item may open its import screen (docs/specs/share-extension.md, section 3.2). Over any other
 * one it waits, because somebody may be typing there, or an import, a transfer or a backup may be running. So a new screen
 * makes it wait until it is listed here. Text that was typed on a listed screen and not saved makes it wait too
 * (hooks/useUnsavedInput.ts).
 */
import { SCREENS } from '../shell/return-home'
import { SHARED_SCREENS } from './item'

/** Screens that the app does not leave by itself, but that lose nothing when another one opens over them. */
const MAY_BE_COVERED: readonly string[] = [
  'recipe/[id]',
  // Its one field searches the list.
  'recipe/index',
  'recipe/starter',
  'settings/alexa',
  'settings/appearance',
  'settings/calendar-subscriptions',
  'settings/calendars',
  'settings/guided-access',
  'settings/labs',
  'settings/meal-planning',
  'settings/notifications',
  'settings/routines',
  'settings/screensaver',
  'settings/screensaver-albums',
  'settings/shared-display',
  'settings/siri',
  'settings/sleep',
  'settings/today',
]

const mayBeCovered = (screen: string): boolean => SCREENS[screen] === 'leave' || MAY_BE_COVERED.includes(screen)

/** `screens`: openScreens() of lib/shell/return-home.ts. None: the app shows none of its own yet. */
export const mayOpenOver = (screens: readonly string[]): boolean => screens.length > 0 && screens.every(mayBeCovered)

/**
 * 'open': an import screen may open over what is there. 'replace': it may take the place of the import screen in front,
 * which only shows what was shared before (hooks/useSharedItem.ts). 'wait': neither.
 */
export type SharedPlace = 'open' | 'replace' | 'wait'

/** `idle`: the import screen that opened last has stopped, and the person changed nothing on it. */
export function sharedPlace(screens: readonly string[], idle: boolean): SharedPlace {
  if (mayOpenOver(screens)) return 'open'
  const replace = idle && Object.values(SHARED_SCREENS).includes(`/${screens.at(-1)}`) && mayOpenOver(screens.slice(0, -1))
  return replace ? 'replace' : 'wait'
}
