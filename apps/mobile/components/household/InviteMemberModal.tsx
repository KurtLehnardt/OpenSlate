// Side-effect polyfill: installs `crypto.getRandomValues` on the RN global.
// Already a declared dependency but previously never imported anywhere.
import 'react-native-get-random-values'

import React, { useEffect, useRef, useState } from 'react'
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
  Share,
  findNodeHandle,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Constants from 'expo-constants'
import * as Linking from 'expo-linking'
import { supabase } from '../../lib/supabase'
import { useHousehold } from '../../contexts/HouseholdContext'
import { useAppTheme, MIN_TAP_TARGET } from '../../theme'

/** Matches the `role in ('admin','member','child')` check on household_invites. */
const ROLE_OPTIONS: { value: 'admin' | 'member' | 'child'; label: string; hint: string }[] = [
  { value: 'member', label: 'Member', hint: 'Can view and edit household content' },
  { value: 'admin', label: 'Admin', hint: 'Can also manage members, rewards and settings' },
  { value: 'child', label: 'Child', hint: 'Limited access, earns stars for tasks' },
]

const INVITE_EXPIRY_DAYS = 7
const TOKEN_BYTES = 32

interface InviteMemberModalProps {
  visible: boolean
  onClose: () => void
}

/**
 * 64 hex chars, matching the web app's `crypto.randomBytes(32).toString('hex')`.
 * Falls back to Math.random only if the polyfill somehow did not install — an
 * invite token is guessable-sensitive, so the fallback is a last resort and the
 * expiry window keeps the blast radius small.
 */
function generateInviteToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES)
  const webCrypto = (globalThis as { crypto?: Crypto }).crypto
  if (webCrypto?.getRandomValues) {
    webCrypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Build the invite link in the *same* shape the web app uses, so there is one
 * invite URL format and not two:
 *
 *   apps/web/src/lib/invites.ts
 *     `${NEXT_PUBLIC_APP_URL}/invite/accept?token=<token>&household=<id>`
 *
 * The `household` parameter is not optional. `(auth)/invite/accept/page.tsx`
 * reads both `token` and `household`, and both `InviteForm` and the
 * `acceptInvite` server action bail with "Invalid invite link" when either is
 * missing — so the old single-parameter URL was a dead link even with an
 * origin configured.
 *
 * `EXPO_PUBLIC_APP_URL` is validated in app.config.ts, which throws when it is
 * unset, so a current build always has an origin here. The env/extra read and
 * the deep-link fallback are kept for the one case the throw cannot cover: a
 * dev client built before the variable existed. Same defensive shape as
 * `resolveProjectId()` in hooks/usePushRegistration.ts.
 */
function buildInviteUrl(token: string, householdId: string): string {
  const extra = Constants.expoConfig?.extra as { appUrl?: string } | undefined
  const webOrigin =
    (typeof extra?.appUrl === 'string' && extra.appUrl) || process.env.EXPO_PUBLIC_APP_URL

  if (webOrigin) {
    return `${webOrigin.replace(/\/+$/, '')}/invite/accept?token=${token}&household=${householdId}`
  }

  // Custom scheme — only resolves on a device that already has Skylite, which
  // is not who an invite is for. Unreachable in any build made after
  // EXPO_PUBLIC_APP_URL became mandatory.
  return Linking.createURL(`/join/${token}`)
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

/**
 * Create a household invite. Ports apps/web/src/lib/invites.ts: a 64-char hex
 * token, a 7-day expiry, and `created_by` set to the *member* id (the column
 * is an FK to members.id, not auth.users).
 *
 * The web app sends no email either — it surfaces the link for the admin to
 * pass along, so this does the same via the native share sheet.
 */
export function InviteMemberModal({ visible, onClose }: InviteMemberModalProps) {
  const { household, currentMember } = useHousehold()
  const { accent, colors } = useAppTheme()

  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'admin' | 'member' | 'child'>('member')
  const [creating, setCreating] = useState(false)
  const [inviteUrl, setInviteUrl] = useState<string | null>(null)
  const shareButtonRef = useRef<React.ElementRef<typeof TouchableOpacity>>(null)

  useEffect(() => {
    if (visible) {
      setEmail('')
      setRole('member')
      setInviteUrl(null)
    }
  }, [visible])

  const handleCreate = async () => {
    if (creating) return

    const trimmed = email.trim().toLowerCase()
    if (!isValidEmail(trimmed)) {
      Alert.alert('Invalid Email', 'Enter the email address of the person you want to invite.')
      return
    }
    if (!household || !currentMember) {
      Alert.alert('No Household', 'You need a household before inviting members.')
      return
    }

    setCreating(true)
    try {
      const token = generateInviteToken()
      const expiresAt = new Date()
      expiresAt.setDate(expiresAt.getDate() + INVITE_EXPIRY_DAYS)

      const { error } = await supabase.from('household_invites').insert({
        household_id: household.id,
        email: trimmed,
        token,
        role,
        expires_at: expiresAt.toISOString(),
        created_by: currentMember.id,
      })
      if (error) throw error

      setInviteUrl(buildInviteUrl(token, household.id))
    } catch (err) {
      Alert.alert(
        'Could not create invite',
        err instanceof Error ? err.message : 'Please try again.'
      )
    } finally {
      setCreating(false)
    }
  }

  const handleShare = async () => {
    if (!inviteUrl) return
    try {
      // iPad presents the share sheet as a popover, which needs an anchor view
      // (iPhone ignores it). Any lookup failure falls back to no anchor.
      let anchor: number | undefined
      try {
        if (Platform.OS === 'ios' && Platform.isPad) {
          anchor = findNodeHandle(shareButtonRef.current) ?? undefined
        }
      } catch {
        anchor = undefined
      }
      await Share.share(
        { message: `Join ${household?.name ?? 'our household'} on OpenSlate: ${inviteUrl}` },
        anchor === undefined ? undefined : { anchor },
      )
    } catch {
      // User dismissed the share sheet — nothing to report.
    }
  }

  const handleClose = () => {
    if (creating) return
    onClose()
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleClose}
    >
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity
            onPress={handleClose}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel={inviteUrl ? 'Done' : 'Cancel'}
          >
            <Text style={styles.cancelText}>{inviteUrl ? 'Done' : 'Cancel'}</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Invite Member</Text>
          <View style={styles.headerButton} />
        </View>

        <ScrollView
          style={styles.form}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          {inviteUrl ? (
            <View style={styles.resultBlock}>
              <View style={[styles.resultIcon, { backgroundColor: colors.successLight }]}>
                <Ionicons name="checkmark-circle" size={36} color={colors.success} />
              </View>
              <Text style={styles.resultTitle}>Invite created</Text>
              <Text style={styles.resultBody}>
                Send this link to {email.trim()}. It expires in {INVITE_EXPIRY_DAYS} days.
              </Text>

              <Text style={styles.linkBox} selectable accessibilityLabel={`Invite link: ${inviteUrl}`}>
                {inviteUrl}
              </Text>

              <TouchableOpacity
                ref={shareButtonRef}
                style={[styles.primaryButton, { backgroundColor: accent }]}
                onPress={handleShare}
                accessibilityRole="button"
                accessibilityLabel="Share invite link"
              >
                <Ionicons name="share-outline" size={18} color={colors.white} />
                <Text style={styles.primaryButtonText}>Share Link</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <Text style={styles.label}>Email</Text>
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="name@example.com"
                accessibilityLabel="Invitee email address"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                autoFocus
              />

              <Text style={styles.label}>Role</Text>
              {ROLE_OPTIONS.map((option) => {
                const selected = role === option.value
                return (
                  <TouchableOpacity
                    key={option.value}
                    style={[
                      styles.roleRow,
                      selected && { borderColor: accent, backgroundColor: colors.primaryLight },
                    ]}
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

              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  { backgroundColor: accent },
                  (creating || !email.trim()) && styles.primaryButtonDisabled,
                ]}
                onPress={handleCreate}
                disabled={creating || !email.trim()}
                accessibilityRole="button"
                accessibilityLabel="Create invite link"
                accessibilityState={{ disabled: creating || !email.trim(), busy: creating }}
              >
                {creating ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <Text style={styles.primaryButtonText}>Create Invite Link</Text>
                )}
              </TouchableOpacity>

              <Text style={styles.hint}>
                OpenSlate does not email the invite. You will get a link to share.
              </Text>
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 16 : 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
    backgroundColor: '#FFF',
  },
  headerButton: {
    minWidth: 72,
    minHeight: MIN_TAP_TARGET,
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: '#1A1A1A',
  },
  cancelText: {
    fontSize: 16,
    color: '#666',
  },
  form: {
    flex: 1,
    padding: 16,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333',
    marginBottom: 6,
    marginTop: 16,
  },
  input: {
    backgroundColor: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    minHeight: MIN_TAP_TARGET,
  },
  roleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E0E0E0',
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
    color: '#1A1A1A',
  },
  roleHint: {
    fontSize: 12,
    color: '#888',
    marginTop: 2,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 24,
    minHeight: 48,
  },
  primaryButtonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '600',
  },
  hint: {
    fontSize: 12,
    color: '#888',
    marginTop: 12,
    textAlign: 'center',
  },
  resultBlock: {
    alignItems: 'center',
    paddingTop: 24,
  },
  resultIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  resultTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: 6,
  },
  resultBody: {
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
    lineHeight: 20,
  },
  linkBox: {
    marginTop: 20,
    backgroundColor: '#FFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    padding: 14,
    fontSize: 13,
    color: '#374151',
    width: '100%',
  },
})
