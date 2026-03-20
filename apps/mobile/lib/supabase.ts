import { createClient } from '@supabase/supabase-js'
import * as SecureStore from 'expo-secure-store'

const MAX_CHUNKS = 10

const ExpoSecureStoreAdapter = {
  getItem: async (key: string): Promise<string | null> => {
    const value = await SecureStore.getItemAsync(key)
    if (value) return value
    // Check for chunked storage (Android 2KB limit workaround)
    const chunks: string[] = []
    for (let i = 0; i < MAX_CHUNKS; i++) {
      const chunk = await SecureStore.getItemAsync(`${key}_chunk_${i}`)
      if (!chunk) break
      chunks.push(chunk)
    }
    return chunks.length > 0 ? chunks.join('') : null
  },
  setItem: async (key: string, value: string): Promise<void> => {
    if (value.length <= 2048) {
      await SecureStore.setItemAsync(key, value)
      // Clean up any old chunks
      for (let i = 0; i < MAX_CHUNKS; i++) {
        await SecureStore.deleteItemAsync(`${key}_chunk_${i}`).catch(() => {})
      }
    } else {
      // Clear single-value key
      await SecureStore.deleteItemAsync(key).catch(() => {})
      // Write chunks
      const chunks = value.match(/.{1,2048}/g) || []
      for (let i = 0; i < chunks.length; i++) {
        await SecureStore.setItemAsync(`${key}_chunk_${i}`, chunks[i])
      }
    }
  },
  removeItem: async (key: string): Promise<void> => {
    await SecureStore.deleteItemAsync(key).catch(() => {})
    for (let i = 0; i < MAX_CHUNKS; i++) {
      await SecureStore.deleteItemAsync(`${key}_chunk_${i}`).catch(() => {})
    }
  },
}

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || ''
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || ''

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: ExpoSecureStoreAdapter,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false, // CRITICAL for mobile
  },
})
