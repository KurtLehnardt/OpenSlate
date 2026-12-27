import React, { useMemo, useState } from 'react'
import {
  View,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
} from 'react-native'
import { Text, TextInput } from '../../components/ui/Text'
import { useHousehold } from '../../contexts/HouseholdContext'
import { getRepos } from '../../lib/db/client'
import { MEMBER_COLORS } from '../../lib/member-colors'
import { useAppTheme, readableOnLoose, type Palette } from '../../theme'
import { ScreenContainer } from '../../components/layout/ScreenContainer'
import { useTwoPane } from '../../components/layout/TwoPane'
import { useSyncedForm } from '../../hooks/useSyncedForm'
import { changedFields } from '../../lib/form-sync'

export default function ProfileScreen() {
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
    }),
    [currentMember?.name, currentMember?.color]
  )
  const { values, base, set, saved, dirty: hasChanges } = useSyncedForm(serverValues)
  const { name, color } = values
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
    const changes = changedFields(base, { ...values, name: name.trim() })
    // Show the trimmed name so the form is clean once the save lands.
    set({ name: name.trim() })
    if (Object.keys(changes).length === 0) return

    setSaving(true)

    try {
      // The members repo emits on the db bus, which refreshes HouseholdContext.
      const repos = await getRepos()
      const updated = await repos.members.update(currentMember.id, changes)
      if (!updated) throw new Error('This profile no longer exists.')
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
      {/* Avatar placeholder */}
      <View style={styles.avatarSection}>
        <View style={[styles.avatar, { backgroundColor: color }]}>
          <Text style={[styles.avatarInitial, { color: readableOnLoose(color) }]}>
            {(name || currentMember?.name || '?')[0].toUpperCase()}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.changeAvatarButton}
          onPress={() => Alert.alert('Coming Soon', 'Image picker will be available in a future update.')}
          accessibilityLabel="Change avatar"
          accessibilityRole="button"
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
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    justifyContent: 'center',
    alignItems: 'center',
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
