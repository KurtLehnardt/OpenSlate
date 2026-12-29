/** Where the AI settings are shown and what they say, as plain functions (docs/specs/recipe-ideas.md, 5.7). */
import { aiInThisBuild } from './build'
import { CONSENT_VERSION, type AiConsent } from './guard'
import type { ModelInfo, ProviderId, Result } from './types'

/** The key is in the iOS Keychain with a this-device-only setting, so AI is offered on iOS only, like Kroger. */
export const aiSupported = (os: string): boolean => os === 'ios'

/** Whether Settings > Labs offers the switch: not in the first store version (build.ts). */
export const aiOffered = (os: string): boolean => aiSupported(os) && aiInThisBuild()

/**
 * The row in the settings menu and the screen behind it: while the Labs switch is on, and while a key is still
 * saved after it was turned off, so that a key is never left on the device with no way to remove it.
 */
export function aiSettingsVisible(input: { os: string; labsOn: boolean; hasKey: boolean }): boolean {
  return aiSupported(input.os) && (input.labsOn || input.hasKey)
}

/** With the switch off nothing can be set up or tested. What is saved can be removed. */
export const aiSections = (input: { labsOn: boolean }): 'full' | 'remove_only' => (input.labsOn ? 'full' : 'remove_only')

/** `outdated`: a parent agreed, but to an earlier text or another provider, so the guard is closed. */
export type ConsentState = 'given' | 'outdated' | 'none'

export function consentState(consent: AiConsent | null, provider: ProviderId): ConsentState {
  if (!consent) return 'none'
  return consent.provider === provider && consent.version === CONSENT_VERSION ? 'given' : 'outdated'
}

/**
 * What the test found. The test only asks for the list of models, which is free and sends no recipe data. The first
 * words say whether it passed, so that this is not only in a color or a picture.
 */
export function testMessage(result: Result<ModelInfo[]>, chosen: ModelInfo): { works: boolean; text: string } {
  const failed = (text: string) => ({ works: false, text: `Test failed. ${text}` })
  // The general sentences for these two speak of a bill. This request is free.
  if (!result.ok && result.code === 'cancelled') return { works: false, text: 'The test was stopped.' }
  if (!result.ok && result.code === 'timeout') return failed('The AI provider took too long to answer. Please try again later.')
  if (!result.ok) return failed(result.message)
  if (result.value.length === 0) return failed('The key works, but it cannot use any model that OpenSlate needs.')
  if (!result.value.some((m) => m.id === chosen.id)) return failed(`The key works, but it cannot use ${chosen.name}. Choose another model below.`)
  return { works: true, text: `Test passed. The key works, and it can use ${chosen.name}. This test does not show whether your account has credit.` }
}
