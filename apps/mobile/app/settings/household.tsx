import React, { useMemo, useRef, useState } from 'react'
import {
  View,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
} from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import { useHousehold, Member } from '../../contexts/HouseholdContext'
import { AddMemberModal } from '../../components/household/AddMemberModal'
import { MemberAvatar } from '../../components/household/MemberAvatar'
import { memberInitial } from '../../lib/member-avatar'
import { requireAdminAccess, showAdminControls } from '../../lib/pin-guard'
import { useAdminGate, usePinSet } from '../../hooks/useAdminGate'
import { PinNoticeBanner } from '../../components/PinNoticeBanner'
import { getRepos } from '../../lib/db/client'
import { removeMember } from '../../lib/household/edit-member'
import type { Patch } from '../../lib/db/repos/types'
import type { HouseholdRecord } from '../../lib/db/rows'
import { deviceTimeZone } from '../../lib/wallclock'
import { useAppTheme, readableOnLoose, MIN_TAP_TARGET, type Palette } from '../../theme'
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

interface HouseholdSettingsProps {
  /**
   * Set when embedded in the More tab's split view: gate only while this pane
   * is shown, and on deny switch panes instead of navigating back.
   */
  embedded?: { active: boolean; onDeny: () => void }
}

/**
 * An admin area (issue #96): with a parental PIN set, entering asks for it
 * (useAdminGate) unless the unlock window is open, whichever profile is
 * selected. Admin controls are shown to admins, and to every profile when a
 * PIN is set (the PIN decides). Each action re-checks with requireAdminAccess.
 */
