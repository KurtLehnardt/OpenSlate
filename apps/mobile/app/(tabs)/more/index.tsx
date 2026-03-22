import React, { useState } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import Constants from 'expo-constants'
import { useAuth } from '../../../contexts/AuthContext'
import { useHousehold } from '../../../contexts/HouseholdContext'
import { supabase } from '../../../lib/supabase'

interface MenuItem {
  label: string
  subtitle?: string
  route?: string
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
  const [signingOut, setSigningOut] = useState(false)

  const appVersion =
    Constants.expoConfig?.version ?? Constants.manifest2?.extra?.expoClient?.version ?? '1.0.0'

  const handleSignOut = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          setSigningOut(true)
          await signOut()
        },
      },
    ])
  }

  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete Account',
      'This action is permanent and cannot be undone. All your data will be deleted.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Account',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Are you sure?',
              'Type "DELETE" to confirm (this is irreversible).',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Confirm Delete',
                  style: 'destructive',
                  onPress: async () => {
                    const { error } = await supabase.functions.invoke('delete-account')
                    if (error) {
                      Alert.alert('Error', 'Failed to delete account. Please try again.')
                    } else {
                      await signOut()
                    }
                  },
                },
              ]
            )
          },
        },
      ]
    )
  }

  const sections: MenuSection[] = [
    {
      title: 'Account',
      items: [
        {
          label: 'Profile',
          subtitle: currentMember?.name ?? user?.email ?? '',
          route: '/settings/profile',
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

  return (
    <SafeAreaView style={{flex: 1}} edges={['top']}>
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.screenTitle}>More</Text>

      {sections.map((section) => (
        <View key={section.title} style={styles.section}>
          <Text style={styles.sectionTitle}>{section.title}</Text>
          <View style={styles.sectionCard}>
            {section.items.map((item, index) => (
              <TouchableOpacity
                key={item.label}
                style={[
                  styles.menuItem,
                  index < section.items.length - 1 && styles.menuItemBorder,
                ]}
                onPress={
                  item.onPress
                    ? item.onPress
                    : item.route
                    ? () => router.push(item.route as any)
                    : undefined
                }
                accessibilityLabel={item.label}
                accessibilityHint={item.subtitle}
                accessibilityRole="button"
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
                {item.route && (
                  <Text style={styles.chevron} accessibilityElementsHidden>
                    {'>'}
                  </Text>
                )}
              </TouchableOpacity>
            ))}
          </View>
        </View>
      ))}
    </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
  },
  content: {
    padding: 20,
    paddingBottom: 40,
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
  chevron: {
    fontSize: 16,
    color: '#ccc',
    marginLeft: 8,
  },
})
