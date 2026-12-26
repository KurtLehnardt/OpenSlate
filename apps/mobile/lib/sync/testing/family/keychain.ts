/**
 * expo-secure-store for a process that holds several simulated devices: every call goes to the Keychain of the device
 * that acts now (./household.ts switches it). A test file uses it with
 * `vi.mock('expo-secure-store', () => import('./testing/family/keychain'))`.
 */
export type Keychain = Map<string, string>

let current: Keychain = new Map()

/** Make `keychain` the one the app code reads and writes. */
export function useKeychain(keychain: Keychain): void {
  current = keychain
}

export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 2

export async function getItemAsync(key: string): Promise<string | null> {
  return current.get(key) ?? null
}

export async function setItemAsync(key: string, value: string): Promise<void> {
  current.set(key, value)
}

export async function deleteItemAsync(key: string): Promise<void> {
  current.delete(key)
}
