import { usePresented } from '../../hooks/usePresented'
import React, { useEffect, useMemo, useState } from 'react'
import {
  View,
  Modal,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
  Alert,
  AccessibilityInfo,
  ActivityIndicator,
  Keyboard,
} from 'react-native'
import { Text, TextInput } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { getDb, getRepos } from '../../lib/db/client'
import { hasPinOrUnknown } from '../../lib/pin'
import { readSelfMemberId } from '../../lib/household/current-member'
import { isPadDevice } from '../../hooks/useDeviceMode'
import { MEMBER_COLORS, nextMemberColor } from '../../lib/member-colors'
import { eventColorOption } from '../../lib/event-colors'
import { useHousehold, type Member } from '../../contexts/HouseholdContext'
import { ADMIN_ACCESS_EXPIRED_MESSAGE, ADMIN_ACCESS_EXPIRED_TITLE, hasAdminAccessNow } from '../../lib/pin-guard'
import {
  MEMBER_EDIT_DENIED_MESSAGE,
  MEMBER_NAME_INPUT_LIMIT,
  MemberEditError,
  editMember,
  lastAdminViolation,
  validateMemberName,
} from '../../lib/household/edit-member'
import { createSubmitGuard } from '../../lib/submit-guard'
import { changedFields } from '../../lib/form-sync'
import { avatarEmoji, avatarName, avatarValue, memberInitial } from '../../lib/member-avatar'
import { AvatarPickerPanel } from './AvatarPicker'
import { MemberAvatar } from './MemberAvatar'
import { useAppTheme, readableOnLoose, MIN_TAP_TARGET, type Palette } from '../../theme'

type Role = Member['role']

/** Matches the role CHECK on members. */
const ROLE_OPTIONS: { value: Role; label: string; hint: string }[] = [
  { value: 'member', label: 'Member', hint: 'Can view and edit household content' },
  { value: 'admin', label: 'Admin', hint: 'Can also manage members, rewards and settings' },
  { value: 'child', label: 'Child', hint: 'Earns stars for chores and redeems rewards' },
]

/**
 * A new member starts as a child, as in onboarding: on a shared display the
 * redeem picker offers children (lib/reward-redeemers.ts), so a child added
 * with the Member role by default could not spend their stars there.
 */
const NEW_MEMBER_ROLE: Role = 'child'

interface AddMemberModalProps {
  visible: boolean
  onClose: () => void
  /** Called with the new member once it is stored. */
  onAdded?: (member: Member) => void
  /**
   * Edit this member instead of adding one (issue #168): the form opens
   * prefilled and Save goes through editMember (lib/household/edit-member.ts),
   * which re-checks admin access and the last-admin rule when it writes.
   */
  member?: Member | null
  /** Called with the member once the edit is stored. */
  onEdited?: (member: Member) => void
  /** Edit mode only: false shows the role read-only (a non-admin editing themselves). Default true. */
  canChangeRole?: boolean
}

/**
 * Adds a profile to the household on this device, or edits one (`member`): a
 * name, a colour, a picture (#257) and a role. No account, invite or email is involved.
 */
