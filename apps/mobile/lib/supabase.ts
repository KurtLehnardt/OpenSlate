import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import * as SecureStore from 'expo-secure-store'
import { AppState, Platform } from 'react-native'
import type { Database } from './database.types'
import { logError } from './logger'

/**
 * SecureStore has a ~2KB per-item limit on Android, so long values (Supabase
 * sessions with large JWTs) are split across `${key}_chunk_${i}` entries.
 *
 * The chunk count is persisted under `${key}_chunks` so that a session which
 * shrinks (fewer chunks than last time) does not leave stale trailing chunks
 * behind — reading those back would concatenate into corrupted JSON and log
 * the user out silently.
 */
const CHUNK_SIZE = 2048
/** Upper bound used only when scrubbing legacy (count-less) chunk sets. */
const LEGACY_MAX_CHUNKS = 32

const chunkKey = (key: string, i: number) => `${key}_chunk_${i}`
const chunkCountKey = (key: string) => `${key}_chunks`

async function deleteChunksFrom(key: string, startIndex: number, endIndex: number) {
  for (let i = startIndex; i < endIndex; i++) {
    try {
      await SecureStore.deleteItemAsync(chunkKey(key, i))
    } catch {
      // Deleting a non-existent key is not an error we can act on.
    }
  }
}

async function readChunkCount(key: string): Promise<number> {
  const raw = await SecureStore.getItemAsync(chunkCountKey(key))
  const parsed = raw ? Number.parseInt(raw, 10) : NaN
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

export const ExpoSecureStoreAdapter = {
  getItem: async (key: string): Promise<string | null> => {
    const value = await SecureStore.getItemAsync(key)
    if (value) return value

    const count = await readChunkCount(key)
    const chunks: string[] = []

    if (count > 0) {
      // Authoritative path: we know exactly how many chunks belong to this value.
      for (let i = 0; i < count; i++) {
        const chunk = await SecureStore.getItemAsync(chunkKey(key, i))
        if (chunk == null) {
          // A chunk went missing — the value is unrecoverable, so report "no
          // session" rather than handing back truncated JSON.
          logError('secure-store', new Error('Missing session chunk'), { key, index: i, count })
          return null
        }
        chunks.push(chunk)
      }
      return chunks.join('')
    }

    // Legacy path: values written before the chunk count was persisted.
    for (let i = 0; i < LEGACY_MAX_CHUNKS; i++) {
      const chunk = await SecureStore.getItemAsync(chunkKey(key, i))
      if (chunk == null) break
      chunks.push(chunk)
    }
    return chunks.length > 0 ? chunks.join('') : null
  },

  setItem: async (key: string, value: string): Promise<void> => {
    const previousCount = await readChunkCount(key)

    if (value.length <= CHUNK_SIZE) {
      await SecureStore.setItemAsync(key, value)
      // Drop every chunk the previous write may have left behind.
      await deleteChunksFrom(key, 0, Math.max(previousCount, LEGACY_MAX_CHUNKS))
      try {
        await SecureStore.deleteItemAsync(chunkCountKey(key))
      } catch {
        // Non-fatal.
      }
      return
    }

    // Clear the single-value key so getItem does not short-circuit on it.
    try {
      await SecureStore.deleteItemAsync(key)
    } catch {
      // Non-fatal.
    }

    const chunks = value.match(new RegExp(`.{1,${CHUNK_SIZE}}`, 'g')) ?? []
    for (let i = 0; i < chunks.length; i++) {
      await SecureStore.setItemAsync(chunkKey(key, i), chunks[i])
    }
    // Persist the count *after* the chunks so a crash mid-write cannot point
    // the reader at chunks that were never stored.
    await SecureStore.setItemAsync(chunkCountKey(key), String(chunks.length))

    // Remove trailing chunks from a previous, longer value.
    await deleteChunksFrom(key, chunks.length, Math.max(previousCount, LEGACY_MAX_CHUNKS))
  },

  removeItem: async (key: string): Promise<void> => {
    try {
      await SecureStore.deleteItemAsync(key)
    } catch {
      // Non-fatal.
    }
    const count = await readChunkCount(key)
    await deleteChunksFrom(key, 0, Math.max(count, LEGACY_MAX_CHUNKS))
    try {
      await SecureStore.deleteItemAsync(chunkCountKey(key))
    } catch {
      // Non-fatal.
    }
  },
}

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || ''
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || ''

/**
 * False when either EXPO_PUBLIC_SUPABASE_* variable is missing or empty (the
 * local-only OpenSlate build). Then the client below points at an inert
 * placeholder on the reserved .invalid domain: createClient('', '') throws
 * 'supabaseUrl is required' at import time, and expo-router imports every
 * route at launch, so a throw here crashed the app. Callers that still use
 * the client must check this flag and fail closed.
 *
 * Interim: the Supabase purge task deletes this file.
 */
export const supabaseConfigured = !!supabaseUrl && !!supabaseAnonKey

const DISABLED_URL = 'https://openslate-disabled.invalid'
const DISABLED_KEY = 'disabled'

const client = createClient<Database>(
  supabaseConfigured ? supabaseUrl : DISABLED_URL,
  supabaseConfigured ? supabaseAnonKey : DISABLED_KEY,
  {
    auth: {
      storage: ExpoSecureStoreAdapter,
      autoRefreshToken: supabaseConfigured,
      persistSession: supabaseConfigured,
      detectSessionInUrl: false, // CRITICAL for mobile
    },
  }
)

/**
 * Schema-typed Supabase client — use this for all new data access.
 *
 * Every `.from()`/`.rpc()` call made through `db` is checked against the
 * generated schema, which is what makes column/constraint mistakes (missing
 * NOT NULL columns, `jsonb` written as a string, unknown RPCs) compile errors
 * instead of runtime 4xx responses.
 */
export const db = client

/**
 * Untyped alias of the same client.
 *
 * A handful of screens still declare local row interfaces that use `?: string`
 * where the database column is `string | null`, so typing their queries would
 * not compile. They keep using this alias until those interfaces are made
 * null-tolerant; see the PR notes for the exact list.
 *
 * @deprecated Prefer `db`.
 */
export const supabase = client as unknown as SupabaseClient

/**
 * React Native requires the auto-refresh timer to be driven by AppState:
 * background timers are unreliable, so the session must stop refreshing while
 * backgrounded and resume (with an immediate refresh) on foreground.
 * See https://supabase.com/docs/reference/javascript/auth-startautorefresh
 */
if (supabaseConfigured && Platform.OS !== 'web') {
  if (AppState.currentState === 'active') {
    client.auth.startAutoRefresh()
  }

  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      client.auth.startAutoRefresh()
    } else {
      client.auth.stopAutoRefresh()
    }
  })
}
