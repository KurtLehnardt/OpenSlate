import React, { useEffect, useMemo, useRef, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Keyboard } from 'react-native'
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
import { DETAIL_MIN_WIDTH } from '../../../lib/layout'
import ProfileScreen from '../../settings/profile'
import HouseholdSettingsScreen from '../../settings/household'
import NotificationPreferencesScreen from '../../settings/notifications'

/** The split layout starts at the expanded breakpoint (900): master + DETAIL_MIN_WIDTH. */
const EXPANDED_MIN_WIDTH = 900
const MASTER_WIDTH = EXPANDED_MIN_WIDTH - DETAIL_MIN_WIDTH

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

/** Settings screens that can be embedded in the detail pane at expanded width. */
type DetailKey = 'profile' | 'household' | 'notifications'

interface MenuItem {
  label: string
  subtitle?: string
  route?: string
  /** When set, expanded layouts show this screen in the detail pane instead of pushing the route. */
  detail?: DetailKey
  onPress?: () => void
  destructive?: boolean
  /** Shown but not tappable (a feature that a later task adds). */
  placeholder?: boolean
}

interface MenuSection {
  title: string
  items: MenuItem[]
}

export default function MoreScreen() {
  const router = useRouter()
  const { currentMember, household } = useHousehold()
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const krogerGroceryRow = useKrogerGroceryRow()
  const [showMemberPicker, setShowMemberPicker] = useState(false)
  const [selected, setSelected] = useState<DetailKey>('profile')
  // Detail screens mount on first visit and then stay mounted (hidden), so
  // unsaved edits survive switching between rows.
  const [visited, setVisited] = useState<DetailKey[]>(['profile'])

  // Notification preferences save on every toggle from a local copy, so they
  // are re-fetched (remounted) each time the row is selected.
  const [notificationsKey, setNotificationsKey] = useState(0)

  const selectDetail = (key: DetailKey) => {
    // The previously shown pane stays mounted but hidden; drop its keyboard.
    Keyboard.dismiss()
    if (key === 'notifications') setNotificationsKey((n) => n + 1)
    setSelected(key)
    setVisited((prev) => (prev.includes(key) ? prev : [...prev, key]))
  }

  const appVersion =
    Constants.expoConfig?.version ?? Constants.manifest2?.extra?.expoClient?.version ?? '1.0.0'

  const sections: MenuSection[] = [
    {
      title: 'Profile',
      items: [
        {
          label: 'Switch profile',
          subtitle: currentMember ? `Using OpenSlate as ${currentMember.name}` : 'Choose who is using this device',
          onPress: () => setShowMemberPicker(true),
        },
        {
          label: 'Profile',
          subtitle: currentMember?.name ?? '',
          route: '/settings/profile',
          detail: 'profile',
        },
      ],
    },
    {
      title: 'Household',
      items: [
        {
          label: 'Household',
          subtitle: household?.name ?? '',
          route: '/settings/household',
          detail: 'household',
        },
        {
          label: 'Calendar subscriptions',
          subtitle: 'Subscribe to school, team and Google calendars',
          route: '/settings/calendar-subscriptions',
        },
        {
          label: 'Meal planning',
          subtitle: 'Meal times, diet, staples',
          route: '/settings/meal-planning',
        },
        // Labs: while the Kroger switch is on, and while Kroger details are still saved after it was turned off.
        ...(krogerGroceryRow
          ? [
              {
                label: 'Grocery store',
                subtitle: 'Kroger cart (Labs)',
                route: '/settings/grocery',
              },
            ]
          : []),
      ],
    },
    {
      title: 'Notifications',
      items: [
        {
          label: 'Notifications',
          subtitle: 'Reminders, digest, quiet hours',
          route: '/settings/notifications',
          detail: 'notifications',
        },
      ],
    },
    {
      title: 'Calendars',
      items: [
        {
          label: 'Calendars',
          subtitle: "Show and edit this device's calendars",
          route: '/settings/calendars',
        },
      ],
    },
    {
      title: 'Photos',
      items: [
        {
          label: 'Photos',
          subtitle: 'Albums and pictures on this device',
          route: '/photos',
        },
      ],
    },
    {
      title: 'Preferences',
      items: [
        {
          label: 'Appearance',
          subtitle: 'Accent color',
          route: '/settings/appearance',
        },
        {
          label: 'Screensaver',
          subtitle: 'Idle clock, timeout, hours',
          route: '/settings/screensaver',
        },
        {
          label: 'Sleep mode',
          subtitle: 'Bedtime and wake time',
          route: '/settings/sleep',
        },
        {
          label: 'Weather',
          subtitle: 'Forecast on the calendar (off by default)',
          route: '/settings/weather',
        },
        {
          label: 'Labs',
          subtitle: 'Experimental features',
          route: '/settings/labs',
        },
        {
          label: 'Routines',
          subtitle: 'When morning, afternoon and evening start',
          route: '/settings/routines',
        },
      ],
    },
    {
      title: 'Security & Data',
      items: [
        {
          label: 'Security PIN',
          subtitle: 'Set, change or reset the PIN',
          route: '/settings/security',
        },
        {
          label: 'Backup & Restore',
          subtitle: 'Back up, restore or erase all data',
          route: '/settings/data',
        },
      ],
    },
    {
      title: 'About',
      items: [
        {
          label: 'About',
          subtitle: `Version ${appVersion}`,
          route: '/settings/about',
        },
      ],
    },
  ]

  const renderMenu = (split: boolean) => (
    <>
      <Text style={styles.screenTitle}>More</Text>
      <PinNoticeBanner suggestPin />

      {sections.map((section) => (
        <View key={section.title} style={styles.section}>
          <Text style={styles.sectionTitle}>{section.title}</Text>
          <View style={styles.sectionCard}>
            {section.items.map((item, index) => {
              const embedded = split && item.detail !== undefined
              const isSelected = embedded && item.detail === selected
              return (
                <TouchableOpacity
                  key={item.label}
                  style={[
                    styles.menuItem,
                    index < section.items.length - 1 && styles.menuItemBorder,
                    isSelected && { backgroundColor: colors.primaryLight },
                    item.placeholder && styles.placeholderItem,
                  ]}
                  disabled={item.placeholder}
                  onPress={
                    item.placeholder
                      ? undefined
                      : item.onPress
                      ? item.onPress
                      : embedded
                      ? () => selectDetail(item.detail as DetailKey)
                      : item.route
                      ? () => router.push(item.route as any)
                      : undefined
                  }
                  accessibilityLabel={item.label}
                  accessibilityHint={item.subtitle}
                  accessibilityRole="button"
                  accessibilityState={
                    item.placeholder ? { disabled: true } : embedded ? { selected: isSelected } : undefined
                  }
                >
                  <View style={styles.menuItemContent}>
                    <Text
                      style={[
                        styles.menuItemLabel,
                        item.destructive && styles.destructiveLabel,
                      ]}
                    >
                      {item.label}
                    </Text>
                    {item.subtitle ? (
                      <Text style={styles.menuItemSubtitle} numberOfLines={1}>
                        {item.subtitle}
                      </Text>
                    ) : null}
                  </View>
                  {item.route && !embedded && (
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={colors.textDisabled}
                      accessibilityElementsHidden
                    />
                  )}
                </TouchableOpacity>
              )
            })}
          </View>
        </View>
      ))}
    </>
  )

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
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
    marginLeft: 4,
  },
  sectionCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    overflow: 'hidden',
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    minHeight: 52,
  },
  menuItemBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  menuItemContent: {
    flex: 1,
  },
  menuItemLabel: {
    fontSize: 16,
    fontWeight: '500',
    color: colors.textPrimary,
  },
  destructiveLabel: {
    color: colors.dangerText,
  },
  menuItemSubtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 2,
  },
  placeholderItem: {
    opacity: 0.5,
  },
})
