/**
 * The AI settings of this device in kv (docs/specs/recipe-ideas.md, 5.7): the Labs switch, the provider, the
 * model, the consent and what was used this month. None of it is in a backup or synced. The key is not here:
 * it is in the Keychain, and keys.ts keeps the note that there is one.
 *
 * Nothing here asks who is in front of the device. The screens do that first (spec, section 7).
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvRemove, kvSet } from '../db/kv'
import { aiInThisBuild } from './build'
import { CONSENT_VERSION, type AiConsent, type AiGate } from './guard'
import type { ModelInfo, ProviderId, Usage } from './types'

export const PROVIDER_IDS: readonly ProviderId[] = ['anthropic']
export const DEFAULT_PROVIDER: ProviderId = 'anthropic'

/** Used until a parent picks another one (spec 10.3). */
export const DEFAULT_MODELS: Readonly<Record<ProviderId, ModelInfo>> = {
  anthropic: { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', images: true },
}

const isProvider = (v: unknown): v is ProviderId => PROVIDER_IDS.includes(v as ProviderId)

/** The stored JSON object, or null when there is none or it cannot be read. */
async function readObject(d: Driver, key: (typeof KV_KEYS)[keyof typeof KV_KEYS]): Promise<Record<string, unknown> | null> {
  const text = await kvGet(d, key)
  if (text === null) return null
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// --- The Labs switch ---------------------------------------------------------------------------------

/** False in a build without AI, also when an earlier build on this device had stored it as on. */
export async function isAiLabsOn(d: Driver): Promise<boolean> {
  return aiInThisBuild() && (await kvGet(d, KV_KEYS.aiLabs)) === '1'
}

export async function setAiLabs(d: Driver, on: boolean): Promise<void> {
  if (on) await kvSet(d, KV_KEYS.aiLabs, '1')
  else await kvRemove(d, KV_KEYS.aiLabs)
}

// --- The consent -------------------------------------------------------------------------------------

/** The stored consent, whatever its version. Anything that cannot be read is no consent. */
export async function readAiConsent(d: Driver): Promise<AiConsent | null> {
  const c = await readObject(d, KV_KEYS.aiConsent)
  if (!c || !isProvider(c.provider) || typeof c.version !== 'number' || typeof c.at !== 'string') return null
  return { provider: c.provider, version: c.version, at: c.at }
}

/** A parent read the text of this version of the app and agreed. */
export async function giveAiConsent(d: Driver, provider: ProviderId, now: Date): Promise<void> {
  const consent: AiConsent = { provider, version: CONSENT_VERSION, at: now.toISOString() }
  await kvSet(d, KV_KEYS.aiConsent, JSON.stringify(consent))
}

/** The guard hears of it through the change bus and stops a running request. */
export async function withdrawAiConsent(d: Driver): Promise<void> {
  await kvRemove(d, KV_KEYS.aiConsent)
}

/** What the guard asks right before each request, and again whenever kv changes while one is running. */
export async function readAiGate(d: Driver): Promise<AiGate> {
  return { labsOn: await isAiLabsOn(d), consent: await readAiConsent(d) }
}

// --- The provider and the model ----------------------------------------------------------------------

export async function readAiProvider(d: Driver): Promise<ProviderId> {
  const stored = await kvGet(d, KV_KEYS.aiProvider)
  return isProvider(stored) ? stored : DEFAULT_PROVIDER
}

/** Another provider means another company, so the consent and the model of the old one do not carry over. */
export async function setAiProvider(d: Driver, provider: ProviderId): Promise<void> {
  await d.tx(async (t) => {
    if ((await readAiProvider(t)) === provider) return
    await kvRemove(t, KV_KEYS.aiConsent)
    await kvRemove(t, KV_KEYS.aiModel)
    await kvSet(t, KV_KEYS.aiProvider, provider)
  })
}

/** The chosen model of this provider, or the default one. */
export async function readAiModel(d: Driver, provider: ProviderId): Promise<ModelInfo> {
  const m = await readObject(d, KV_KEYS.aiModel)
  if (!m || m.provider !== provider || typeof m.id !== 'string' || typeof m.name !== 'string') return DEFAULT_MODELS[provider]
  return { id: m.id, name: m.name, images: m.images === true }
}

export async function setAiModel(d: Driver, provider: ProviderId, model: ModelInfo): Promise<void> {
  await kvSet(d, KV_KEYS.aiModel, JSON.stringify({ provider, id: model.id, name: model.name, images: model.images }))
}

// --- What was used this month ------------------------------------------------------------------------

export interface AiUsageMonth {
  /** Requests that were sent, also those that failed or were cancelled. */
  requests: number
  /** As the provider counted them. A cancelled request can cost tokens that nobody told the app about. */
  inputTokens: number
  outputTokens: number
}

const NOTHING_USED: AiUsageMonth = { requests: 0, inputTokens: 0, outputTokens: 0 }
const monthOf = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/** Only the current month is kept. */
export async function readAiUsage(d: Driver, now: Date): Promise<AiUsageMonth> {
  const u = await readObject(d, KV_KEYS.aiUsage)
  if (!u || u.month !== monthOf(now)) return NOTHING_USED
  return { requests: amount(u.requests), inputTokens: amount(u.inputTokens), outputTokens: amount(u.outputTokens) }
}

/**
 * Adds one request. Erase all data stops a running request, which is counted a moment later: by then the household
 * is gone, and nothing about its requests may be written again. No request can start without a household.
 */
export async function addAiUsage(d: Driver, usage: Usage | null, now: Date): Promise<void> {
  await d.tx(async (t) => {
    if ((await kvGet(t, KV_KEYS.onboardingComplete)) !== '1') return
    const before = await readAiUsage(t, now)
    await kvSet(
      t,
      KV_KEYS.aiUsage,
      JSON.stringify({
        month: monthOf(now),
        requests: before.requests + 1,
        inputTokens: before.inputTokens + amount(usage?.inputTokens),
        outputTokens: before.outputTokens + amount(usage?.outputTokens),
      })
    )
  })
}
