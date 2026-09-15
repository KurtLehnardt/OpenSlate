import React, { useCallback, useEffect, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import type { MemberRole } from '@skylite/shared'
import { db } from '../../../lib/supabase'
import { useAppTheme } from '../../../theme'

interface HouseholdInvite {
  id: string
  household_id: string
  role: MemberRole | null
  householdName: string | null
}

export default function JoinHouseholdScreen() {
  const { token } = useLocalSearchParams<{ token: string }>()
  const router = useRouter()
  const { accent, colors } = useAppTheme()
  const [loading, setLoading] = useState(true)
  const [accepting, setAccepting] = useState(false)
  const [invite, setInvite] = useState<HouseholdInvite | null>(null)
  const [error, setError] = useState<string | null>(null)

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
      // Two queries rather than a `households(name)` embed: the generated
      // Database types carry no relationship between these tables, and the
      // household row is behind its own RLS policy, so the name is best-effort.
      const { data, error: fetchError } = await db
        .from('household_invites')
        .select('*')
        .eq('token', token)
        .is('accepted_at', null)
        .gt('expires_at', new Date().toISOString())
        .single()

      if (fetchError || !data) {
        setError('This invite is invalid or has expired')
      } else {
        const { data: household } = await db
          .from('households')
          .select('name')
          .eq('id', data.household_id)
          .maybeSingle()

        setInvite({
          id: data.id,
          household_id: data.household_id,
          role: data.role ?? null,
          householdName: household?.name ?? null,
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

      if (!invite) {
        Alert.alert('Error', 'No invite data available')
        return
      }

      const { error: memberError } = await db.from('members').insert({
        household_id: invite.household_id,
        user_id: user.id,
        name: user.user_metadata?.name || user.email?.split('@')[0] || 'New Member',
        email: user.email,
        role: invite.role ?? 'member',
        // `members.color` is NOT NULL; the web accept flow sets it too.
        color: accent,
      })

      if (memberError) {
        Alert.alert('Error', memberError.message)
        return
      }

      await db
        .from('household_invites')
        .update({ accepted_at: new Date().toISOString() })
        .eq('id', invite.id)

      Alert.alert('Welcome!', `You've joined ${invite.householdName || 'the household'}!`, [
        { text: 'OK', onPress: () => router.replace('/(tabs)/calendar') },
      ])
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
        Join <Text style={styles.bold}>{invite?.householdName ?? 'your household'}</Text> on Skylite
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
