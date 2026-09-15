import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { isE2ETestMode } from '@/lib/e2e-helpers'

/**
 * In E2E test mode, returns a chainable mock that resolves every query
 * to { data: [], error: null } (or mock member for .single()).
 */
function createE2EMockAdminClient(): any {
  const mockMember = {
    id: 'e2e-member-001',
    household_id: 'e2e-household-001',
    user_id: 'e2e-user-001',
    name: 'Test User',
    color: '#3B82F6',
    role: 'admin',
    avatar_url: null,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
  }

  function createChainableMock(): any {
    const chain: any = new Promise((resolve) => resolve({ data: [], error: null, count: 0 }))

    const methods = [
      'select', 'insert', 'update', 'upsert', 'delete',
      'eq', 'neq', 'gt', 'gte', 'lt', 'lte',
      'like', 'ilike', 'is', 'in', 'not', 'or', 'and',
      'filter', 'match', 'order', 'limit', 'range',
    ]

    for (const method of methods) {
      chain[method] = () => chain
    }

    chain.single = () => {
      const singlePromise: any = new Promise((resolve) =>
        resolve({ data: mockMember, error: null })
      )
      for (const method of methods) {
        singlePromise[method] = () => singlePromise
      }
      singlePromise.single = () => singlePromise
      singlePromise.maybeSingle = () => singlePromise
      return singlePromise
    }

    chain.maybeSingle = () => {
      const maybePromise: any = new Promise((resolve) =>
        resolve({ data: null, error: null })
      )
      for (const method of methods) {
        maybePromise[method] = () => maybePromise
      }
      maybePromise.single = () => maybePromise
      maybePromise.maybeSingle = () => maybePromise
      return maybePromise
    }

    return chain
  }

  return {
    from: () => createChainableMock(),
    rpc: () => createChainableMock(),
    storage: {
      from: () => ({
        upload: async () => ({ data: { path: '' }, error: null }),
        getPublicUrl: () => ({ data: { publicUrl: '' } }),
        createSignedUrl: async () => ({ data: { signedUrl: '' }, error: null }),
        remove: async () => ({ data: [], error: null }),
      }),
    },
  }
}

/**
 * Creates a Supabase client with the service role key.
 * Bypasses RLS -- use only in server actions after verifying auth.
 */
export function createAdminClient() {
  if (isE2ETestMode()) {
    return createE2EMockAdminClient()
  }

  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}
