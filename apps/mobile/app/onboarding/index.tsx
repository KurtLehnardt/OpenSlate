import React, { useState } from 'react'
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, Alert, ActivityIndicator,
} from 'react-native'
import { useRouter } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'

export default function OnboardingScreen() {
  const { user } = useAuth()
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
    setLoading(true)

    // Create household
    const { data: household, error: hhError } = await supabase
      .from('households')
      .insert({ name: householdName.trim() })
      .select()
      .single()

    if (hhError || !household) {
      Alert.alert('Error', hhError?.message || 'Failed to create household')
      setLoading(false)
      return
    }

    // Create member
    const { error: memberError } = await supabase.from('members').insert({
      household_id: household.id,
      user_id: user?.id,
      name: user?.user_metadata?.name || user?.email?.split('@')[0] || 'Admin',
      email: user?.email,
      role: 'admin',
      color: '#3B82F6',
    })

    setLoading(false)
    if (memberError) {
      Alert.alert('Error', memberError.message)
    } else {
      router.replace('/(tabs)/calendar')
    }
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
        <Text style={styles.title} accessibilityRole="header">Welcome to Skylite!</Text>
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
