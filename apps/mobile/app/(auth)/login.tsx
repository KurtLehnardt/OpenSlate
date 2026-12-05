import React, { useState } from 'react'
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Alert,
  ActivityIndicator,
} from 'react-native'
import { Link, useLocalSearchParams, useRouter } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { signInWithGoogle } from '../../lib/auth/google'
import { useAppTheme } from '../../theme'
import { useContentStyle } from '../../components/layout/ScreenContainer'

export default function LoginScreen() {
  const { accent } = useAppTheme()
  const contentStyle = useContentStyle('form', 24)
  const router = useRouter()
  // Set by flows that need to resume after sign-in — e.g. opening an invite
  // link while signed out, which previously dropped the token on the floor.
  const { redirect } = useLocalSearchParams<{ redirect?: string }>()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  const resumeAfterLogin = () => {
    // Only follow in-app paths, never an arbitrary URL from a deep link.
    if (redirect && redirect.startsWith('/')) {
      router.replace(redirect as never)
    }
  }

  const handleEmailLogin = async () => {
    if (!email || !password) {
      Alert.alert('Error', 'Please enter email and password')
      return
    }
    setLoading(true)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setLoading(false)
    if (error) {
      Alert.alert('Login Error', error.message)
      return
    }
    resumeAfterLogin()
  }

  const handleGoogleLogin = async () => {
    setLoading(true)
    const { error } = await signInWithGoogle()
    setLoading(false)
    if (error && error !== 'Sign in cancelled') {
      Alert.alert('Google Login Error', error)
      return
    }
    if (!error) resumeAfterLogin()
  }

  const handleAppleLogin = async () => {
    try {
      setLoading(true)
      const AppleAuth = await import('expo-apple-authentication')
      const credential = await AppleAuth.signInAsync({
        requestedScopes: [
          AppleAuth.AppleAuthenticationScope.EMAIL,
          AppleAuth.AppleAuthenticationScope.FULL_NAME,
        ],
      })
      if (credential.identityToken) {
        const { error } = await supabase.auth.signInWithIdToken({
          provider: 'apple',
          token: credential.identityToken,
        })
        if (error) throw error
        resumeAfterLogin()
      }
    } catch (error: unknown) {
      const isCancel = error instanceof Error && 'code' in error && (error as { code: string }).code === 'ERR_REQUEST_CANCELED'
      if (!isCancel) {
        const message = error instanceof Error ? error.message : 'Failed to sign in with Apple'
        Alert.alert('Apple Login Error', message)
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <ScrollView
        contentContainerStyle={[styles.scrollContent, contentStyle]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Text style={[styles.logo, { color: accent }]} accessibilityRole="header">OpenSlate</Text>
          <Text style={styles.subtitle}>Your family calendar</Text>
        </View>

        <View style={styles.form}>
          <Text style={styles.label} nativeID="emailLabel">Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
            accessibilityLabelledBy="emailLabel"
            accessibilityLabel="Email input"
            editable={!loading}
          />

          <Text style={styles.label} nativeID="passwordLabel">Password</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="Your password"
            secureTextEntry
            autoComplete="password"
            textContentType="password"
            accessibilityLabelledBy="passwordLabel"
            accessibilityLabel="Password input"
            editable={!loading}
          />

          <TouchableOpacity
            style={[styles.button, styles.primaryButton, { backgroundColor: accent }]}
            onPress={handleEmailLogin}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="Sign in with email"
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryButtonText}>Sign In</Text>
            )}
          </TouchableOpacity>

          <Link href="/(auth)/forgot-password" asChild>
            <TouchableOpacity
              style={styles.linkButton}
              accessibilityRole="link"
              accessibilityLabel="Forgot password"
            >
              <Text style={[styles.linkText, { color: accent }]}>Forgot password?</Text>
            </TouchableOpacity>
          </Link>

          <View style={styles.divider}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>or</Text>
            <View style={styles.dividerLine} />
          </View>

          <TouchableOpacity
            style={[styles.button, styles.googleButton]}
            onPress={handleGoogleLogin}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="Sign in with Google"
          >
            <Text style={styles.googleButtonText}>Continue with Google</Text>
          </TouchableOpacity>

          {Platform.OS === 'ios' && (
            <TouchableOpacity
              style={[styles.button, styles.appleButton]}
              onPress={handleAppleLogin}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel="Sign in with Apple"
            >
              <Text style={styles.appleButtonText}>Continue with Apple</Text>
            </TouchableOpacity>
          )}

          <View style={styles.signupRow}>
            <Text style={styles.signupText}>Don't have an account? </Text>
            <Link href="/(auth)/signup" asChild>
              <TouchableOpacity accessibilityRole="link">
                <Text style={[styles.signupLink, { color: accent }]}>Sign up</Text>
              </TouchableOpacity>
            </Link>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  scrollContent: { flexGrow: 1, justifyContent: 'center', paddingVertical: 24 }, // side padding from useContentStyle
  header: { alignItems: 'center', marginBottom: 40 },
  logo: { fontSize: 36, fontWeight: 'bold' },
  subtitle: { fontSize: 16, color: '#666', marginTop: 4 },
  form: { width: '100%', maxWidth: 400, alignSelf: 'center' },
  label: { fontSize: 14, fontWeight: '600', color: '#333', marginBottom: 4, marginTop: 12 },
  input: {
    borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 12,
    fontSize: 16, backgroundColor: '#fafafa',
  },
  button: {
    borderRadius: 8, padding: 14, alignItems: 'center', marginTop: 12,
    minHeight: 48, justifyContent: 'center',
  },
  primaryButton: {},
  primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  googleButton: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#ddd' },
  googleButtonText: { color: '#333', fontSize: 16, fontWeight: '600' },
  appleButton: { backgroundColor: '#000' },
  appleButtonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  linkButton: { alignItems: 'center', marginTop: 12, padding: 8 },
  linkText: { fontSize: 14 },
  divider: { flexDirection: 'row', alignItems: 'center', marginVertical: 20 },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#ddd' },
  dividerText: { marginHorizontal: 12, color: '#999', fontSize: 14 },
  signupRow: { flexDirection: 'row', justifyContent: 'center', marginTop: 24 },
  signupText: { color: '#666', fontSize: 14 },
  signupLink: { fontSize: 14, fontWeight: '600' },
})
