/**
 * The settings menu on the More tab: a few categories, each opening its own
 * list (app/settings/menu/[category].tsx). Pure data, no react-native import,
 * so it stays unit-testable under plain node.
 *
 * Every route is an existing screen, nearly all of them settings; the categories only group them.
 * The PIN gate stays where it always was, on each admin screen
 * (useAdminGate), so a row locked for a child is locked wherever it is listed.
 */
import type { Ionicons } from '@expo/vector-icons'
import type { ComponentProps } from 'react'
import { ALEXA_SERVER_URL } from '../alexa/server'

/** Settings screens that can be embedded in the More detail pane at expanded width. */
export type DetailKey = 'profile' | 'household' | 'notifications'

export type SettingsCategoryId = 'family' | 'calendars' | 'display' | 'tasks-meals' | 'security-data' | 'help'

/** One settings row. */
export interface SettingsItem {
  label: string
  subtitle?: string
  route: string
  /** When set, expanded layouts show this screen in the detail pane instead of pushing the route. */
  detail?: DetailKey
  /** The subtitle is live: the current profile's name, the household's name or the app version. */
  live?: 'member' | 'household' | 'version'
  /** Labs: shown only while useKrogerGroceryRow() is true. */
  krogerLabs?: boolean
  /** Labs: shown only while useAiSettingsRow() is true. */
  aiLabs?: boolean
  /** Household sharing: shown only in a build that has household sync (OPENSLATE_ICLOUD_SYNC=1). */
  householdSync?: boolean
  /** Shown only where the Siri actions exist: iOS 17 or later (lib/settings/siri.ts). */
  siri?: boolean
  /** Shown only where the app has the Today screen (lib/today/settings.ts, todayOffered). */
  today?: boolean
}

export interface SettingsCategory {
  id: SettingsCategoryId
  title: string
  summary: string
  icon: ComponentProps<typeof Ionicons>['name']
  items: SettingsItem[]
}

export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  {
    id: 'family',
    title: 'Family & members',
    summary: 'Profile, household',
    icon: 'people-outline',
    items: [
      { label: 'Profile', route: '/settings/profile', detail: 'profile', live: 'member' },
      { label: 'Household', route: '/settings/household', detail: 'household', live: 'household' },
    ],
  },
  {
    id: 'calendars',
    title: 'Calendars & weather',
    summary: 'Calendars, reminders, weather',
    icon: 'calendar-outline',
    items: [
      { label: 'Calendars', subtitle: "Show and edit this device's calendars", route: '/settings/calendars' },
      {
        label: 'Calendar subscriptions',
        subtitle: 'Subscribe to school, team and Google calendars',
        route: '/settings/calendar-subscriptions',
      },
      {
        label: 'Alexa',
        subtitle: ALEXA_SERVER_URL ? 'Groceries, dinner and chores by voice, and a shared calendar' : 'Hear and add events through a shared calendar',
        route: '/settings/alexa',
      },
      {
        label: 'Notifications',
        subtitle: 'Reminders, digest, quiet hours',
        route: '/settings/notifications',
        detail: 'notifications',
      },
      { label: 'Weather', subtitle: 'Forecast on the calendar (off by default)', route: '/settings/weather' },
    ],
  },
  {
    id: 'display',
    title: 'Display',
    summary: 'Shared display, appearance, screensaver, sleep mode, photos',
    icon: 'tv-outline',
    items: [
      { label: 'Shared display', subtitle: 'On the wall for the family, or a personal device', route: '/settings/shared-display' },
      { label: 'Today screen', subtitle: "The day's events at a glance, as the first tab", route: '/settings/today', today: true },
      { label: 'Appearance', subtitle: 'Theme, text size, time format, calendar, countdowns, celebrations', route: '/settings/appearance' },
      { label: 'Screensaver', subtitle: 'Idle clock, timeout, hours', route: '/settings/screensaver' },
      { label: 'Sleep mode', subtitle: 'Bedtime and wake time', route: '/settings/sleep' },
      { label: 'Photos', subtitle: 'Albums and pictures on this device', route: '/photos' },
    ],
  },
  {
    id: 'tasks-meals',
    title: 'Tasks & meals',
    summary: 'Routines, meal planning, recipes',
    icon: 'restaurant-outline',
    items: [
      { label: 'Routines', subtitle: 'When morning, afternoon and evening start', route: '/settings/routines' },
      { label: 'Meal planning', subtitle: 'Meal times, diet, staples', route: '/settings/meal-planning' },
      { label: 'Meal categories', subtitle: 'Names, colours and which ones show', route: '/settings/meal-categories' },
      { label: 'Recipe ideas', subtitle: 'Suggestions for dinner', route: '/settings/recipe-ideas' },
      { label: 'All recipes', subtitle: 'Find, edit and add recipes', route: '/recipe' },
      { label: 'Siri', subtitle: 'Groceries, events, today and dinner', route: '/settings/siri', siri: true },
      // Labs: while the Kroger switch is on, and while Kroger details are still saved after it was turned off.
      { label: 'Grocery store', subtitle: 'Kroger cart (Labs)', route: '/settings/grocery', krogerLabs: true },
      // Labs: while the AI switch is on, and while a key is still saved after it was turned off.
      { label: 'AI with your own key', subtitle: 'Consent, key and model (Labs)', route: '/settings/ai', aiLabs: true },
    ],
  },
  {
    id: 'security-data',
    title: 'Security & data',
    summary: 'Security PIN, backup and restore',
    icon: 'lock-closed-outline',
    items: [
      { label: 'Security PIN', subtitle: 'Set, change or reset the PIN', route: '/settings/security' },
      { label: 'Backup & Restore', subtitle: 'Back up, restore or erase all data', route: '/settings/data' },
      // Only in a build made with household sync (OPENSLATE_ICLOUD_SYNC=1); other builds never show it.
      { label: 'Household sharing', subtitle: 'Sync this household through your iCloud', route: '/settings/sharing', householdSync: true },
    ],
  },
  {
    id: 'help',
    title: 'Help & about',
    summary: 'Version, report an issue, labs',
    icon: 'help-circle-outline',
    items: [
      { label: 'About', route: '/settings/about', live: 'version' },
      { label: 'Report an issue', subtitle: 'Send a bug report on GitHub', route: '/settings/report-issue' },
      { label: 'Labs', subtitle: 'Experimental features', route: '/settings/labs' },
    ],
  },
]

