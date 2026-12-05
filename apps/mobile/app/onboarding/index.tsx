import React, { useState } from 'react'
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, Alert, ActivityIndicator,
} from 'react-native'
import { useRouter } from 'expo-router'
import { db } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'
import { useHousehold } from '../../contexts/HouseholdContext'
import { generateId } from '../../lib/utils'
import { logError } from '../../lib/logger'

export default function OnboardingScreen() {
  const { user } = useAuth()
  const { refetch } = useHousehold()
  const router = useRouter()
  const [householdName, setHouseholdName] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [mode, setMode] = useState<'choose' | 'create' | 'join'>('choose')
  const [loading, setLoading] = useState(false)

  const handleCreate = async () => {
    if (!householdName.trim()) {
      Alert.alert('Error', 'Please enter a household name')
      return
    }
    if (!user) {
      Alert.alert('Error', 'You need to be signed in to create a household')
      return
    }
    setLoading(true)

    // The id is generated client-side rather than read back from the insert:
    // the households SELECT policy is `id in (get_user_household_ids())`, and
    // the creator is not a member yet, so `.select().single()` would come back
    // empty and fail with PGRST116.
    const householdId = generateId()

    const { error: hhError } = await db
      .from('households')
      .insert({ id: householdId, name: householdName.trim() })

    if (hhError) {
      logError('onboarding', hhError, { phase: 'create-household' })
      Alert.alert('Error', hhError.message || 'Failed to create household')
      setLoading(false)
      return
    }

    // Create member (the RLS self-insert branch covers the first member of a
    // brand-new household).
    const { error: memberError } = await db.from('members').insert({
      household_id: householdId,
      user_id: user.id,
      name: user.user_metadata?.name || user.email?.split('@')[0] || 'Admin',
      email: user.email,
      role: 'admin',
      color: '#3B82F6',
    })

    if (memberError) {
      logError('onboarding', memberError, { phase: 'create-member', householdId })
      Alert.alert('Error', memberError.message)
      setLoading(false)
      return
    }

    // Without this the context still reports `household === null`, and
    // `useAuthRedirect` would bounce straight back to onboarding.
    await refetch()
    setLoading(false)
    router.replace('/(tabs)/calendar')
  }

  const handleJoin = async () => {
    if (!inviteCode.trim()) {
      Alert.alert('Error', 'Please enter an invite code')
      return
    }
    router.push(`/(auth)/join/${inviteCode.trim()}`)
  }

  if (mode === 'choose') {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">Welcome to OpenSlate!</Text>
        <Text style={styles.subtitle}>How would you like to get started?</Text>

        <TouchableOpacity
          style={[styles.button, styles.primaryButton]}
          onPress={() => setMode('create')}
          accessibilityRole="button"
          accessibilityLabel="Create a Household"
        >
          <Text style={styles.primaryButtonText}>Create a Household</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.button, styles.outlineButton]}
          onPress={() => setMode('join')}
          accessibilityRole="button"
          accessibilityLabel="Join with Invite Code"
        >
          <Text style={styles.outlineButtonText}>Join with Invite Code</Text>
        </TouchableOpacity>
      </View>
    )
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <Text style={styles.title} accessibilityRole="header">
        {mode === 'create' ? 'Name Your Household' : 'Enter Invite Code'}
      </Text>

      {mode === 'create' ? (
        <>
          <TextInput
            style={styles.input}
            value={householdName}
            onChangeText={setHouseholdName}
            placeholder="e.g., The Smith Family"
            autoFocus
            accessibilityLabel="Household name"
          />
          <TouchableOpacity
            style={[styles.button, styles.primaryButton]}
            onPress={handleCreate}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="Create household"
          >
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Create</Text>}
          </TouchableOpacity>
        </>
      ) : (
        <>
          <TextInput
            style={styles.input}
            value={inviteCode}
            onChangeText={setInviteCode}
            placeholder="Paste invite code"
            autoFocus
            autoCapitalize="none"
            accessibilityLabel="Invite code"
          />
          <TouchableOpacity
            style={[styles.button, styles.primaryButton]}
            onPress={handleJoin}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="Join household"
          >
            <Text style={styles.primaryButtonText}>Join</Text>
          </TouchableOpacity>
        </>
      )}

      <TouchableOpacity
        style={styles.backButton}
        onPress={() => setMode('choose')}
        accessibilityRole="button"
        accessibilityLabel="Go back"
      >
        <Text style={styles.backText}>Back</Text>
      </TouchableOpacity>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#fff' },
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 8, textAlign: 'center' },
  subtitle: { fontSize: 16, color: '#666', marginBottom: 32, textAlign: 'center' },
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 12, fontSize: 16, width: '100%', maxWidth: 400, backgroundColor: '#fafafa', marginBottom: 12 },
  button: { borderRadius: 8, padding: 14, alignItems: 'center', marginTop: 12, minHeight: 48, width: '100%', maxWidth: 400 },
  primaryButton: { backgroundColor: '#3B82F6' },
  primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  outlineButton: { borderWidth: 1, borderColor: '#3B82F6' },
  outlineButtonText: { color: '#3B82F6', fontSize: 16, fontWeight: '600' },
  backButton: { marginTop: 24, padding: 8, minHeight: 44, justifyContent: 'center' as const },
  backText: { color: '#999', fontSize: 14 },
})
