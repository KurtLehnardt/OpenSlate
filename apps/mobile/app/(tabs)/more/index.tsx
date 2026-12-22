import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Keyboard,
  AccessibilityInfo,
  findNodeHandle,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { useKrogerGroceryRow } from '../../../hooks/useKrogerLabs'
import Constants from 'expo-constants'
import { Ionicons } from '@expo/vector-icons'
import { useHousehold } from '../../../contexts/HouseholdContext'
import { useAppTheme, type Palette } from '../../../theme'
import { ScreenContainer } from '../../../components/layout/ScreenContainer'
import { TwoPane, useTwoPane } from '../../../components/layout/TwoPane'
import { MemberPickerSheet } from '../../../components/household/MemberPickerSheet'
import { PinNoticeBanner } from '../../../components/PinNoticeBanner'
import { SettingsMenuSection, type SettingsMenuRow } from '../../../components/settings/SettingsMenuSection'
import { DETAIL_MIN_WIDTH } from '../../../lib/layout'
import ProfileScreen from '../../settings/profile'
import HouseholdSettingsScreen from '../../settings/household'
import NotificationPreferencesScreen from '../../settings/notifications'

/** The split layout starts at the expanded breakpoint (900): master + DETAIL_MIN_WIDTH. */
const EXPANDED_MIN_WIDTH = 900
const MASTER_WIDTH = EXPANDED_MIN_WIDTH - DETAIL_MIN_WIDTH

/** Settings screens that can be embedded in the detail pane at expanded width. */
export type DetailKey = 'profile' | 'household' | 'notifications'

export type SettingsCategoryId = 'family' | 'calendars' | 'display' | 'tasks-meals' | 'security-data' | 'help'

/** One settings row. Every route is an existing screen; the categories only group them. */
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
}

export interface SettingsCategory {
  id: SettingsCategoryId
  title: string
  summary: string
  icon: React.ComponentProps<typeof Ionicons>['name']
  items: SettingsItem[]
}

/**
 * The settings menu: a few categories, each opening its own list. The PIN gate
 * stays where it always was, on each admin screen (useAdminGate), so a row
 * locked for a child is locked wherever it is listed.
 */
