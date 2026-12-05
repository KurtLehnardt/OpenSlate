import React, { useMemo, useState } from 'react'
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
} from 'react-native'
import { useHousehold, Member } from '../../contexts/HouseholdContext'
import { ParentalLock } from '../../components/ParentalLock'
import { InviteMemberModal } from '../../components/household/InviteMemberModal'
import { queueMutation } from '../../lib/offline-queue'
import { useAppTheme } from '../../theme'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { useTwoPane } from '../../components/layout/TwoPane'
import { useSyncedForm } from '../../hooks/useSyncedForm'
import { changedFields } from '../../lib/form-sync'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { usePaneWidth } from '../../components/layout/PaneWidthContext'
import { breakpoint as breakpointFor } from '../../lib/layout'

const TIMEZONE_OPTIONS = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Phoenix',
  'America/Anchorage',
  'Pacific/Honolulu',
  'Europe/London',
  'Europe/Paris',
  'Asia/Tokyo',
]

const DURATION_OPTIONS = [15, 30, 45, 60, 90, 120]

export default function HouseholdSettingsScreen() {
  const { household, members, currentMember, refresh } = useHousehold()
  const { accent, colors } = useAppTheme()
  const { width: windowWidth } = useBreakpoint()
  // Chips wrap from medium up; compact keeps the horizontal scroller.
  const wrapChips = breakpointFor(usePaneWidth() ?? windowWidth) !== 'compact'
  const { isSplit } = useTwoPane()
  const serverDuration =
    ((household?.settings as Record<string, unknown> | null)?.default_event_duration as
      | number
      | undefined) ?? 60
  // Follows realtime household updates while the form is clean; keeps the
  // user's edits while it is dirty.
  const serverValues = useMemo(
    () => ({
      name: household?.name ?? '',
      timezone: household?.timezone ?? 'America/New_York',
      defaultDuration: serverDuration,
    }),
    [household?.name, household?.timezone, serverDuration]
  )
  const { values, base, set, saved, dirty: hasChanges } = useSyncedForm(serverValues)
  const { name, timezone, defaultDuration } = values
  const setName = (v: string) => set({ name: v })
  const setTimezone = (v: string) => set({ timezone: v })
  const setDefaultDuration = (v: number) => set({ defaultDuration: v })
  const [saving, setSaving] = useState(false)
  const [showInviteLock, setShowInviteLock] = useState(false)
  const [showInviteForm, setShowInviteForm] = useState(false)

  const isAdmin = currentMember?.role === 'admin'

  const handleSave = async () => {
    if (!household || !name.trim()) {
      Alert.alert('Error', 'Household name is required.')
      return
    }

    // Send only what the user changed, so fields another admin changed in
    // the meantime are not overwritten with stale local values.
    const changes = changedFields(base, { ...values, name: name.trim() })
    // Show the trimmed name so the form is clean once the save lands.
    set({ name: name.trim() })
    if (Object.keys(changes).length === 0) return

    setSaving(true)

    const payload: Record<string, unknown> = {}
    if (changes.name !== undefined) payload.name = changes.name
    if (changes.timezone !== undefined) payload.timezone = changes.timezone
    if (changes.defaultDuration !== undefined) {
      payload.settings = {
        ...((household.settings as Record<string, unknown>) ?? {}),
        default_event_duration: changes.defaultDuration,
      }
    }

    try {
      await queueMutation('households', 'update', payload, { id: household.id })
      saved(changes)
      await refresh()
      Alert.alert('Saved', 'Household settings updated. Changes will sync when online if needed.')
    } catch (err) {
      Alert.alert(
        'Could not save settings',
        err instanceof Error ? err.message : 'Please try again.'
      )
    } finally {
      setSaving(false)
    }
  }

  const roleLabel = (role: string) => {
    switch (role) {
      case 'admin':
        return 'Admin'
      case 'child':
        return 'Child'
      default:
        return 'Member'
    }
  }

  const roleColor = (role: string) => {
    switch (role) {
      case 'admin':
        return accent
      case 'child':
        return colors.warning
      default:
        return colors.success
    }
  }

  const renderMember = ({ item }: { item: Member }) => (
    <View
      style={styles.memberRow}
      accessible
      accessibilityLabel={`${item.name}, ${roleLabel(item.role)}`}
    >
      <View style={[styles.memberAvatar, { backgroundColor: item.color ?? colors.textTertiary }]}>
        <Text style={styles.memberInitial}>{item.name[0].toUpperCase()}</Text>
      </View>
      <View style={styles.memberInfo}>
        <Text style={styles.memberName}>
          {item.name}
          {item.id === currentMember?.id ? ' (You)' : ''}
        </Text>
        {item.email ? (
          <Text style={styles.memberEmail} numberOfLines={1}>
            {item.email}
          </Text>
        ) : null}
      </View>
      <View style={[styles.roleBadge, { backgroundColor: roleColor(item.role) + '20' }]}>
        <Text style={[styles.roleText, { color: roleColor(item.role) }]}>
          {roleLabel(item.role)}
        </Text>
      </View>
    </View>
  )

  const timezoneChips = (
    <View style={styles.chipRow}>
    {TIMEZONE_OPTIONS.map((tz) => {
      const shortLabel = tz.split('/').pop()?.replace('_', ' ') ?? tz
      return (
        <TouchableOpacity
          key={tz}
          style={[
            styles.chip,
            timezone === tz && { backgroundColor: accent },
            !isAdmin && styles.chipDisabled,
          ]}
          onPress={() => isAdmin && setTimezone(tz)}
          disabled={!isAdmin}
          accessibilityLabel={`Timezone: ${shortLabel}`}
          accessibilityRole="button"
          accessibilityState={{ selected: timezone === tz }}
        >
          <Text
            style={[
              styles.chipText,
              timezone === tz && styles.chipTextActive,
            ]}
          >
            {shortLabel}
          </Text>
        </TouchableOpacity>
      )
    })}
  </View>
  )

  return (
    <ScreenContainer variant="form">
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {isSplit && (
        <Text style={styles.paneTitle} accessibilityRole="header">
          Household Settings
        </Text>
      )}
      {/* Household Name */}
      <View style={styles.field}>
        <Text style={styles.label}>Household Name</Text>
        <TextInput
          style={[styles.input, !isAdmin && styles.readOnly]}
          value={name}
          onChangeText={setName}
          placeholder="Family name"
          editable={isAdmin}
          accessibilityLabel="Household name"
        />
      </View>

      {/* Timezone */}
      <View style={styles.field}>
        <Text style={styles.label}>Timezone</Text>
        {wrapChips ? (
          timezoneChips
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {timezoneChips}
          </ScrollView>
        )}
      </View>

      {/* Default Event Duration */}
      <View style={styles.field}>
        <Text style={styles.label}>Default Event Duration</Text>
        <View style={styles.chipRow}>
          {DURATION_OPTIONS.map((mins) => (
            <TouchableOpacity
              key={mins}
              style={[
                styles.chip,
                defaultDuration === mins && { backgroundColor: accent },
                !isAdmin && styles.chipDisabled,
              ]}
              onPress={() => isAdmin && setDefaultDuration(mins)}
              disabled={!isAdmin}
              accessibilityLabel={`${mins} minutes`}
              accessibilityRole="button"
              accessibilityState={{ selected: defaultDuration === mins }}
            >
              <Text
                style={[
                  styles.chipText,
                  defaultDuration === mins && styles.chipTextActive,
                ]}
              >
                {mins < 60 ? `${mins}m` : `${mins / 60}h`}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Save Button (admin only) */}
      {isAdmin && (
        <TouchableOpacity
          style={[styles.saveButton, { backgroundColor: accent }, (!hasChanges || saving) && styles.saveDisabled]}
          onPress={handleSave}
          disabled={!hasChanges || saving}
          accessibilityLabel="Save household settings"
          accessibilityRole="button"
        >
          {saving ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.saveButtonText}>Save Settings</Text>
          )}
        </TouchableOpacity>
      )}

      {/* Members Section */}
      <View style={styles.membersSection}>
        <View style={styles.membersHeader}>
          <Text style={styles.sectionTitle}>Members ({members.length})</Text>
          {isAdmin && (
            <TouchableOpacity
              style={[styles.inviteButton, { backgroundColor: colors.primaryLight }]}
              onPress={() => setShowInviteLock(true)}
              accessibilityLabel="Invite a new member"
              accessibilityRole="button"
            >
              <Text style={[styles.inviteButtonText, { color: accent }]}>+ Invite</Text>
            </TouchableOpacity>
          )}
        </View>

        {members.map((m) => (
          <View key={m.id}>{renderMember({ item: m })}</View>
        ))}
      </View>

      <ParentalLock
        visible={showInviteLock}
        title="Invite Member"
        onUnlock={() => {
          setShowInviteLock(false)
          setShowInviteForm(true)
        }}
        onCancel={() => setShowInviteLock(false)}
      />

      <InviteMemberModal
        visible={showInviteForm}
        onClose={() => setShowInviteForm(false)}
      />
    </ScrollView>
    </ScreenContainer>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  // Side padding comes from ScreenContainer.
  content: {
    paddingVertical: 20,
    paddingBottom: 40,
  },
  paneTitle: {
    fontSize: 28,
    fontWeight: '700',
    marginBottom: 20,
  },
  field: {
    marginBottom: 20,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#555',
    marginBottom: 8,
  },
  input: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    minHeight: 48,
  },
  readOnly: {
    backgroundColor: '#f0f0f0',
    color: '#888',
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    minHeight: 44,
    justifyContent: 'center',
  },
  chipDisabled: {
    opacity: 0.6,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#666',
  },
  chipTextActive: {
    color: '#fff',
  },
  saveButton: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 32,
    minHeight: 52,
    justifyContent: 'center',
  },
  saveDisabled: {
    opacity: 0.5,
  },
  saveButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  membersSection: {
    marginTop: 8,
  },
  membersHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  inviteButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    minHeight: 44,
    justifyContent: 'center',
  },
  inviteButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
  memberRow: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  memberAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  memberInitial: {
    fontSize: 18,
    fontWeight: '700',
    color: '#fff',
  },
  memberInfo: {
    flex: 1,
  },
  memberName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#1a1a1a',
  },
  memberEmail: {
    fontSize: 12,
    color: '#888',
    marginTop: 2,
  },
  roleBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  roleText: {
    fontSize: 12,
    fontWeight: '600',
  },
})
