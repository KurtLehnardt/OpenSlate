import React, { useEffect, useRef, useState } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  Platform,
  Modal,
  TextInput,
  ActivityIndicator,
  Keyboard,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import Constants from 'expo-constants'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../contexts/AuthContext'
import { useHousehold } from '../../../contexts/HouseholdContext'
import { supabase } from '../../../lib/supabase'
import { useAppTheme } from '../../../theme'
import { OfflineQueueBanner } from '../../../components/OfflineQueueBanner'
import { ScreenContainer } from '../../../components/layout/ScreenContainer'
import { TwoPane, useTwoPane } from '../../../components/layout/TwoPane'
import { DETAIL_MIN_WIDTH } from '../../../lib/layout'
import ProfileScreen from '../../settings/profile'
import HouseholdSettingsScreen from '../../settings/household'
import NotificationPreferencesScreen from '../../settings/notifications'

/** The word the user has to type out before the account is destroyed. */
const DELETE_CONFIRMATION = 'DELETE'

/** The split layout starts at the expanded breakpoint (900): master + DETAIL_MIN_WIDTH. */
const EXPANDED_MIN_WIDTH = 900
const MASTER_WIDTH = EXPANDED_MIN_WIDTH - DETAIL_MIN_WIDTH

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
}

interface MenuSection {
  title: string
  items: MenuItem[]
}

