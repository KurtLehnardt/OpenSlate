/**
 * The only way to an AI provider. A request leaves the device only when, at that moment, all of these
 * are true: the Labs switch is on, a parent agreed to the current text for this provider, and a key is
 * saved. Everything else is closed, and so is the guard without a `readGate`: the switch and the consent
 * come with the settings screen.
 *
 * lib/no-cloud-code.test.ts proves that there is no way around it: only this file may import
 * anthropic.ts, and only components/ai/aiRuntime.ts may create a guard and hand it the platform's fetch.
 * That file does not exist yet, so the app has no fetch for AI at all.
 *
 * The guard does not ask for the PIN. The screen that starts a request does that first (spec, section 7).
 */
import { anthropicJson, anthropicModels, anthropicPhoto, isModelId, type AnthropicAccess } from './anthropic'
import { startDeadline } from './deadline'
import { fail } from './errors'
import type { AiKeyReader } from './keys'
import type { AiFetch, ModelInfo, ProviderId, RecipeWriter, Result } from './types'

/** The version of the consent text. Raise it whenever the text or what is sent changes: everybody is asked again. */
export const CONSENT_VERSION = 1

export interface AiConsent {
  provider: ProviderId
  /** The CONSENT_VERSION that was shown. */
  version: number
  /** When a parent agreed, ISO 8601. */
  at: string
}

export interface AiGate {
  /** "AI with your own key" in Labs. */
  labsOn: boolean
  consent: AiConsent | null
}

export const CLOSED_GATE: AiGate = Object.freeze({ labsOn: false, consent: null })

export type ClosedReason = 'labs_off' | 'no_consent' | 'no_key' | 'storage_not_ready'

export interface AiGuardDeps {
  fetchImpl: AiFetch
  keys: AiKeyReader
  /** Reads the switch and the consent. It is called again for every request, right before it is sent. */
  readGate?: () => Promise<AiGate>
}

export interface AiGuard {
  /** Why no request could be sent now, or null when one could. For the screens. */
  closedReason(provider: ProviderId): Promise<ClosedReason | null>
  writer(provider: ProviderId, model: string): RecipeWriter
  /** The models the saved key can use. Free of charge, so it is also the test of a key. */
  listModels(provider: ProviderId, signal: AbortSignal): Promise<Result<ModelInfo[]>>
}

/** One request at a time in the whole app, whatever the number of guards. */
let running = false

export function createAiGuard({ fetchImpl, keys, readGate = async () => CLOSED_GATE }: AiGuardDeps): AiGuard {
  /** The key when everything is open, otherwise the reason. The gate is read last, so it is the newest. */
  async function open(provider: ProviderId): Promise<{ key: string } | { closed: ClosedReason }> {
    try {
      const key = await keys.read(provider)
      const gate = await readGate()
      if (gate.labsOn !== true) return { closed: 'labs_off' }
      if (gate.consent?.provider !== provider || gate.consent.version !== CONSENT_VERSION) return { closed: 'no_consent' }
      return key ? { key } : { closed: 'no_key' }
    } catch {
      return { closed: 'storage_not_ready' }
    }
  }

  /** Every request goes through here. A second one is refused, not queued, and nothing is ever sent twice. */
  async function run<T>(provider: ProviderId, cancel: AbortSignal, call: (access: AnthropicAccess) => Promise<Result<T>>): Promise<Result<T>> {
    if (cancel.aborted) return fail('cancelled')
    if (running) return fail('busy')
    running = true
    const deadline = startDeadline(cancel)
    try {
      // A read that never ends must not keep the app busy, and one that ends too late must not send anything.
      const opened = await deadline.race(open(provider)).catch(() => null)
      if (!opened || deadline.over()) return fail(deadline.over() === 'cancelled' ? 'cancelled' : 'storage_not_ready')
      if ('closed' in opened) return fail(opened.closed === 'storage_not_ready' ? 'storage_not_ready' : 'not_allowed')
      return await call({ fetchImpl, key: opened.key, deadline })
    } catch {
      return fail('invalid_answer')
    } finally {
      deadline.end()
      running = false
    }
  }

  return {
    async closedReason(provider) {
      const deadline = startDeadline(new AbortController().signal)
      try {
        const opened = await deadline.race(open(provider))
        return 'closed' in opened ? opened.closed : null
      } catch {
        return 'storage_not_ready'
      } finally {
        deadline.end()
      }
    },
    writer(provider, model) {
      const withModel = <T>(signal: AbortSignal, call: (access: AnthropicAccess) => Promise<Result<T>>): Promise<Result<T>> =>
        isModelId(model) ? run(provider, signal, call) : Promise.resolve(fail('rejected'))
      return {
        id: provider,
        generateJson: (task, input, signal) => withModel(signal, (access) => anthropicJson(access, model, task, input)),
        readPhoto: (photo, signal) => withModel(signal, (access) => anthropicPhoto(access, model, photo)),
      }
    },
    listModels: (provider, signal) => run(provider, signal, (access) => anthropicModels(access)),
  }
}
