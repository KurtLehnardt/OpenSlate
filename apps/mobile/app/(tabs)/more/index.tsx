import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  View,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Keyboard,
  AccessibilityInfo,
  BackHandler,
  findNodeHandle,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useFocusEffect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useHousehold } from '../../../contexts/HouseholdContext'
import { useAppTheme, type Palette } from '../../../theme'
import { ScreenContainer } from '../../../components/layout/ScreenContainer'
import { TwoPane, useTwoPane } from '../../../components/layout/TwoPane'
import { MemberPickerSheet } from '../../../components/household/MemberPickerSheet'
import { PinNoticeBanner } from '../../../components/PinNoticeBanner'
import {
  SettingsMenuSection,
  type SettingsMenuRow,
  type SettingsRowHandle,
} from '../../../components/settings/SettingsMenuSection'
import { WallDisplaySection } from '../../../components/settings/WallDisplaySection'
import { useSettingsItems } from '../../../hooks/useSettingsItems'
import { useTodaySettings } from '../../../hooks/useTodaySettings'
import {
  SETTINGS_CATEGORIES,
  categoryOfDetail,
  categoryRoute,
  findSettingsCategory,
  type DetailKey,
  type SettingsCategoryId,
  type SettingsItem,
} from '../../../lib/settings/menu'
import { DETAIL_MIN_WIDTH } from '../../../lib/layout'
import { TODAY_PATH } from '../../../lib/shell/route'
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

function SplitAware({
  children,
  onNarrow,
}: {
  children: (isSplit: boolean) => React.ReactNode
  onNarrow: () => void
}) {
  const { isSplit } = useTwoPane()
  // The detail pane hides when the split turns off; a focused field in it
  // would otherwise keep the keyboard up over the menu.
  const wasSplit = useRef(isSplit)
  useEffect(() => {
    if (wasSplit.current && !isSplit) {
      Keyboard.dismiss()
      onNarrow()
    }
    wasSplit.current = isSplit
  }, [isSplit, onNarrow])
  return <>{children(isSplit)}</>
}

export default function MoreScreen() {
  const router = useRouter()
  const { currentMember } = useHousehold()
  const { colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const itemsOf = useSettingsItems()
  const { moreOnToday } = useTodaySettings()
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

  // VoiceOver: opening a category in the master pane moves focus to its
  // heading; closing it moves focus back to the category row it came from.
  const titleRef = useRef<Text>(null)
  const headingRef = useRef<Text>(null)
  const categoryRowRefs = useRef<Record<string, SettingsRowHandle | null>>({})
  const lastOpened = useRef<SettingsCategoryId | null>(null)
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Moves VoiceOver to the target once the master pane has settled (as onboarding does). */
  const focusLater = useCallback((target: () => unknown) => {
    if (focusTimer.current) clearTimeout(focusTimer.current)
    focusTimer.current = setTimeout(() => {
      focusTimer.current = null
      const el = target()
      const node = el ? findNodeHandle(el as Parameters<typeof findNodeHandle>[0]) : null
      if (node) AccessibilityInfo.setAccessibilityFocus(node)
    }, 150)
  }, [])
  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current)
    },
    []
  )

  const openCategoryInPane = (id: SettingsCategoryId) => {
    lastOpened.current = id
    setOpenCategory(id)
    focusLater(() => headingRef.current)
  }
  const closeCategory = useCallback(() => {
    setOpenCategory(null)
    const id = lastOpened.current
    focusLater(() => (id ? categoryRowRefs.current[id] : null) ?? titleRef.current)
  }, [focusLater])
  // Narrower than the split: More shows the plain category list again, and a
  // category opens as its own screen with the usual back button.
  const onNarrow = useCallback(() => setOpenCategory(null), [])

  // Android: the hardware back button closes a category open in the master
  // pane before it leaves the tab.
  useFocusEffect(
    useCallback(() => {
      if (!openCategory) return undefined
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        closeCategory()
        return true
      })
      return () => sub.remove()
    }, [openCategory, closeCategory])
  )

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

  const backRow = (label: string, onPress: () => void) => (
    <TouchableOpacity style={styles.backRow} onPress={onPress} accessibilityRole="button" accessibilityLabel={`Back to ${label}`}>
      <Ionicons name="chevron-back" size={20} color={colors.primary} accessibilityElementsHidden importantForAccessibility="no" />
      <Text style={[styles.backLabel, { color: colors.primary }]}>{label}</Text>
    </TouchableOpacity>
  )

  const renderMenu = (split: boolean) => {
    const category = openCategory ? findSettingsCategory(openCategory) : undefined
    if (category) {
      return (
        <>
          {backRow('More', closeCategory)}
          <Text ref={headingRef} style={styles.screenTitle} accessibilityRole="header">
            {category.title}
          </Text>
          <SettingsMenuSection rows={itemsOf(category).map((item) => itemRow(item, split))} />
          {category.id === 'display' ? <WallDisplaySection /> : null}
        </>
      )
    }

    // The category that holds the pane now in the detail view is marked, so the
    // left side always says what the right side shows.
    const shownCategory = split ? categoryOfDetail(selected)?.id : undefined
    return (
      <>
        {/* Without its tab this screen was opened from Today (or by a link), and leads back there. */}
        {moreOnToday ? backRow('Today', () => router.navigate(TODAY_PATH as never)) : null}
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
          rowRefs={categoryRowRefs}
          rows={SETTINGS_CATEGORIES.map((c) => ({
            key: c.id,
            label: c.title,
            subtitle: c.summary,
            icon: c.icon,
            chevron: true,
            selected: split ? c.id === shownCategory : undefined,
            onPress: split ? () => openCategoryInPane(c.id) : () => router.push(categoryRoute(c.id) as never),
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
              <SplitAware onNarrow={onNarrow}>{renderMenu}</SplitAware>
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
