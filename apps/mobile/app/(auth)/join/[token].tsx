import React, { useCallback, useEffect, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import type { MemberRole } from '@skylite/shared'
import { db } from '../../../lib/supabase'
import { useAppTheme } from '../../../theme'

interface HouseholdInvite {
  household_id: string
  role: MemberRole | null
  householdName: string | null
}

/**
 * Invite acceptance runs entirely through two SECURITY DEFINER RPCs added in
 * `supabase/migrations/00034_invite_acceptance.sql`.
 *
 * Direct table access cannot work here. 00011 dropped the
 * `Anyone can read invite by token` policy, leaving `household_invites`
 * readable only by household admins — and an invitee is not a member yet, so
 * the old `.from('household_invites').select()` returned zero rows every time
 * and this screen always rendered "invalid or expired". The `members` insert
 * that followed was blocked by RLS for the same reason, omitted the NOT NULL
 * `color` column, and was not atomic with the invite's `accepted_at` stamp.
 *
 * The web app only works because it accepts invites in a server action with a
 * service-role client, which the mobile app has no equivalent of and must not.
 */

export default function JoinHouseholdScreen() {
  const { token } = useLocalSearchParams<{ token: string }>()
  const router = useRouter()
  const { accent, colors } = useAppTheme()
  const [loading, setLoading] = useState(true)
  const [accepting, setAccepting] = useState(false)
  const [invite, setInvite] = useState<HouseholdInvite | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [needsLogin, setNeedsLogin] = useState(false)

  /**
   * Preserve the token across the login round trip.
   *
   * Previously the redirect dropped it entirely, so signing in to accept an
   * invite landed the user on a plain login screen with no way back — the
   * invite was simply lost.
   */
  const goToLogin = useCallback(() => {
    if (token) {
      router.replace({ pathname: '/(auth)/login', params: { redirect: `/join/${token}` } })
    } else {
      router.replace('/(auth)/login')
    }
  }, [router, token])

  const loadInvite = useCallback(async () => {
    if (!token) {
      setError('Invalid invite link')
      setLoading(false)
      return
    }

    setLoading(true)
    try {
      // `get_household_invite` is granted to `authenticated` only, so a
      // signed-out visitor is sent through login first (the token survives the
      // round trip via `goToLogin`) rather than being shown a misleading
      // "invalid invite".
      const {
        data: { session },
      } = await db.auth.getSession()

      if (!session) {
        setNeedsLogin(true)
        setError(null)
        return
      }
      setNeedsLogin(false)

      const { data, error: fetchError } = await db.rpc('get_household_invite', {
        p_token: token,
      })

      // The RPC returns zero rows — not an error — for an unknown, expired, or
      // already-consumed token, so both collapse to one message.
      const row = Array.isArray(data) ? data[0] : null

      if (fetchError || !row) {
        setError('This invite is invalid or has expired')
      } else {
        setInvite({
          household_id: row.household_id,
          role: (row.role as MemberRole | null) ?? null,
          householdName: row.household_name ?? null,
        })
        setError(null)
      }
    } catch {
      setError('Could not load this invite. Check your connection and try again.')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    loadInvite()
  }, [loadInvite])

  const acceptInvite = async () => {
    if (accepting) return
    setAccepting(true)
    try {
      const {
        data: { user },
      } = await db.auth.getUser()

      if (!user) {
        Alert.alert('Sign in required', 'Please sign in to accept this invite.', [
          { text: 'OK', onPress: goToLogin },
        ])
        // Every early return below must clear the busy flag — the original set
        // loading(true) and returned here without resetting it, leaving a
        // permanent spinner.
        return
      }

      if (!token) {
        Alert.alert('Error', 'No invite data available')
        return
      }

      // One round trip, one transaction. The RPC re-validates the token
      // (existence, expiry, not already consumed), creates the membership with
      // a non-null `color`, and stamps `accepted_at` — or does none of it.
      // It is also idempotent: re-opening an already-accepted link for a
      // household you are in returns success rather than a unique-violation.
      const { data, error: acceptError } = await db.rpc('accept_household_invite', {
        p_token: token,
        p_name: user.user_metadata?.name ?? null,
        p_color: accent,
      })

      if (acceptError) {
        // The function raises user-safe messages ("This invite has already been
        // used", "This invite is invalid or has expired"), so they are shown
        // verbatim.
        Alert.alert('Could not join', acceptError.message)
        return
      }

      const householdName = data?.household_name ?? invite?.householdName ?? 'the household'

      Alert.alert(
        data?.already_member ? 'Welcome back!' : 'Welcome!',
        data?.already_member
          ? `You're already a member of ${householdName}.`
          : `You've joined ${householdName}!`,
        [{ text: 'OK', onPress: () => router.replace('/(tabs)/calendar') }]
      )
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not accept the invite.')
    } finally {
      setAccepting(false)
    }
  }

  if (loading) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color={accent} />
      </View>
    )
  }

  if (needsLogin) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">You&apos;re Invited!</Text>
        <Text style={styles.subtitle}>
          Sign in or create an account to join this household. We&apos;ll bring you right back here.
        </Text>
        <TouchableOpacity
          style={[styles.button, styles.primaryButton, { backgroundColor: accent }]}
          onPress={goToLogin}
          accessibilityRole="button"
          accessibilityLabel="Sign in to accept this invite"
        >
          <Text style={styles.primaryButtonText}>Sign In to Continue</Text>
        </TouchableOpacity>
      </View>
    )
  }

  if (error) {
    return (
      <View style={styles.container}>
        <Text style={[styles.errorTitle, { color: colors.danger }]}>Invalid Invite</Text>
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity
          style={[styles.button, styles.primaryButton, { backgroundColor: accent }]}
          onPress={loadInvite}
          accessibilityRole="button"
          accessibilityLabel="Try again"
        >
          <Text style={styles.primaryButtonText}>Try Again</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.button}
          onPress={goToLogin}
          accessibilityRole="button"
          accessibilityLabel="Go to Login"
        >
          <Text style={[styles.buttonText, { color: accent }]}>Go to Login</Text>
        </TouchableOpacity>
      </View>
    )
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">You&apos;re Invited!</Text>
      <Text style={styles.subtitle}>
        Join <Text style={styles.bold}>{invite?.householdName ?? 'your household'}</Text> on OpenSlate
      </Text>
      <Text style={styles.roleText}>Role: {invite?.role || 'member'}</Text>

      <TouchableOpacity
        style={[styles.button, styles.primaryButton, { backgroundColor: accent }, accepting && styles.buttonDisabled]}
        onPress={acceptInvite}
        disabled={accepting}
        accessibilityRole="button"
        accessibilityLabel="Accept invite and join household"
        accessibilityState={{ disabled: accepting, busy: accepting }}
      >
        {accepting ? (
          <ActivityIndicator size="small" color="#fff" />
        ) : (
          <Text style={styles.primaryButtonText}>Accept Invite</Text>
        )}
      </TouchableOpacity>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#fff' },
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 8 },
  subtitle: { fontSize: 18, color: '#666', textAlign: 'center', marginBottom: 8 },
  bold: { fontWeight: 'bold', color: '#333' },
  roleText: { fontSize: 14, color: '#999', marginBottom: 32, textTransform: 'capitalize' },
  button: { borderRadius: 8, padding: 14, alignItems: 'center', justifyContent: 'center', marginTop: 12, minHeight: 48, width: '100%', maxWidth: 300 },
  buttonDisabled: { opacity: 0.6 },
  primaryButton: {},
  primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  buttonText: { fontSize: 16, fontWeight: '600' },
  errorTitle: { fontSize: 24, fontWeight: 'bold', marginBottom: 8 },
  errorText: { fontSize: 16, color: '#666', textAlign: 'center', marginBottom: 24 },
})
