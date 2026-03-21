import React, { useEffect, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { supabase } from '../../../lib/supabase'

export default function JoinHouseholdScreen() {
  const { token } = useLocalSearchParams<{ token: string }>()
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  interface HouseholdInvite {
    id: string
    household_id: string
    role: string | null
    households?: { name: string } | null
  }
  const [invite, setInvite] = useState<HouseholdInvite | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    loadInvite()
  }, [token])

  const loadInvite = async () => {
    if (!token) {
      setError('Invalid invite link')
      setLoading(false)
      return
    }

    const { data, error: fetchError } = await supabase
      .from('household_invites')
      .select('*, households(name)')
      .eq('token', token)
      .is('accepted_at', null)
      .gt('expires_at', new Date().toISOString())
      .single()

    if (fetchError || !data) {
      setError('This invite is invalid or has expired')
    } else {
      setInvite(data)
    }
    setLoading(false)
  }

  const acceptInvite = async () => {
    setLoading(true)
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      Alert.alert('Error', 'Please sign in first')
      router.replace('/(auth)/login')
      return
    }

    if (!invite) {
      Alert.alert('Error', 'No invite data available')
      setLoading(false)
      return
    }

    // Create member record
    const { error: memberError } = await supabase.from('members').insert({
      household_id: invite.household_id,
      user_id: user.id,
      name: user.user_metadata?.name || user.email?.split('@')[0] || 'New Member',
      email: user.email,
      role: invite.role || 'member',
    })

    if (memberError) {
      Alert.alert('Error', memberError.message)
      setLoading(false)
      return
    }

    // Mark invite as accepted
    await supabase
      .from('household_invites')
      .update({ accepted_at: new Date().toISOString() })
      .eq('id', invite.id)

    Alert.alert('Welcome!', `You've joined ${invite.households?.name || 'the household'}!`, [
      { text: 'OK', onPress: () => router.replace('/(tabs)/calendar') },
    ])
  }

  if (loading) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color="#3B82F6" />
      </View>
    )
  }

  if (error) {
    return (
      <View style={styles.container}>
        <Text style={styles.errorTitle}>Invalid Invite</Text>
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity
          style={styles.button}
          onPress={() => router.replace('/(auth)/login')}
          accessibilityRole="button"
          accessibilityLabel="Go to Login"
        >
          <Text style={styles.buttonText}>Go to Login</Text>
        </TouchableOpacity>
      </View>
    )
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">You're Invited!</Text>
      <Text style={styles.subtitle}>
        Join <Text style={styles.bold}>{invite?.households?.name}</Text> on Skylite
      </Text>
      <Text style={styles.roleText}>Role: {invite?.role || 'member'}</Text>

      <TouchableOpacity
        style={[styles.button, styles.primaryButton]}
        onPress={acceptInvite}
        accessibilityRole="button"
        accessibilityLabel="Accept invite and join household"
      >
        <Text style={styles.primaryButtonText}>Accept Invite</Text>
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
  button: { borderRadius: 8, padding: 14, alignItems: 'center', marginTop: 12, minHeight: 48, width: '100%', maxWidth: 300 },
  primaryButton: { backgroundColor: '#3B82F6' },
  primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  buttonText: { color: '#3B82F6', fontSize: 16, fontWeight: '600' },
  errorTitle: { fontSize: 24, fontWeight: 'bold', color: '#EF4444', marginBottom: 8 },
  errorText: { fontSize: 16, color: '#666', textAlign: 'center', marginBottom: 24 },
})
