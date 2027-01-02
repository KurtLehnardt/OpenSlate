/**
 * The token of the server for Alexa, with the household that a parent connected. It is in the Keychain only, for this
 * device only, so no backup and no sync carries it, and erase and restore delete it (lib/db/kv.ts).
 */
import * as SecureStore from 'expo-secure-store'
import type { Driver } from '../db/driver'
import { SECURE_KEYS, assertSecureReady } from '../db/kv'

export interface AlexaConnection {
  token: string
  /** The copy is only ever made of this household. After joining another one a parent has to connect again. */
  household: string
}

const NAME = SECURE_KEYS.alexaConnection

export async function readAlexaConnection(d: Driver): Promise<AlexaConnection | null> {
  // An entry of an earlier install must not be used.
  await assertSecureReady(d)
  const entry = await SecureStore.getItemAsync(NAME)
  if (entry === null) return null
  try {
    const { token, household } = JSON.parse(entry) as Partial<AlexaConnection>
    return typeof token === 'string' && typeof household === 'string' ? { token, household } : null
  } catch {
    return null
  }
}

export async function saveAlexaConnection(d: Driver, { token, household }: AlexaConnection): Promise<void> {
  await assertSecureReady(d)
  await SecureStore.setItemAsync(NAME, JSON.stringify({ token, household }), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
}

export const removeAlexaConnection = (): Promise<void> => SecureStore.deleteItemAsync(NAME)