export function AddMemberModal({ visible, onClose, onAdded, member, onEdited, canChangeRole = true }: AddMemberModalProps) {
  const modalVisible = usePresented(visible)
  const { household, members, currentMember, currentMemberStored } = useHousehold()
  const editing = member ?? null
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])

  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(MEMBER_COLORS[0])
  const [role, setRole] = useState<Role>(NEW_MEMBER_ROLE)
  // What the sheet was opened with. Save sends only what differs from it, so a value that changed elsewhere meanwhile
  // (sync) is not written back (issue #497).
  const [base, setBase] = useState<{ name: string; color: string; role: Role }>({ name: '', color: '', role: NEW_MEMBER_ROLE })
  // The picture chosen here: an emoji, null for none, undefined while the stored one stands (#257).
  const [picked, setPicked] = useState<string | null | undefined>(undefined)
  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)
  // One save at a time, taken before the first await (lib/submit-guard.ts).
  const [submit] = useState(createSubmitGuard)

  // Fresh form each time the sheet opens (React's "adjust state on prop
  // change" pattern); the colour defaults to one no member uses yet.
  const [wasVisible, setWasVisible] = useState(false)
  if (visible !== wasVisible) {
    setWasVisible(visible)
    if (visible) {
      const opened = {
        name: editing?.name ?? '',
        color: editing?.color ?? nextMemberColor(members.map((m) => m.color)),
        role: editing?.role ?? NEW_MEMBER_ROLE,
      }
      setName(opened.name)
      setRole(opened.role)
      setColor(opened.color)
      setBase({ ...opened, name: opened.name.trim() })
      setPicked(undefined)
      setPicking(false)
    }
  }

  // Only an admin sets roles (as on the web); a new member always may pick one.
  const roleLocked = !!editing && !canChangeRole
  const trimmed = name.trim()
  const emoji = picked === undefined ? avatarEmoji(editing?.avatar_url) : picked
  // The last admin cannot be demoted: say so before Save, not after.
  const roleProblem = editing && role !== base.role ? lastAdminViolation(members, editing.id, role, currentMember?.id) : null
  const nameCheck = validateMemberName(name, { skipLength: !!editing && trimmed === base.name })
  // Said under the field once something is typed; an empty name just keeps Save off.
  const nameProblem = trimmed && !nameCheck.ok ? nameCheck.message : null
  const canSave = nameCheck.ok && !saving && !roleProblem

  // VoiceOver does not read text that appears on its own: say the role problem.
  useEffect(() => {
    if (roleProblem) AccessibilityInfo.announceForAccessibility(roleProblem)
  }, [roleProblem])
  // A colour from outside the palette (set on the web) stays selectable.
  const colorChoices = editing?.color && !MEMBER_COLORS.some((c) => c.toUpperCase() === editing.color.toUpperCase())
    ? [editing.color, ...MEMBER_COLORS]
    : [...MEMBER_COLORS]

  const handleSave = () =>
    submit.run(async () => {
      if (!canSave || !nameCheck.ok) return
      if (editing) {
        // No pre-check here: editMember decides when it writes. A self-edit
        // that keeps the role needs no admin access, so an expired unlock
        // window must not block it; a role change or another member does.
        setSaving(true)
        try {
          const repos = await getRepos()
          // Only the stored profile counts as the actor, never the first-member fallback. With a PIN set, a shared
          // display also needs a tap there (issue #498); without one the profile's role is the gate, as before.
          const stored = currentMemberStored ? currentMember?.id : null
          const actorId = (await hasPinOrUnknown()) ? await readSelfMemberId(await getDb(), stored, { isPad: isPadDevice() }) : stored
          // The gate, validation and last-admin rule run again inside editMember.
          const saved = await editMember(
            repos,
            { id: editing.id, ...changedFields(base, { name: nameCheck.name, color, role }), avatar: picked },
            { actorId }
          )
          onEdited?.(saved)
          onClose()
        } catch (err) {
          if (err instanceof MemberEditError && err.code === 'denied') {
            Alert.alert('Admin access needed', MEMBER_EDIT_DENIED_MESSAGE, [{ text: 'OK', onPress: onClose }])
          } else {
            Alert.alert('Could not save member', err instanceof Error ? err.message : 'Please try again.')
          }
        } finally {
          setSaving(false)
        }
        return
      }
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
        const avatar_url = picked ? avatarValue(picked) : null
        const created = await repos.members.create({ household_id: household.id, name: nameCheck.name, color, role, ...(avatar_url ? { avatar_url } : {}) })
        onAdded?.(created)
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
    <Modal
      visible={modalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      // A swipe down over the pictures leaves them, not the form and what was typed in it.
      onRequestClose={picking ? () => setPicking(false) : handleClose}
    >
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
          <Text style={styles.headerTitle} accessibilityRole="header">{editing ? 'Edit Member' : 'Add Member'}</Text>
          <TouchableOpacity
            onPress={handleSave}
            style={[styles.headerButton, styles.headerButtonRight]}
            disabled={!canSave}
            accessibilityRole="button"
            accessibilityLabel={editing ? 'Save member' : 'Add member'}
            accessibilityState={{ disabled: !canSave, busy: saving }}
          >
            {saving ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <Text style={[styles.saveText, { color: accent }, !canSave && styles.saveTextDisabled]}>{editing ? 'Save' : 'Add'}</Text>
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
            <MemberAvatar
              avatar={emoji ? avatarValue(emoji) : null}
              initial={memberInitial(name)}
              size={72}
              fill={color}
              textColor={readableOnLoose(color)}
              textStyle={styles.avatarInitial}
            />
            <TouchableOpacity
              style={styles.pictureButton}
              onPress={() => {
                // The keyboard of the name would cover the pictures.
                Keyboard.dismiss()
                setPicking(true)
              }}
              accessibilityRole="button"
              accessibilityLabel="Change avatar"
              accessibilityValue={{ text: emoji ? avatarName(emoji) : 'No picture' }}
            >
              <Text style={[styles.pictureText, { color: accent }]}>Change Avatar</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.label}>Name</Text>
          <TextInput
            style={styles.input}
            placeholderTextColor={colors.placeholder}
            value={name}
            onChangeText={setName}
            placeholder="Name"
            accessibilityLabel="Member name"
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={handleSave}
            maxLength={MEMBER_NAME_INPUT_LIMIT}
            autoFocus={!editing}
          />

          {nameProblem && (
            <Text style={[styles.fieldProblem, { color: colors.dangerText }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {nameProblem}
            </Text>
          )}

          <Text style={styles.label}>Colour</Text>
          <View style={styles.colorGrid}>
            {colorChoices.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.colorSwatch, { backgroundColor: c }, color === c && styles.colorSwatchSelected]}
                onPress={() => setColor(c)}
                accessibilityLabel={eventColorOption(c) ? `Color ${eventColorOption(c)?.name}` : 'Custom color'}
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
                style={[styles.roleRow, selected && { borderColor: accent, backgroundColor: colors.primaryLight }, roleLocked && !selected && styles.roleRowLocked]}
                onPress={() => setRole(option.value)}
                disabled={roleLocked}
                accessibilityRole="radio"
                accessibilityLabel={`${option.label}. ${option.hint}`}
                accessibilityState={{ selected, checked: selected, disabled: roleLocked }}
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
          {roleProblem && (
            <Text style={[styles.roleProblem, { color: colors.dangerText }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {roleProblem}
            </Text>
          )}
        </ScrollView>
        {picking ? (
          <AvatarPickerPanel style={StyleSheet.absoluteFill} value={emoji} onPick={setPicked} onClose={() => setPicking(false)} closeLabel="Back" />
        ) : null}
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
  avatarInitial: {
    fontSize: 30,
    fontWeight: '700',
  },
  pictureButton: {
    marginTop: 8,
    paddingHorizontal: 12,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  pictureText: {
    fontSize: 14,
    fontWeight: '600',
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
  roleRowLocked: {
    opacity: 0.5,
  },
  fieldProblem: {
    fontSize: 13,
    marginTop: 6,
  },
  roleProblem: {
    fontSize: 13,
    marginTop: 4,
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
