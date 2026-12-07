import type { Database as SharedDatabase } from '@openslate/shared'

/**
 * The generated schema in `@openslate/shared` declares `Functions: never`, so
 * every `supabase.rpc(...)` call would be rejected once the client is typed.
 *
 * This module layers the Postgres functions the mobile app actually calls on
 * top of the shared schema. Keep it in sync with `supabase/migrations/*`.
 */
type SharedTables = SharedDatabase['public']['Tables']
type PushSubscriptions = SharedTables['push_subscriptions']

/**
 * `push_subscriptions` in the shared schema still describes the original
 * Web-Push-only table. Migration 00021 made `endpoint` nullable and 00032 does
 * the same for `p256dh`/`auth`, because a mobile subscription carries an Expo
 * token instead of a browser key pair. Without this the mobile insert is a
 * compile error — and at runtime it was a 23502.
 */
type MobileTables = Omit<SharedTables, 'push_subscriptions'> & {
  push_subscriptions: Omit<PushSubscriptions, 'Row' | 'Insert' | 'Update'> & {
    Row: Omit<PushSubscriptions['Row'], 'endpoint' | 'p256dh' | 'auth'> & {
      endpoint: string | null
      p256dh: string | null
      auth: string | null
    }
    Insert: Omit<PushSubscriptions['Insert'], 'endpoint' | 'p256dh' | 'auth'> & {
      endpoint?: string | null
      p256dh?: string | null
      auth?: string | null
    }
    Update: Omit<PushSubscriptions['Update'], 'endpoint' | 'p256dh' | 'auth'> & {
      endpoint?: string | null
      p256dh?: string | null
      auth?: string | null
    }
  }
}

export type Database = Omit<SharedDatabase, 'public'> & {
  public: Omit<SharedDatabase['public'], 'Functions' | 'Tables'> & {
    Tables: MobileTables
    Functions: {
      /** supabase/migrations/00011_security_fixes.sql */
      deduct_stars: {
        Args: {
          p_member_id: string
          p_reward_id: string
          p_stars_cost: number
        }
        Returns: boolean
      }
      /** supabase/migrations/00032_mobile_push_and_parental_pin.sql */
      verify_parental_pin: {
        Args: {
          p_household_id: string
          p_pin: string
        }
        Returns: boolean
      }
      /** supabase/migrations/00032_mobile_push_and_parental_pin.sql */
      set_parental_pin: {
        Args: {
          p_household_id: string
          p_pin: string | null
        }
        Returns: boolean
      }
      /** supabase/migrations/00034_invite_acceptance.sql */
      get_household_invite: {
        Args: { p_token: string }
        Returns: {
          household_id: string
          household_name: string
          role: string
          expires_at: string
        }[]
      }
      /** supabase/migrations/00034_invite_acceptance.sql */
      accept_household_invite: {
        Args: {
          p_token: string
          p_name?: string | null
          p_color?: string | null
        }
        Returns: {
          household_id: string
          household_name: string | null
          member_id: string
          role: string
          already_member: boolean
        }
      }
      /** supabase/migrations/00002_rls_policies.sql */
      get_user_household_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      /** supabase/migrations/00002_rls_policies.sql */
      is_household_admin: {
        Args: { h_id: string }
        Returns: boolean
      }
    }
  }
}

export type PublicSchema = Database['public']
export type TableName = keyof PublicSchema['Tables']
