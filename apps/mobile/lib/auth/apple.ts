import { Platform } from 'react-native'
import { supabase } from '../supabase'

/**
 * Sign in with Apple.
 * Uses expo-apple-authentication for the native Apple Sign-In flow.
 * Required for App Store approval when offering social login.
 */
export async function signInWithApple(): Promise<{ error?: string }> {
  if (Platform.OS !== 'ios') {
    return { error: 'Apple Sign-In is only available on iOS' }
  }

  try {
    const AppleAuth = await import('expo-apple-authentication')

    const credential = await AppleAuth.signInAsync({
      requestedScopes: [
        AppleAuth.AppleAuthenticationScope.EMAIL,
        AppleAuth.AppleAuthenticationScope.FULL_NAME,
      ],
    })

    if (!credential.identityToken) {
      return { error: 'No identity token received from Apple' }
    }

    const { error } = await supabase.auth.signInWithIdToken({
      provider: 'apple',
      token: credential.identityToken,
    })

    if (error) return { error: error.message }
    return {}
  } catch (err: unknown) {
    const isCancel = err instanceof Error && 'code' in err && (err as { code: string }).code === 'ERR_REQUEST_CANCELED'
    if (isCancel) {
      return { error: 'Sign in cancelled' }
    }
    return { error: err instanceof Error ? err.message : 'Apple sign in failed' }
  }
}
