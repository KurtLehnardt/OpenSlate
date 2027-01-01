/**
 * The AI settings of this device in kv (docs/specs/recipe-ideas.md, 5.7): the Labs switch, the provider, an own
 * address, the model, the consent and what was used this month. None of it is in a backup or synced. The key is not here:
 * it is in the Keychain, and keys.ts keeps the note that there is one.
 *
 * Nothing here asks who is in front of the device. The screens do that first (spec, section 7).
 */
import type { Driver } from '../db/driver'
import { KV_KEYS, kvGet, kvRemove, kvSet } from '../db/kv'
import { aiInThisBuild } from './build'
import { readAddress, type OwnAddress } from './address'
import { CONSENT_VERSION, DOCUMENT_CONSENT_VERSION, isConsentFor, type AiConsent, type AiGate } from './guard'
import { PROVIDER_IDS } from './keys'
import { ANSWER_FORMS, originOf, providerOf, type AnswerForm, type CompanyId, type ConsentKind, type ModelInfo, type ProviderId, type ReadsImages, type Receiver, type Usage } from './types'

export const DEFAULT_PROVIDER: ProviderId = 'anthropic'

/** Used until a parent picks another one (spec 10.3). An own address has none: nobody knows what is there. */
export const DEFAULT_MODELS: Readonly<Record<CompanyId, ModelInfo>> = {
  anthropic: { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', images: 'yes' },
  openai: { id: 'gpt-6.2-sol', name: 'gpt-6.2-sol', images: 'yes' },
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
  const documents = c.documents as { version?: unknown; at?: unknown } | null | undefined
  return {
    provider: c.provider,
    version: c.version,
    at: c.at,
    ...(typeof c.origin === 'string' ? { origin: c.origin } : {}),
    ...(typeof documents?.version === 'number' && typeof documents.at === 'string' ? { documents: { version: documents.version, at: documents.at } } : {}),
  }
}

/** A parent read the text of this version of the app for this kind and agreed. What was agreed for the other kind stays, for the same receiver. */
export async function giveAiConsent(d: Driver, to: Receiver, now: Date, kind: ConsentKind = 'recipes'): Promise<void> {
  const origin = originOf(to)
  const at = now.toISOString()
  await d.tx(async (t) => {
    const stored = await readAiConsent(t)
    const before = stored && isConsentFor(stored, to) ? stored : null
    const recipes = kind === 'recipes' ? { version: CONSENT_VERSION, at } : { version: before?.version ?? 0, at: before?.at ?? at }
    const documents = kind === 'documents' ? { version: DOCUMENT_CONSENT_VERSION, at } : before?.documents
    const consent: AiConsent = { provider: providerOf(to), ...recipes, ...(origin === null ? {} : { origin }), ...(documents ? { documents } : {}) }
    await kvSet(t, KV_KEYS.aiConsent, JSON.stringify(consent))
  })
}

/** The guard hears of it through the change bus and stops a running request. */
export async function withdrawAiConsent(d: Driver): Promise<void> {
  await kvRemove(d, KV_KEYS.aiConsent)
}

/** What the guard asks right before each request, and again whenever kv changes while one is running. */
export async function readAiGate(d: Driver): Promise<AiGate> {
  const gate: AiGate = { labsOn: await isAiLabsOn(d), consent: await readAiConsent(d) }
  const to = await readAiReceiver(d)
  if (to === null || typeof to === 'string') return gate
  return { ...gate, own: { address: to, simpler: await readAnswerForm(d) } }
}

// --- The provider -------------------------------------------------------------------------------------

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

// --- An address of the family's own ---------------------------------------------------------------------

/** The stored address, or null when there is none. It is checked as if somebody had just typed it. */
export async function readAiAddress(d: Driver): Promise<OwnAddress | null> {
  const stored = await kvGet(d, KV_KEYS.aiAddress)
  const read = stored === null ? null : readAddress(stored)
  return read?.ok ? read.address : null
}

/** Who would get a request now. Null while an own address is chosen and there is none. */
export async function readAiReceiver(d: Driver): Promise<Receiver | null> {
  const provider = await readAiProvider(d)
  return provider === 'compatible' ? readAiAddress(d) : provider
}

/**
 * Stores the address, or removes it. Another scheme, host or port is somebody else, so the consent does not carry over;
 * another path on the same host is not. The key has to be gone before (components/ai/aiRuntime.ts).
 */
export async function setAiAddress(d: Driver, address: OwnAddress | null): Promise<void> {
  await d.tx(async (t) => {
    const before = await readAiAddress(t)
    if (before && before.base === address?.base) return
    await kvRemove(t, KV_KEYS.aiAnswerForm)
    if ((await readAiProvider(t)) === 'compatible') {
      await kvRemove(t, KV_KEYS.aiModel)
      if (before?.origin !== address?.origin) await kvRemove(t, KV_KEYS.aiConsent)
    }
    if (address) await kvSet(t, KV_KEYS.aiAddress, address.base)
    else await kvRemove(t, KV_KEYS.aiAddress)
  })
}

async function readAnswerForm(d: Driver): Promise<{ model: string; form: AnswerForm } | null> {
  const f = await readObject(d, KV_KEYS.aiAnswerForm)
  const form = ANSWER_FORMS.find((known) => known === f?.form)
  return f && form && typeof f.model === 'string' ? { model: f.model, form } : null
}

/** The service at this address does not know how it was asked for JSON: the next request to this model asks in the next simpler way. */
export async function simplifyAnswerForm(d: Driver, to: OwnAddress, model: string): Promise<void> {
  await d.tx(async (t) => {
    if ((await readAiAddress(t))?.base !== to.base) return
    const now = await readAnswerForm(t)
    const next = ANSWER_FORMS[ANSWER_FORMS.indexOf(now?.model === model ? now.form : 'schema') + 1]
    if (next) await kvSet(t, KV_KEYS.aiAnswerForm, JSON.stringify({ model, form: next }))
  })
}

// --- The model ----------------------------------------------------------------------------------------

/**
 * What was stored about photos. Earlier versions stored true or false, and false also for every model of a list that
 * says nothing. So only for Anthropic, whose list always says it, does false mean no.
 */
function readsImages(stored: unknown, provider: ProviderId): ReadsImages {
  if (stored === 'yes' || stored === 'no') return stored
  if (stored === true) return 'yes'
  return stored === false && provider === 'anthropic' ? 'no' : 'unknown'
}

/** The chosen model of this receiver, or the default one of a company. Null when none was chosen for an own address. */
export async function readAiModel(d: Driver, to: CompanyId): Promise<ModelInfo>
export async function readAiModel(d: Driver, to: Receiver): Promise<ModelInfo | null>
export async function readAiModel(d: Driver, to: Receiver): Promise<ModelInfo | null> {
  const m = await readObject(d, KV_KEYS.aiModel)
  if (!m || m.provider !== providerOf(to) || typeof m.id !== 'string' || typeof m.name !== 'string') return typeof to === 'string' ? DEFAULT_MODELS[to] : null
  return { id: m.id, name: m.name, images: readsImages(m.images, providerOf(to)) }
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