/** The stack screen that lists one category's rows. */
export function categoryRoute(id: SettingsCategoryId): string {
  return `/settings/menu/${id}`
}

export function findSettingsCategory(id: unknown): SettingsCategory | undefined {
  return typeof id === 'string' ? SETTINGS_CATEGORIES.find((c) => c.id === id) : undefined
}

/** Header title of the category screen, read from its route params so it is right on the first frame. */
export function categoryScreenTitle(params: unknown): string {
  const id = params && typeof params === 'object' ? (params as { category?: unknown }).category : undefined
  return findSettingsCategory(id)?.title ?? 'Settings'
}

/** The category whose rows include this detail pane (the split layout marks it selected). */
export function categoryOfDetail(detail: DetailKey): SettingsCategory | undefined {
  return SETTINGS_CATEGORIES.find((c) => c.items.some((i) => i.detail === detail))
}

export interface ItemContext {
  memberName: string
  householdName: string
  appVersion: string
  krogerGroceryRow: boolean
  aiRow: boolean
  /** The build has household sync (components/sync/syncStore.ts). */
  householdSyncRow: boolean
  /** This device has the Siri actions. */
  siriRow: boolean
  /** This device can have the Today screen. */
  todayRow: boolean
}

/** A category's rows as this device shows them: live subtitles filled in, the Labs, sharing, Siri and Today rows only where allowed. */
export function visibleItems(category: SettingsCategory, ctx: ItemContext): SettingsItem[] {
  return category.items
    .filter((item) => !item.krogerLabs || ctx.krogerGroceryRow)
    .filter((item) => !item.aiLabs || ctx.aiRow)
    .filter((item) => !item.householdSync || ctx.householdSyncRow)
    .filter((item) => !item.siri || ctx.siriRow)
    .filter((item) => !item.today || ctx.todayRow)
    .map((item) => {
      if (item.live === 'member') return { ...item, subtitle: ctx.memberName }
      if (item.live === 'household') return { ...item, subtitle: ctx.householdName }
      if (item.live === 'version') return { ...item, subtitle: `Version ${ctx.appVersion}` }
      return item
    })
}
