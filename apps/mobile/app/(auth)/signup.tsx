import React, { useState } from 'react'
import {
  Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, Alert, ActivityIndicator,
} from 'react-native'
import { useRouter } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useAppTheme } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'

export default function SignupScreen() {
  const { accent } = useAppTheme()
  const contentStyle = useContentStyle('form', 24)
  const router = useRouter()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSignup = async () => {
    if (!name || !email || !password) {
      Alert.alert('Error', 'Please fill in all fields')
      return
    }
    if (password.length < 6) {
      Alert.alert('Error', 'Password must be at least 6 characters')
      return
    }
    setLoading(true)
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name } },
    })
    setLoading(false)
    if (error) {
      Alert.alert('Signup Error', error.message)
    } else {
      Alert.alert('Success', 'Account created! You can now sign in.', [
        { text: 'OK', onPress: () => router.back() },
      ])
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <ScrollView contentContainerStyle={[styles.scrollContent, contentStyle]} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">Create Account</Text>

        <Text style={styles.label} nativeID="nameLabel">Name</Text>
        <TextInput
          style={styles.input} value={name} onChangeText={setName}
          placeholder="Your name" autoComplete="name" textContentType="name"
          accessibilityLabelledBy="nameLabel" editable={!loading}
        />

        <Text style={styles.label} nativeID="emailLabel">Email</Text>
        <TextInput
          style={styles.input} value={email} onChangeText={setEmail}
          placeholder="you@example.com" keyboardType="email-address"
          autoCapitalize="none" autoComplete="email" textContentType="emailAddress"
          accessibilityLabelledBy="emailLabel" editable={!loading}
        />

        <Text style={styles.label} nativeID="passwordLabel">Password</Text>
        <TextInput
          style={styles.input} value={password} onChangeText={setPassword}
          placeholder="At least 6 characters" secureTextEntry
          autoComplete="new-password" textContentType="newPassword"
          accessibilityLabelledBy="passwordLabel" editable={!loading}
        />

        <TouchableOpacity
          style={[styles.button, styles.primaryButton, { backgroundColor: accent }]}
          onPress={handleSignup} disabled={loading}
          accessibilityRole="button" accessibilityLabel="Create account"
        >
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Create Account</Text>}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  scrollContent: { flexGrow: 1, paddingVertical: 24, paddingTop: 40 }, // side padding from useContentStyle
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 24 },
  label: { fontSize: 14, fontWeight: '600', color: '#333', marginBottom: 4, marginTop: 12 },
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 12, fontSize: 16, backgroundColor: '#fafafa' },
  button: { borderRadius: 8, padding: 14, alignItems: 'center', marginTop: 20, minHeight: 48, justifyContent: 'center' },
  primaryButton: {},
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
})