export default function HouseholdSettingsScreen({ embedded }: HouseholdSettingsProps = {}) {
  const { household, members, currentMember } = useHousehold()
  const { allowed } = useAdminGate(
    'Household settings',
    embedded ? { active: embedded.active, onDeny: embedded.onDeny } : {}
  )
  const pinSet = usePinSet()
  const isAdmin = showAdminControls(currentMember, pinSet === true)
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { width: windowWidth } = useBreakpoint()
  // Chips wrap from medium up; compact keeps the horizontal scroller.
  const wrapChips = breakpointFor(usePaneWidth() ?? windowWidth) !== 'compact'
  const { isSplit } = useTwoPane()
  const serverDuration =
    ((household?.settings as Record<string, unknown> | null)?.default_event_duration as
      | number
      | undefined) ?? 60
  // Follows local household updates while the form is clean; keeps the
  // user's edits while it is dirty.
  const serverValues = useMemo(
    () => ({
      name: household?.name ?? '',
      timezone: household?.timezone ?? deviceTimeZone(),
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
  const [showAddForm, setShowAddForm] = useState(false)
  // The member being edited stays set while the sheet slides away.
  const [editTarget, setEditTarget] = useState<Member | null>(null)
  const [showEditForm, setShowEditForm] = useState(false)
  // Every admin action re-checks when it runs (not only by hiding its
  // button): the PIN / unlock window when a PIN is set; with no PIN, removing
  // a member still needs an admin profile (read at that moment).
  const memberRef = useRef(currentMember)
  memberRef.current = currentMember
  const gateAction = (reason: string, destructive = false) =>
    requireAdminAccess(reason, destructive ? { destructive: { member: memberRef.current } } : {})
  const onAdd = async () => {
    // The PIN modal is gone when this resolves, so the sheet can open.
    if (await gateAction('Add member')) setShowAddForm(true)
  }
  const onEdit = async (member: Member) => {
    // Another member is an admin action (with no PIN: an admin profile, like
    // Remove). Your own row can change the role too, so an admin asks as well;
    // only a non-admin profile with no PIN skips it, and then the role is
    // read-only. editMember re-checks when it saves.
    const own = member.id === memberRef.current?.id
    if ((!own || isAdmin) && !(await gateAction('Edit member', !own))) return
    setEditTarget(member)
    setShowEditForm(true)
  }
  const onSave = async () => {
    if (await gateAction('Save household settings')) await handleSave()
  }
  const onRemove = async (member: Member) => {
    if (await gateAction('Remove member', true)) confirmRemove(member)
  }
  // The stored zone may be one the short list does not offer (set from the
  // device at onboarding); keep it selectable.
  const timezoneOptions = useMemo(() => {
    const extra = [household?.timezone, timezone].filter(
      (tz): tz is string => !!tz && !TIMEZONE_OPTIONS.includes(tz)
    )
    return [...new Set(extra), ...TIMEZONE_OPTIONS]
  }, [household?.timezone, timezone])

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

    const patch: Patch<HouseholdRecord> = {}
    if (changes.name !== undefined) patch.name = changes.name
    if (changes.timezone !== undefined) patch.timezone = changes.timezone
    // Merged into the stored settings (json_patch), so other keys are kept.
    if (changes.defaultDuration !== undefined) {
      patch.settings = { default_event_duration: changes.defaultDuration }
    }

    try {
      // The repo emits on the db bus, which refreshes HouseholdContext.
      const repos = await getRepos()
      const updated = await repos.households.update(patch)
      if (!updated) throw new Error('No household found.')
      saved(changes)
      Alert.alert('Saved', 'Household settings updated.')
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

  /** The badge label color: the text-grade variant of roleColor. */
  const roleTextColor = (role: string) => {
    switch (role) {
      case 'admin':
        return accent
      case 'child':
        return colors.goldText
      default:
        return colors.successText
    }
  }

  const confirmRemove = (member: Member) => {
    Alert.alert(
      `Remove ${member.name}?`,
      'Their profile is hidden from the household. Completed tasks and earned stars are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            if (!(await gateAction('Remove member', true))) return
            try {
              const repos = await getRepos()
              // Refuses to remove the last admin (MemberEditError), with the reason.
              await removeMember(repos, member.id)
            } catch (err) {
              Alert.alert(
                'Could not remove member',
                err instanceof Error ? err.message : 'Please try again.'
              )
            }
          },
        },
      ]
    )
  }

  const renderMember = ({ item }: { item: Member }) => {
    const label = `${item.name}, ${roleLabel(item.role)}`
    // Admins edit any member; anyone may open their own row (as on the web).
    const canEdit = isAdmin || item.id === currentMember?.id
    const main = (
      <>
        <MemberAvatar
          avatar={item.avatar_url}
          initial={memberInitial(item.name)}
          size={40}
          fill={item.color ?? colors.textTertiary}
          textColor={readableOnLoose(item.color ?? colors.textTertiary)}
          textStyle={styles.memberInitial}
          style={styles.memberAvatar}
        />
        <View style={styles.memberInfo}>
          <Text style={styles.memberName}>
            {item.name}
            {item.id === currentMember?.id ? ' (You)' : ''}
          </Text>
        </View>
        <View style={[styles.roleBadge, { backgroundColor: roleColor(item.role) + '20' }]}>
          <Text style={[styles.roleText, { color: roleTextColor(item.role) }]}>
            {roleLabel(item.role)}
          </Text>
        </View>
      </>
    )
    return (
      <View style={styles.memberRow}>
        {canEdit ? (
          <TouchableOpacity
            style={[styles.memberMain, styles.memberMainTap]}
            onPress={() => void onEdit(item)}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${label}`}
            accessibilityHint="Opens the form to change the name, colour, picture and role"
          >
            {main}
          </TouchableOpacity>
        ) : (
          <View style={styles.memberMain} accessible accessibilityLabel={label}>
            {main}
          </View>
        )}
        {isAdmin && item.id !== currentMember?.id && (
          <TouchableOpacity
            style={styles.removeButton}
            onPress={() => void onRemove(item)}
            accessibilityLabel={`Remove ${item.name}`}
            accessibilityRole="button"
          >
            <Text style={[styles.removeText, { color: colors.dangerText }]}>Remove</Text>
          </TouchableOpacity>
        )}
      </View>
    )
  }

  const timezoneChips = (
    <View style={styles.chipRow}>
    {timezoneOptions.map((tz) => {
      const shortLabel = tz.split('/').pop()?.replace(/_/g, ' ') ?? tz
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
              timezone === tz && [styles.chipTextActive, { color: colors.textOnAccent }],
            ]}
          >
            {shortLabel}
          </Text>
        </TouchableOpacity>
      )
    })}
  </View>
  )

  if (!allowed) {
    // Waiting for the PIN (or leaving after a cancel): show nothing admin-only.
    return (
      <ScreenContainer variant="form">
        <View style={styles.gateWait}>
          <ActivityIndicator color={accent} />
        </View>
      </ScreenContainer>
    )
  }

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
      <PinNoticeBanner />
      {/* Household Name */}
      <View style={styles.field}>
        <Text style={styles.label}>Household Name</Text>
        <TextInput
          style={[styles.input, !isAdmin && styles.readOnly]}
          value={name}
          onChangeText={setName}
          placeholder="Family name"
          placeholderTextColor={colors.placeholder}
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
                  defaultDuration === mins && [styles.chipTextActive, { color: colors.textOnAccent }],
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
          onPress={() => void onSave()}
          disabled={!hasChanges || saving}
          accessibilityLabel="Save household settings"
          accessibilityRole="button"
        >
          {saving ? (
            <ActivityIndicator color={colors.textOnAccent} />
          ) : (
            <Text style={[styles.saveButtonText, { color: colors.textOnAccent }]}>Save Settings</Text>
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
              onPress={() => void onAdd()}
              accessibilityLabel="Add a member"
              accessibilityRole="button"
            >
              <Text style={[styles.inviteButtonText, { color: accent }]}>+ Add</Text>
            </TouchableOpacity>
          )}
        </View>

        {members.map((m) => (
          <View key={m.id}>{renderMember({ item: m })}</View>
        ))}
      </View>

      <AddMemberModal
        visible={showAddForm}
        onClose={() => setShowAddForm(false)}
      />
      <AddMemberModal
        visible={showEditForm}
        member={editTarget}
        canChangeRole={isAdmin}
        onClose={() => setShowEditForm(false)}
      />
    </ScrollView>
    </ScreenContainer>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
  },
  gateWait: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // Side padding comes from ScreenContainer.
  content: {
    paddingVertical: 20,
    paddingBottom: 40,
  },
  paneTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 20,
  },
  field: {
    marginBottom: 20,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 8,
  },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    minHeight: 48,
    color: colors.textPrimary,
  },
  readOnly: {
    backgroundColor: colors.surfaceSecondary,
    color: colors.textSecondary,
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
    backgroundColor: colors.surfaceSecondary,
    minHeight: 44,
    justifyContent: 'center',
  },
  chipDisabled: {
    opacity: 0.6,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  chipTextActive: {
    color: colors.textOnAccent,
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
    color: colors.textOnAccent,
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
    color: colors.textPrimary,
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
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  memberAvatar: {
    marginRight: 12,
  },
  memberInitial: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.white,
  },
  memberInfo: {
    flex: 1,
  },
  memberName: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  memberMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  memberMainTap: {
    minHeight: MIN_TAP_TARGET,
  },
  removeButton: {
    marginLeft: 8,
    paddingHorizontal: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  removeText: {
    fontSize: 14,
    fontWeight: '600',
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
