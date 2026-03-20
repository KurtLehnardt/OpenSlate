import { supabase } from '../supabase'

/**
 * Initiate Google OAuth with PKCE flow.
 * Uses expo-web-browser to open the OAuth URL.
 * Handles the callback redirect and sets the session.
 */
export async function signInWithGoogle(): Promise<{ error?: string }> {
  try {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: 'skylite://auth/callback',
        skipBrowserRedirect: true,
        queryParams: { prompt: 'consent' },
      },
    })

    if (error) return { error: error.message }
    if (!data?.url) return { error: 'No OAuth URL returned' }

    const WebBrowser = await import('expo-web-browser')
    const result = await WebBrowser.openAuthSessionAsync(
      data.url,
      'skylite://auth/callback'
    )

    if (result.type === 'success' && result.url) {
      // Extract tokens from URL hash fragment
      const url = new URL(result.url)
      const fragment = url.hash.substring(1)
      const params = new URLSearchParams(fragment)
      const accessToken = params.get('access_token')
      const refreshToken = params.get('refresh_token')

      if (accessToken && refreshToken) {
        const { error: sessionError } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        })
        if (sessionError) return { error: sessionError.message }
      } else {
        return { error: 'No tokens in callback URL' }
      }
    } else if (result.type === 'cancel') {
      return { error: 'Sign in cancelled' }
    }

    return {}
  } catch (err: unknown) {
    return { error: err instanceof Error ? err.message : 'Google sign in failed' }
  }
}
