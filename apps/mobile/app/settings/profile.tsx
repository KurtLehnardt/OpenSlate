import React, { useMemo, useState } from 'react'
import {
  View,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
  Keyboard,
} from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import { useHousehold } from '../../contexts/HouseholdContext'
import { getDb, getRepos } from '../../lib/db/client'
import { validateMemberName } from '../../lib/household/edit-member'
import { editProfile, profileNeedsAdmin } from '../../lib/household/edit-profile'
import { requireAdminAccess } from '../../lib/pin-guard'
import { isPadDevice } from '../../hooks/useDeviceMode'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { useAppTheme, readableOnLoose, type Palette } from '../../theme'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { useTwoPane } from '../../components/layout/TwoPane'
import { useSyncedForm } from '../../hooks/useSyncedForm'
import { changedFields } from '../../lib/form-sync'
import { avatarEmoji, avatarName, avatarValue, memberInitial } from '../../lib/member-avatar'
import { AvatarPickerSheet } from '../../components/household/AvatarPicker'
import { MemberAvatar } from '../../components/household/MemberAvatar'

export default function ProfileScreen() {
  const { currentMember } = useHousehold()
  // One form per member: what was not saved (name, colour, picture, an open sheet) stays with whoever it was for, also
  // after a profile switch or when the member was removed on another device.
  return <ProfileForm key={currentMember?.id ?? 'none'} />
}

function ProfileForm() {
  const { currentMember } = useHousehold()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const { isSplit } = useTwoPane()
  // Follows local member updates while the form is clean; keeps the user's
  // edits while it is dirty.
  const serverValues = useMemo(
    () => ({
      name: currentMember?.name ?? '',
      color: currentMember?.color ?? (MEMBER_COLORS[0] as string),
      avatar_url: currentMember?.avatar_url ?? null,
    }),
    [currentMember?.name, currentMember?.color, currentMember?.avatar_url]
  )
  const { values, base, set, saved, dirty: hasChanges } = useSyncedForm(serverValues)
  const { name, color, avatar_url } = values
  const emoji = avatarEmoji(avatar_url)
  const [picking, setPicking] = useState(false)
  const setName = (v: string) => set({ name: v })
  const setColor = (v: string) => set({ color: v })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!currentMember || !name.trim()) {
      Alert.alert('Error', 'Name is required.')
      return
    }

    // Send only what the user changed, so a field changed elsewhere in the
    // meantime is not overwritten with a stale local value.
    // The name is compared trimmed on both sides, as the member sheet does: a stored space is not the person's change.
    const trimmed = name.trim()
    const changes = changedFields({ ...base, name: base.name.trim() }, { ...values, name: trimmed })
    // Show the trimmed name, or the stored one when only spaces differ, so the form is clean once the save lands.
    set({ name: changes.name === undefined ? base.name : trimmed })
    if (Object.keys(changes).length === 0) return
    // Said before the PIN is asked for a save that cannot happen.
    if (changes.name !== undefined) {
      const check = validateMemberName(changes.name)
      if (!check.ok) {
        Alert.alert('Could not save profile', check.message)
        return
      }
    }

    setSaving(true)

    try {
      // The members repo emits on the db bus, which refreshes HouseholdContext.
      const [repos, d] = await Promise.all([getRepos(), getDb()])
      const isPad = isPadDevice()
      // On a shared display with nobody chosen this is not "your" profile: the PIN first, as for another member in
      // Settings > Household (issue #498). Cancelled, nothing is changed and the edits stay.
      if (await profileNeedsAdmin(repos, d, currentMember.id, isPad)) {
        // The keyboard of the name would cover the PIN pad.
        Keyboard.dismiss()
        if (!(await requireAdminAccess('Edit member'))) return
      }
      // editProfile checks again when it writes.
      const { avatar_url: chosen, ...fields } = changes
      await editProfile(
        repos,
        d,
        { id: currentMember.id, ...fields, ...(chosen === undefined ? {} : { avatar: avatarEmoji(chosen) }) },
        { isPad }
      )
      saved(changes)
      Alert.alert('Saved', 'Profile updated.')
    } catch (err) {
      Alert.alert(
        'Could not save profile',
        err instanceof Error ? err.message : 'Please try again.'
      )
    } finally {
      setSaving(false)
    }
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
          Profile
        </Text>
      )}
      <View style={styles.avatarSection}>
        <MemberAvatar
          avatar={avatar_url}
          initial={memberInitial(name || currentMember?.name || '')}
          size={88}
          fill={color}
          textColor={readableOnLoose(color)}
          textStyle={styles.avatarInitial}
        />
        <TouchableOpacity
          style={styles.changeAvatarButton}
          onPress={() => {
            // The keyboard of the name would cover the pictures.
            Keyboard.dismiss()
            setPicking(true)
          }}
          accessibilityLabel="Change avatar"
          accessibilityRole="button"
          accessibilityValue={{ text: emoji ? avatarName(emoji) : 'No picture' }}
        >
          <Text style={[styles.changeAvatarText, { color: accent }]}>Change Avatar</Text>
        </TouchableOpacity>
      </View>

      {/* Name */}
      <View style={styles.field}>
        <Text style={styles.label}>Name</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="Your name"
          placeholderTextColor={colors.placeholder}
          autoCapitalize="words"
          accessibilityLabel="Your name"
        />
      </View>

      {/* Color Picker */}
      <View style={styles.field}>
        <Text style={styles.label}>Calendar Color</Text>
        <View style={styles.colorGrid}>
          {MEMBER_COLORS.map((c) => (
            <TouchableOpacity
              key={c}
              style={[
                styles.colorSwatch,
                { backgroundColor: c },
                color === c && styles.colorSwatchSelected,
              ]}
              onPress={() => setColor(c)}
              accessibilityLabel={`Color ${c}`}
              accessibilityRole="button"
              accessibilityState={{ selected: color === c }}
            />
          ))}
        </View>
      </View>

      {/* Save Button */}
      <TouchableOpacity
        style={[styles.saveButton, { backgroundColor: accent }, (!hasChanges || saving) && styles.saveDisabled]}
        onPress={handleSave}
        disabled={!hasChanges || saving}
        accessibilityLabel="Save profile changes"
        accessibilityRole="button"
      >
        {saving ? (
          <ActivityIndicator color={colors.textOnAccent} />
        ) : (
          <Text style={[styles.saveButtonText, { color: colors.textOnAccent }]}>Save Changes</Text>
        )}
      </TouchableOpacity>
    </ScrollView>
    <AvatarPickerSheet
      visible={picking}
      value={emoji}
      onPick={(next) => set({ avatar_url: next ? avatarValue(next) : null })}
      onClose={() => setPicking(false)}
    />
    </ScreenContainer>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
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
    color: colors.textPrimary,
    marginBottom: 20,
  },
  avatarSection: {
    alignItems: 'center',
    marginBottom: 32,
  },
  avatarInitial: {
    fontSize: 36,
    fontWeight: '700',
    color: colors.white,
  },
  changeAvatarButton: {
    marginTop: 12,
    padding: 8,
    minHeight: 44,
    justifyContent: 'center',
  },
  changeAvatarText: {
    fontSize: 14,
    fontWeight: '600',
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
  colorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  colorSwatch: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  colorSwatchSelected: {
    borderWidth: 3,
    borderColor: colors.textPrimary,
  },
  saveButton: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 12,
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
})
