import { usePresented } from '../../hooks/usePresented'
import React, { useMemo, useState } from 'react'
import {
  View,
  Text,
  TextInput,
  Modal,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { getRepos } from '../../lib/db/client'
import { MEMBER_COLORS, nextMemberColor } from '../../lib/member-colors'
import { useHousehold, type Member } from '../../contexts/HouseholdContext'
import { ADMIN_ACCESS_EXPIRED_MESSAGE, ADMIN_ACCESS_EXPIRED_TITLE, hasAdminAccessNow } from '../../lib/pin-guard'
import { createSubmitGuard } from '../../lib/submit-guard'
import { useAppTheme, readableOnLoose, MIN_TAP_TARGET, type Palette } from '../../theme'

type Role = Member['role']

/** Matches the role CHECK on members. */
const ROLE_OPTIONS: { value: Role; label: string; hint: string }[] = [
  { value: 'member', label: 'Member', hint: 'Can view and edit household content' },
  { value: 'admin', label: 'Admin', hint: 'Can also manage members, rewards and settings' },
  { value: 'child', label: 'Child', hint: 'Limited access, earns stars for tasks' },
]

interface AddMemberModalProps {
  visible: boolean
  onClose: () => void
  /** Called with the new member once it is stored. */
  onAdded?: (member: Member) => void
}

/**
 * Adds a profile to the household on this device: a name, a colour and a
 * role. No account, invite or email is involved.
 */
export function AddMemberModal({ visible, onClose, onAdded }: AddMemberModalProps) {
  const modalVisible = usePresented(visible)
  const { household, members } = useHousehold()
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])

  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(MEMBER_COLORS[0])
  const [role, setRole] = useState<Role>('member')
  const [saving, setSaving] = useState(false)
  // One save at a time, taken before the first await (lib/submit-guard.ts).
  const [submit] = useState(createSubmitGuard)

  // Fresh form each time the sheet opens (React's "adjust state on prop
  // change" pattern); the colour defaults to one no member uses yet.
  const [wasVisible, setWasVisible] = useState(false)
  if (visible !== wasVisible) {
    setWasVisible(visible)
    if (visible) {
      setName('')
      setRole('member')
      setColor(nextMemberColor(members.map((m) => m.color)))
    }
  }

  const trimmed = name.trim()
  const canSave = !!trimmed && !saving

  const handleSave = () =>
    submit.run(async () => {
      if (!canSave) return
      // Re-checked on submit (issue #96): the unlock window may have expired
      // while the form was open. No PIN prompt here: it cannot be shown over
      // this sheet, so close and ask the user to start again.
      if (!(await hasAdminAccessNow())) {
        Alert.alert(ADMIN_ACCESS_EXPIRED_TITLE, ADMIN_ACCESS_EXPIRED_MESSAGE, [{ text: 'OK', onPress: onClose }])
        return
      }
      if (!household) {
        Alert.alert('No Household', 'Set up a household before adding members.')
        return
      }
      setSaving(true)
      try {
        const repos = await getRepos()
        const member = await repos.members.create({ household_id: household.id, name: trimmed, color, role })
        onAdded?.(member)
        onClose()
      } catch (err) {
        Alert.alert('Could not add member', err instanceof Error ? err.message : 'Please try again.')
      } finally {
        setSaving(false)
      }
    })

  const handleClose = () => {
    if (saving) return
    onClose()
  }

  return (
    <Modal visible={modalVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={handleClose}>
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={handleClose}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Add Member</Text>
          <TouchableOpacity
            onPress={handleSave}
            style={[styles.headerButton, styles.headerButtonRight]}
            disabled={!canSave}
            accessibilityRole="button"
            accessibilityLabel="Add member"
            accessibilityState={{ disabled: !canSave, busy: saving }}
          >
            {saving ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <Text style={[styles.saveText, { color: accent }, !canSave && styles.saveTextDisabled]}>Add</Text>
            )}
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.form}
          contentContainerStyle={styles.formContent}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          <View style={styles.preview}>
            <View style={[styles.avatar, { backgroundColor: color }]}>
              <Text style={[styles.avatarInitial, { color: readableOnLoose(color) }]}>{(trimmed[0] ?? '?').toUpperCase()}</Text>
            </View>
          </View>

          <Text style={styles.label}>Name</Text>
          <TextInput
            style={styles.input}
            placeholderTextColor={colors.textTertiary}
            value={name}
            onChangeText={setName}
            placeholder="Name"
            accessibilityLabel="Member name"
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={handleSave}
            autoFocus
          />

          <Text style={styles.label}>Colour</Text>
          <View style={styles.colorGrid}>
            {MEMBER_COLORS.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.colorSwatch, { backgroundColor: c }, color === c && styles.colorSwatchSelected]}
                onPress={() => setColor(c)}
                accessibilityLabel={`Colour ${c}`}
                accessibilityRole="button"
                accessibilityState={{ selected: color === c }}
              />
            ))}
          </View>

          <Text style={styles.label}>Role</Text>
          {ROLE_OPTIONS.map((option) => {
            const selected = role === option.value
            return (
              <TouchableOpacity
                key={option.value}
                style={[styles.roleRow, selected && { borderColor: accent, backgroundColor: colors.primaryLight }]}
                onPress={() => setRole(option.value)}
                accessibilityRole="radio"
                accessibilityLabel={`${option.label}. ${option.hint}`}
                accessibilityState={{ selected, checked: selected }}
              >
                <Ionicons
                  name={selected ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color={selected ? accent : colors.textTertiary}
                />
                <View style={styles.roleText}>
                  <Text style={styles.roleLabel}>{option.label}</Text>
                  <Text style={styles.roleHint}>{option.hint}</Text>
                </View>
              </TouchableOpacity>
            )
          })}
        </ScrollView>
      </View>
    </Modal>
  )
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 16 : 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  headerButton: {
    minWidth: 72,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  headerButtonRight: {
    alignItems: 'flex-end',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  cancelText: {
    fontSize: 16,
    color: colors.textSecondary,
  },
  saveText: {
    fontSize: 16,
    fontWeight: '600',
  },
  saveTextDisabled: {
    color: colors.textDisabled,
  },
  form: {
    flex: 1,
  },
  formContent: {
    padding: 16,
    paddingBottom: 40,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  preview: {
    alignItems: 'center',
    marginTop: 8,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarInitial: {
    fontSize: 30,
    fontWeight: '700',
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 6,
    marginTop: 16,
  },
  input: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.textPrimary,
    minHeight: MIN_TAP_TARGET,
  },
  colorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  colorSwatch: {
    width: MIN_TAP_TARGET,
    height: MIN_TAP_TARGET,
    borderRadius: MIN_TAP_TARGET / 2,
  },
  colorSwatchSelected: {
    borderWidth: 3,
    borderColor: colors.textPrimary,
  },
  roleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginBottom: 8,
    minHeight: MIN_TAP_TARGET,
  },
  roleText: {
    flex: 1,
  },
  roleLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  roleHint: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
})
