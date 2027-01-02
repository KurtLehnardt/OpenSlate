/**
 * Over which screens a shared item may open its import screen (docs/specs/share-extension.md, section 3.2). Over a screen
 * where somebody may be typing it opens only when the person taps the notice. A new screen gets the notice until it is listed.
 */
import { SCREENS } from '../shell/return-home'
import { SHARED_SCREENS } from './item'

/** Screens that the app does not leave by itself, but that lose nothing when another one opens over them. */
const MAY_BE_COVERED: readonly string[] = [
  // Chosen photos stay chosen. While photos are added, hooks/useSharedItems.tsx holds everything back.
  'photos/[albumId]',
  'photos/index',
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
  // Its one field is in development builds only.
  'settings/recipe-ideas',
  'settings/routines',
  'settings/screensaver',
  'settings/screensaver-albums',
  'settings/shared-display',
  'settings/siri',
  'settings/sleep',
  'settings/today',
  // Its one field searches for a town.
  'settings/weather',
]

/** Nothing opens over these, and they show no notice. */
const LEFT_ALONE: readonly string[] = [
  'index',
  'onboarding/index',
  // Backup, restore, erase, join and the PIN.
  'settings/data',
  'settings/security',
  'settings/sharing',
  // They go back by themselves when what they wait for is done, and would take away the screen in front.
  'grocery/kroger-send',
  'settings/calendar-subscription',
  // There is one list of recipes in the app. A shared text with several recipes would take its place.
  'recipe/import-list',
]

const mayBeCovered = (screen: string): boolean => SCREENS[screen] === 'leave' || MAY_BE_COVERED.includes(screen)

export interface SharedPlace {
  /** 'open': an import screen may open. 'ask': only when the person taps the notice. 'wait': not now, and no notice. */
  may: 'open' | 'ask' | 'wait'
  /** It takes the place of the import screen in front, which only shows what was shared before (hooks/useSharedItem.ts). */
  replace: boolean
}

/**
 * `screens`: openScreens() of lib/shell/return-home.ts. None: the app shows none of its own yet. `idle`: the import screen
 * that opened last has stopped, and the person changed nothing on it. `unsaved`: text that was typed and not saved is
 * somewhere in the app (hooks/useUnsavedInput.ts).
 */
export function sharedPlace(screens: readonly string[], idle: boolean, unsaved: boolean): SharedPlace {
  const replace = idle && SHARED_SCREENS.some((screen) => screen === `/${screens.at(-1)}`)
  const under = replace ? screens.slice(0, -1) : screens
  if (under.length === 0 || under.some((screen) => LEFT_ALONE.includes(screen) || !Object.hasOwn(SCREENS, screen))) return { may: 'wait', replace }
  return { may: !unsaved && under.every(mayBeCovered) ? 'open' : 'ask', replace }
}