export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  {
    id: 'family',
    title: 'Family & members',
    summary: 'Profile, household, notifications',
    icon: 'people-outline',
    items: [
      { label: 'Profile', route: '/settings/profile', detail: 'profile', live: 'member' },
      { label: 'Household', route: '/settings/household', detail: 'household', live: 'household' },
      {
        label: 'Notifications',
        subtitle: 'Reminders, digest, quiet hours',
        route: '/settings/notifications',
        detail: 'notifications',
      },
    ],
  },
  {
    id: 'calendars',
    title: 'Calendars & weather',
    summary: 'Calendars, subscriptions, forecast',
    icon: 'calendar-outline',
    items: [
      { label: 'Calendars', subtitle: "Show and edit this device's calendars", route: '/settings/calendars' },
      {
        label: 'Calendar subscriptions',
        subtitle: 'Subscribe to school, team and Google calendars',
        route: '/settings/calendar-subscriptions',
      },
      { label: 'Weather', subtitle: 'Forecast on the calendar (off by default)', route: '/settings/weather' },
    ],
  },
  {
    id: 'display',
    title: 'Display',
    summary: 'Appearance, screensaver, sleep mode, photos',
    icon: 'tv-outline',
    items: [
      { label: 'Appearance', subtitle: 'Accent color', route: '/settings/appearance' },
      { label: 'Screensaver', subtitle: 'Idle clock, timeout, hours', route: '/settings/screensaver' },
      { label: 'Sleep mode', subtitle: 'Bedtime and wake time', route: '/settings/sleep' },
      { label: 'Photos', subtitle: 'Albums and pictures on this device', route: '/photos' },
    ],
  },
  {
    id: 'tasks-meals',
    title: 'Tasks & meals',
    summary: 'Routines, meal planning',
    icon: 'restaurant-outline',
    items: [
      { label: 'Routines', subtitle: 'When morning, afternoon and evening start', route: '/settings/routines' },
      { label: 'Meal planning', subtitle: 'Meal times, diet, staples', route: '/settings/meal-planning' },
      // Labs: while the Kroger switch is on, and while Kroger details are still saved after it was turned off.
      { label: 'Grocery store', subtitle: 'Kroger cart (Labs)', route: '/settings/grocery', krogerLabs: true },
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

/** The stack screen that lists one category's rows (app/settings/menu/[category].tsx). */
export function categoryRoute(id: SettingsCategoryId): string {
  return `/settings/menu/${id}`
}

export function findSettingsCategory(id: string | undefined): SettingsCategory | undefined {
  return SETTINGS_CATEGORIES.find((c) => c.id === id)
}

/**
 * A category's rows as this device shows them: live subtitles filled in, and
 * the Kroger row only while useKrogerGroceryRow() allows it.
 */
export function useCategoryItems(): (category: SettingsCategory) => SettingsItem[] {
  const { currentMember, household } = useHousehold()
  const krogerGroceryRow = useKrogerGroceryRow()
  const appVersion =
    Constants.expoConfig?.version ?? Constants.manifest2?.extra?.expoClient?.version ?? '1.0.0'
  const memberName = currentMember?.name ?? ''
  const householdName = household?.name ?? ''

  return useCallback(
    (category: SettingsCategory) =>
      category.items
        .filter((item) => !item.krogerLabs || krogerGroceryRow)
        .map((item) => {
          if (item.live === 'member') return { ...item, subtitle: memberName }
          if (item.live === 'household') return { ...item, subtitle: householdName }
          if (item.live === 'version') return { ...item, subtitle: `Version ${appVersion}` }
          return item
        }),
    [krogerGroceryRow, memberName, householdName, appVersion]
  )
}

/**
 * Household settings in the detail pane. It is an admin area: the PIN gate
 * (useAdminGate) applies only while the pane is actually shown, and a denied
 * PIN switches back to the Profile pane.
 */
function GatedHouseholdPane({ shown, onDeny }: { shown: boolean; onDeny: () => void }) {
  const { isSplit } = useTwoPane()
  return <HouseholdSettingsScreen embedded={{ active: isSplit && shown, onDeny }} />
}

function SplitAware({ children }: { children: (isSplit: boolean) => React.ReactNode }) {
  const { isSplit } = useTwoPane()
  // The detail pane hides when the split turns off; a focused field in it
  // would otherwise keep the keyboard up over the menu.
  const wasSplit = useRef(isSplit)
  useEffect(() => {
    if (wasSplit.current && !isSplit) Keyboard.dismiss()
    wasSplit.current = isSplit
  }, [isSplit])
  return <>{children(isSplit)}</>
}

export default function MoreScreen() {
  const router = useRouter()
  const { currentMember } = useHousehold()
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const itemsOf = useCategoryItems()
  const [showMemberPicker, setShowMemberPicker] = useState(false)
  const [selected, setSelected] = useState<DetailKey>('profile')
  // Detail screens mount on first visit and then stay mounted (hidden), so
  // unsaved edits survive switching between rows.
  const [visited, setVisited] = useState<DetailKey[]>(['profile'])
  // Split layout: a category opens in the master pane, so its Profile,
  // Household and Notifications rows can still fill the detail pane.
  // Compact layouts push the category screen instead.
  const [openCategory, setOpenCategory] = useState<SettingsCategoryId | null>(null)

  // Notification preferences save on every toggle from a local copy, so they
  // are re-fetched (remounted) each time the row is selected.
  const [notificationsKey, setNotificationsKey] = useState(0)

  // VoiceOver: opening or closing a category in the master pane moves focus
  // to the heading of what is now shown.
  const titleRef = useRef<Text>(null)
  const headingRef = useRef<Text>(null)
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    const node = findNodeHandle((openCategory ? headingRef : titleRef).current)
    if (node) AccessibilityInfo.setAccessibilityFocus(node)
  }, [openCategory])

  const selectDetail = (key: DetailKey) => {
    // The previously shown pane stays mounted but hidden; drop its keyboard.
    Keyboard.dismiss()
    if (key === 'notifications') setNotificationsKey((n) => n + 1)
    setSelected(key)
    setVisited((prev) => (prev.includes(key) ? prev : [...prev, key]))
  }

  const itemRow = (item: SettingsItem, split: boolean): SettingsMenuRow => {
    const embedded = split && item.detail !== undefined
    return {
      key: item.route,
      label: item.label,
      subtitle: item.subtitle,
      chevron: !embedded,
      selected: embedded ? item.detail === selected : undefined,
      onPress: embedded ? () => selectDetail(item.detail as DetailKey) : () => router.push(item.route as never),
    }
  }

  const renderMenu = (split: boolean) => {
    const category = openCategory ? findSettingsCategory(openCategory) : undefined
    if (category) {
      return (
        <>
          <TouchableOpacity
            style={styles.backRow}
            onPress={() => setOpenCategory(null)}
            accessibilityRole="button"
            accessibilityLabel="Back to More"
          >
            <Ionicons name="chevron-back" size={20} color={colors.primary} accessibilityElementsHidden />
            <Text style={[styles.backLabel, { color: colors.primary }]}>More</Text>
          </TouchableOpacity>
          <Text ref={headingRef} style={styles.screenTitle} accessibilityRole="header">
            {category.title}
          </Text>
          <SettingsMenuSection rows={itemsOf(category).map((item) => itemRow(item, split))} />
        </>
      )
    }

    return (
      <>
        <Text ref={titleRef} style={styles.screenTitle} accessibilityRole="header">
          More
        </Text>
        <PinNoticeBanner suggestPin />
        <SettingsMenuSection
          title="Profile"
          rows={[
            {
              key: 'switch-profile',
              label: 'Switch profile',
              subtitle: currentMember ? `Using OpenSlate as ${currentMember.name}` : 'Choose who is using this device',
              onPress: () => setShowMemberPicker(true),
            },
          ]}
        />
        <SettingsMenuSection
          title="Settings"
          rows={SETTINGS_CATEGORIES.map((c) => ({
            key: c.id,
            label: c.title,
            subtitle: c.summary,
            icon: c.icon,
            chevron: true,
            onPress: split ? () => setOpenCategory(c.id) : () => router.push(categoryRoute(c.id) as never),
          }))}
        />
      </>
    )
  }

  const detailScreens: Record<DetailKey, React.ReactElement> = {
    profile: <ProfileScreen />,
    household: <GatedHouseholdPane shown={selected === 'household'} onDeny={() => setSelected('profile')} />,
    notifications: <NotificationPreferencesScreen key={notificationsKey} />,
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      {/* One tree at every width so rotation / Split View never unmounts the panes. */}
      <TwoPane
        masterWidth={MASTER_WIDTH}
        master={
          <ScreenContainer variant="list">
            <ScrollView
              style={styles.container}
              contentContainerStyle={styles.contentInset}
              keyboardShouldPersistTaps="handled"
            >
              <SplitAware>{renderMenu}</SplitAware>
            </ScrollView>
          </ScreenContainer>
        }
        detail={
          <View style={styles.detail}>
            {visited.map((key) => (
              <View key={key} style={key === selected ? styles.detailBody : styles.detailHidden}>
                {detailScreens[key]}
              </View>
            ))}
          </View>
        }
      />
      <MemberPickerSheet visible={showMemberPicker} onClose={() => setShowMemberPicker(false)} />
    </SafeAreaView>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
  },
  // Side padding comes from ScreenContainer.
  contentInset: {
    paddingVertical: 20,
    paddingBottom: 24,
  },
  detail: {
    flex: 1,
  },
  detailBody: {
    flex: 1,
  },
  detailHidden: {
    display: 'none',
  },
  screenTitle: {
    color: colors.textPrimary,
    fontSize: 28,
    fontWeight: '700',
    marginBottom: 20,
  },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    minHeight: 44,
    marginBottom: 4,
    marginLeft: -4,
  },
  backLabel: {
    fontSize: 17,
  },
})
