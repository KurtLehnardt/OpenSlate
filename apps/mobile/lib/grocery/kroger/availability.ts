/**
 * Where the Kroger Labs feature is offered and shown, as plain functions. The credentials live in
 * the iOS Keychain with a this-device-only setting, so the feature is offered on iOS only.
 * Turning Labs off must not leave the client secret and refresh token stranded with no way to
 * remove them, so the Grocery store entry stays reachable while any Kroger details exist.
 */
import type { Driver } from '../../db/driver'
import type { KrogerStore } from './client'
import { setKrogerLabs } from './labs'
import { clearStore } from './store'
import type { KrogerStorage } from './storage'

export function krogerSupported(os: string): boolean {
  return os === 'ios'
}

/** More > Tasks & meals > Grocery store: shown while Labs is on, and while Kroger details are still saved after Labs was turned off. */
export function groceryRowVisible(input: { os: string; labsOn: boolean; hasDetails: boolean }): boolean {
  return krogerSupported(input.os) && (input.labsOn || input.hasDetails)
}

/** The Grocery store screen: open while the row is shown, otherwise it sends the user away. */
export function groceryScreenAccess(input: { os: string; labsOn: boolean; hasDetails: boolean }): 'open' | 'redirect' {
  return groceryRowVisible(input) ? 'open' : 'redirect'
}

/** Whether any Kroger credential, token or store is saved on this device. */
export async function hasKrogerDetails(storage: KrogerStorage, saved: KrogerStore | null): Promise<boolean> {
  return saved !== null || (await storage.getCredentials()) !== null || (await storage.getTokens()) !== null
}

/**
 * What the Grocery store screen shows. With Labs off and details still saved, only Disconnect is
 * offered: no way to Connect, save credentials or choose a store while the feature is off.
 */
export function grocerySections(input: { labsOn: boolean }): 'full' | 'disconnect_only' {
  return input.labsOn ? 'full' : 'disconnect_only'
}

export interface TurnOffDeps {
  d: Driver
  storage: KrogerStorage
  /** Forgets the cached client and its in-memory app token. */
  resetClient: () => void
}

/** Turns the Labs switch off. With `removeDetails` it also disconnects: credentials, tokens and the saved store are deleted. */
export async function turnOffKrogerLabs(deps: TurnOffDeps, removeDetails: boolean): Promise<void> {
  await setKrogerLabs(deps.d, false)
  if (!removeDetails) return
  await deps.storage.clearAll()
  await clearStore(deps.d)
  deps.resetClient()
}
