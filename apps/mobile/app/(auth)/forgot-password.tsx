import React, { useState } from 'react'
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, Alert, ActivityIndicator,
} from 'react-native'
import { useRouter } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useAppTheme } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'

export default function ForgotPasswordScreen() {
  const { accent } = useAppTheme()
  const contentStyle = useContentStyle('form', 24)
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)

  const handleReset = async () => {
    if (!email) {
      Alert.alert('Error', 'Please enter your email address')
      return
    }
    setLoading(true)
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: 'skylite://auth/callback?type=recovery',
    })
    setLoading(false)
    if (error) {
      Alert.alert('Error', error.message)
    } else {
      Alert.alert('Check Your Email', 'We sent you a password reset link.', [
        { text: 'OK', onPress: () => router.back() },
      ])
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <View style={[styles.content, contentStyle]}>
        <Text style={styles.title} accessibilityRole="header">Reset Password</Text>
        <Text style={styles.description}>
          Enter your email and we'll send you a link to reset your password.
        </Text>

        <Text style={styles.label} nativeID="emailLabel">Email</Text>
        <TextInput
          style={styles.input} value={email} onChangeText={setEmail}
          placeholder="you@example.com" keyboardType="email-address"
          autoCapitalize="none" autoComplete="email"
          accessibilityLabelledBy="emailLabel" editable={!loading}
        />

        <TouchableOpacity
          style={[styles.button, styles.primaryButton, { backgroundColor: accent }]}
          onPress={handleReset} disabled={loading}
          accessibilityRole="button" accessibilityLabel="Send reset link"
        >
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Send Reset Link</Text>}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  content: { flex: 1, paddingVertical: 24, paddingTop: 40 }, // side padding from useContentStyle
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 8 },
  description: { fontSize: 16, color: '#666', marginBottom: 24 },
  label: { fontSize: 14, fontWeight: '600', color: '#333', marginBottom: 4 },
  input: { borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 12, fontSize: 16, backgroundColor: '#fafafa' },
  button: { borderRadius: 8, padding: 14, alignItems: 'center', marginTop: 20, minHeight: 48, justifyContent: 'center' },
  primaryButton: {},
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
})
