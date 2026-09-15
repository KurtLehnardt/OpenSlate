import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { Database } from '@/types/database'
import { isE2ETestMode } from '@/lib/e2e-helpers'

/**
 * In E2E test mode, return a lightweight mock that satisfies the
 * supabase.auth.getUser() calls all server actions perform.
 */
function createE2EMockClient(): any {
  return {
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'e2e-user-001',
            aud: 'authenticated',
            role: 'authenticated',
            email: 'test@skylite.app',
            email_confirmed_at: '2025-01-01T00:00:00Z',
            created_at: '2025-01-01T00:00:00Z',
            updated_at: '2025-01-01T00:00:00Z',
            app_metadata: { provider: 'email', providers: ['email'] },
            user_metadata: {},
          },
        },
        error: null,
      }),
      getSession: async () => ({
        data: {
          session: {
            access_token: 'e2e-mock-access-token',
            token_type: 'bearer',
            expires_in: 3600,
            refresh_token: 'e2e-mock-refresh-token',
            user: { id: 'e2e-user-001', email: 'test@skylite.app' },
          },
        },
        error: null,
      }),
    },
  }
}

export async function createClient() {
  if (isE2ETestMode()) {
    return createE2EMockClient()
  }

  const cookieStore = await cookies()

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing sessions.
          }
        },
      },
    }
  )
}