export default function MoreScreen() {
  const router = useRouter()
  const { user, signOut } = useAuth()
  const { currentMember, household } = useHousehold()
  const { accent, colors } = useAppTheme()
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deleting, setDeleting] = useState(false)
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

  const handleSignOut = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: () => {
          signOut()
        },
      },
    ])
  }

  const performDelete = async () => {
    if (deleting) return
    setDeleting(true)
    try {
      const { error } = await supabase.functions.invoke('delete-account')
      if (error) throw error
      setShowDeleteModal(false)
      setDeleteConfirmText('')
      await signOut()
    } catch {
      Alert.alert('Error', 'Failed to delete account. Please try again.')
    } finally {
      setDeleting(false)
    }
  }

  /**
   * The second dialog used to say `Type "DELETE" to confirm` while offering
   * nothing to type into — it was just another button, so the confirmation was
   * theatre. iOS gets a real Alert.prompt; Android has no prompt API, so it
   * gets a modal with an actual text field.
   */
  const handleDeleteAccount = () => {
    const title = 'Delete Account'
    const message = `This is permanent and cannot be undone. All your data will be deleted.\n\nType ${DELETE_CONFIRMATION} to confirm.`

    if (Platform.OS === 'ios') {
      Alert.prompt(
        title,
        message,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete Account',
            style: 'destructive',
            onPress: (value?: string) => {
              if (value?.trim().toUpperCase() !== DELETE_CONFIRMATION) {
                Alert.alert(
                  'Account not deleted',
                  `You need to type ${DELETE_CONFIRMATION} exactly to confirm.`
                )
                return
              }
              performDelete()
            },
          },
        ],
        'plain-text'
      )
      return
    }

    setDeleteConfirmText('')
    setShowDeleteModal(true)
  }

  const sections: MenuSection[] = [
    {
      title: 'Account',
      items: [
        {
          label: 'Profile',
          subtitle: currentMember?.name ?? user?.email ?? '',
          route: '/settings/profile',
          detail: 'profile',
        },
        {
          label: 'Sign Out',
          onPress: handleSignOut,
        },
      ],
    },
    {
      title: 'Household',
      items: [
        {
          label: 'Household Settings',
          subtitle: household?.name ?? '',
          route: '/settings/household',
          detail: 'household',
        },
      ],
    },
    {
      title: 'Notifications',
      items: [
        {
          label: 'Notification Preferences',
          subtitle: 'Reminders, digest, quiet hours',
          route: '/settings/notifications',
          detail: 'notifications',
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
      ],
    },
    {
      title: 'Devices',
      items: [
        {
          label: 'Wall Display',
          subtitle: 'View your household display URL',
          route: '/devices',
        },
      ],
    },
    {
      title: 'Rewards',
      items: [
        {
          label: 'Rewards',
          subtitle: 'Star balance and redemptions',
          route: '/rewards',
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
    {
      title: 'Danger Zone',
      items: [
        {
          label: 'Delete Account',
          onPress: handleDeleteAccount,
          destructive: true,
        },
      ],
    },
  ]

  const renderMenu = (split: boolean) => (
    <>
      <Text style={styles.screenTitle}>More</Text>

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
                  ]}
                  onPress={
                    item.onPress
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
                  accessibilityState={embedded ? { selected: isSelected } : undefined}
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

  const deleteModal = (
    /* Android delete-account confirmation (iOS uses Alert.prompt above). */
    <Modal
      visible={showDeleteModal}
      transparent
      animationType="fade"
      onRequestClose={() => setShowDeleteModal(false)}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Delete Account</Text>
          <Text style={styles.modalMessage}>
            This is permanent and cannot be undone. All your data will be deleted.
          </Text>
          <Text style={styles.modalMessage}>
            Type <Text style={styles.modalEmphasis}>{DELETE_CONFIRMATION}</Text> to confirm.
          </Text>
          <TextInput
            style={styles.modalInput}
            value={deleteConfirmText}
            onChangeText={setDeleteConfirmText}
            placeholder={DELETE_CONFIRMATION}
            autoCapitalize="characters"
            autoCorrect={false}
            accessibilityLabel={`Type ${DELETE_CONFIRMATION} to confirm account deletion`}
          />
          <View style={styles.modalButtons}>
            <TouchableOpacity
              style={styles.modalButton}
              onPress={() => setShowDeleteModal(false)}
              disabled={deleting}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
            >
              <Text style={[styles.modalCancelText, { color: accent }]}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.modalButton,
                styles.modalDeleteButton,
                { backgroundColor: colors.danger },
                deleteConfirmText.trim().toUpperCase() !== DELETE_CONFIRMATION &&
                  styles.modalDeleteDisabled,
              ]}
              onPress={performDelete}
              disabled={
                deleting || deleteConfirmText.trim().toUpperCase() !== DELETE_CONFIRMATION
              }
              accessibilityRole="button"
              accessibilityLabel="Permanently delete account"
              accessibilityState={{
                disabled:
                  deleting || deleteConfirmText.trim().toUpperCase() !== DELETE_CONFIRMATION,
                busy: deleting,
              }}
            >
              {deleting ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.modalDeleteText}>Delete</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  )

  const detailScreens: Record<DetailKey, React.ReactElement> = {
    profile: <ProfileScreen />,
    household: <HouseholdSettingsScreen />,
    notifications: <NotificationPreferencesScreen key={notificationsKey} />,
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <OfflineQueueBanner />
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
      {deleteModal}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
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
    color: '#888',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
    marginLeft: 4,
  },
  sectionCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    overflow: 'hidden',
    shadowColor: '#000',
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
    borderBottomColor: '#f0f0f0',
  },
  menuItemContent: {
    flex: 1,
  },
  menuItemLabel: {
    fontSize: 16,
    fontWeight: '500',
    color: '#1a1a1a',
  },
  destructiveLabel: {
    color: '#DC2626',
  },
  menuItemSubtitle: {
    fontSize: 13,
    color: '#888',
    marginTop: 2,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 24,
    width: '100%',
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1a1a1a',
    marginBottom: 12,
  },
  modalMessage: {
    fontSize: 14,
    color: '#555',
    lineHeight: 20,
    marginBottom: 8,
  },
  modalEmphasis: {
    fontWeight: '700',
    color: '#1a1a1a',
  },
  modalInput: {
    marginTop: 8,
    backgroundColor: '#f8f9fa',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 16,
    minHeight: 44,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 12,
    marginTop: 20,
  },
  modalButton: {
    paddingHorizontal: 20,
    minHeight: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    fontSize: 16,
    fontWeight: '600',
  },
  modalDeleteButton: {
    minWidth: 100,
  },
  modalDeleteDisabled: {
    opacity: 0.5,
  },
  modalDeleteText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
  },
})
