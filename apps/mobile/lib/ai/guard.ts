/**
 * The only way to an AI provider. A request leaves the device only when, at that moment, all of these
 * are true: the Labs switch is on, a parent agreed to the current text for this receiver, and a key is
 * saved. Everything else is closed, and so is the guard without a `readGate`.
 *
 * A receiver is a company with a fixed host, or an address of the family's own. For an own address the consent counts
 * only for its scheme, host and port, the request goes to the address in the settings of that moment, and a key is not
 * needed, because a computer at home often has none.
 *
 * While a request runs, the guard looks at the switch and the consent again whenever the settings change
 * (`watchGate`). When they no longer allow it, it stops the request as Cancel does.
 *
 * lib/no-cloud-code.test.ts proves that there is no way around it: only this file may import
 * anthropic.ts and openai-compatible.ts, and only components/ai/aiRuntime.ts may create a guard and hand it the platform's fetch.
 *
 * The guard does not ask for the PIN. The screen that starts a request does that first (spec, section 7).
 */
import type { OwnAddress } from './address'
import { anthropicJson, anthropicModels, anthropicPhotos, isModelId } from './anthropic'
import { startDeadline, type Deadline } from './deadline'
import { fail } from './errors'
import type { AiKeyReader } from './keys'
import { openAiJson, openAiModels, openAiPhotos } from './openai-compatible'
import { isModelName, originOf, providerOf, consentFor, type AiFetch, type AnswerForm, type ConsentKind, type ModelInfo, type PhotoTask, type PreparedPhoto, type ProviderId, type Receiver, type RecipeWriter, type Result, type Task, type Tasks, type Usage } from './types'

/** The version of the consent text. Raise it whenever the text or what is sent changes: everybody is asked again. */
export const CONSENT_VERSION = 2
/** The same for the text about documents of the family. It is agreed to on its own, so a change of one asks nobody again for the other. */
export const DOCUMENT_CONSENT_VERSION = 1

export interface AiConsent {
  provider: ProviderId
  /** The CONSENT_VERSION that was shown. 0 when a parent agreed only to the text about documents. */
  version: number
  /** When a parent agreed, ISO 8601. */
  at: string
  /** For an own address: its scheme, host and port. The consent counts for no other one. */
  origin?: string
  /** The consent for documents, with its own version of the text. It counts for the same receiver. */
  documents?: { version: number; at: string }
}

/** The version of the text of this kind that a parent agreed to, and the one that is needed. */
const versionsOf = (consent: AiConsent, kind: ConsentKind) => (kind === 'documents' ? [consent.documents?.version, DOCUMENT_CONSENT_VERSION] : [consent.version, CONSENT_VERSION])
/** Whether a parent agreed to the present text of this kind for this receiver. */
export function isAgreed(consent: AiConsent | null, to: Receiver, kind: ConsentKind): boolean {
  if (!consent || !isConsentFor(consent, to)) return false
  const [given, needed] = versionsOf(consent, kind)
  return given === needed
}

/** Whether this consent is for this receiver. Without its version, which `consentState` tells apart. */
export const isConsentFor = (consent: AiConsent, to: Receiver): boolean => consent.provider === providerOf(to) && (consent.origin ?? null) === originOf(to)

export interface AiGate {
  /** "AI with your own key" in Labs. */
  labsOn: boolean
  consent: AiConsent | null
  /** The own address in the settings, while it is the chosen provider. */
  own?: { address: OwnAddress; simpler: { model: string; form: AnswerForm } | null }
}

export const CLOSED_GATE: AiGate = Object.freeze({ labsOn: false, consent: null })

export type ClosedReason = 'labs_off' | 'no_consent' | 'no_key' | 'storage_not_ready'

export interface AiGuardDeps {
  fetchImpl: AiFetch
  keys: AiKeyReader
  /** Reads the switch and the consent. It is called again for every request, right before it is sent. */
  readGate?: () => Promise<AiGate>
  /** Calls `changed` whenever the switch or the consent may have changed. Gives back how to stop listening. */
  watchGate?: (changed: () => void) => () => void
  /** Told once about each request that was handed to the platform and can cost money, also when it failed. */
  onUsed?: (usage: Usage | null) => Promise<void>
  /** Told when an own address does not know how it was asked for JSON, so that the next request asks in a simpler way. */
  onFormRefused?: (to: OwnAddress, model: string) => Promise<void>
}

export interface AiGuard {
  /** Why no request could be sent now, or null when one could. For the screens. */
  closedReason(to: Receiver, kind?: ConsentKind): Promise<ClosedReason | null>
  writer(to: Receiver, model: string): RecipeWriter
  /** The models the saved key can use. Free of charge, so it is also the test of a key and of an address. */
  listModels(to: Receiver, signal: AbortSignal): Promise<Result<ModelInfo[]>>
  /** Stops the running request, if there is one. For "Remove key": the Keychain does not tell anybody of a change. */
  stop(): void
}

/** One request at a time in the whole app, whatever the number of guards. This is what stops it. */
let running: AbortController | null = null

/** Why the switch and the consent do not allow a request, or null when they do. */
function closedBy(gate: AiGate, to: Receiver, kind: ConsentKind): ClosedReason | null {
  if (gate.labsOn !== true) return 'labs_off'
  if (!isAgreed(gate.consent, to, kind)) return 'no_consent'
  // The settings have another address by now, or none.
  const now = gate.own?.address
  return typeof to !== 'string' && (now?.base !== to.base || now.origin !== to.origin) ? 'no_consent' : null
}

/** Everything one request may use. */
interface Open {
  key: string | null
  own: AiGate['own']
}
interface Access extends Open {
  fetchImpl: AiFetch
  deadline: Deadline
}

/** The requests, each at the provider they are for. */
const CALLS = {
  json: <K extends Task>(to: Receiver, a: Access, model: string, task: K, input: Tasks[K]['input']) =>
    to === 'anthropic' ? anthropicJson({ ...a, key: a.key! }, model, task, input) : openAiJson(openAiAccess(to, a, model), model, task, input),
  photos: <K extends PhotoTask>(to: Receiver, a: Access, model: string, task: K, photos: readonly PreparedPhoto[]) =>
    to === 'anthropic' ? anthropicPhotos({ ...a, key: a.key! }, model, task, photos) : openAiPhotos(openAiAccess(to, a, model), model, task, photos),
  models: (to: Receiver, a: Access) => (to === 'anthropic' ? anthropicModels({ ...a, key: a.key! }) : openAiModels(openAiAccess(to, a))),
}

/** The address comes from the gate, not from the caller: `closedBy` has compared the two. */
function openAiAccess(to: 'openai' | OwnAddress, { fetchImpl, deadline, key, own }: Access, model?: string) {
  const form: AnswerForm = own?.simpler && own.simpler.model === model ? own.simpler.form : 'schema'
  return { fetchImpl, deadline, key, form, to: to === 'openai' ? to : own!.address }
}

const isModelOf = (to: Receiver, model: string) => (to === 'anthropic' ? isModelId(model) : isModelName(model))

export function createAiGuard({ fetchImpl, keys, readGate = async () => CLOSED_GATE, watchGate = () => () => undefined, onUsed, onFormRefused }: AiGuardDeps): AiGuard {
  /** The key when everything is open, otherwise the reason. The gate is read last, so it is the newest. */
  async function open(to: Receiver, kind: ConsentKind): Promise<Open | { closed: ClosedReason }> {
    try {
      const key = (await keys.read(to)) || null
      const gate = await readGate()
      const closed = closedBy(gate, to, kind)
      if (closed) return { closed }
      return key || providerOf(to) === 'compatible' ? { key, own: gate.own } : { closed: 'no_key' }
    } catch {
      return { closed: 'storage_not_ready' }
    }
  }

  /** Every request goes through here. A second one is refused, not queued, and nothing is ever sent twice. */
  async function run<T>(to: Receiver, kind: ConsentKind, cancel: AbortSignal, costs: boolean, call: (access: Access) => Promise<Result<T>>): Promise<Result<T>> {
    if (cancel.aborted) return fail('cancelled')
    if (running) return fail('busy')
    const stopper = new AbortController()
    running = stopper
    const stop = () => stopper.abort()
    cancel.addEventListener('abort', stop)
    // Listening starts before the first look at the gate, so no change falls between the two.
    let unwatch: () => void = () => undefined
    const deadline = startDeadline(stopper.signal)
    let sent = false
    let result: Result<T>
    try {
      unwatch = watchGate(() => {
        // A gate that cannot be read is closed, here as everywhere.
        readGate().then((gate) => closedBy(gate, to, kind) && stop(), stop)
      })
      // A read that never ends must not keep the app busy, and one that ends too late must not send anything.
      const opened = await deadline.race(open(to, kind)).catch(() => null)
      if (!opened) result = fail(deadline.over() === 'cancelled' ? 'cancelled' : 'storage_not_ready')
      else if ('closed' in opened) result = fail(opened.closed === 'storage_not_ready' ? 'storage_not_ready' : 'not_allowed')
      else {
        const noted: AiFetch = (url, init) => {
          sent = true
          return fetchImpl(url, init)
        }
        result = await call({ ...opened, fetchImpl: noted, deadline })
      }
    } catch {
      result = fail('invalid_answer')
    } finally {
      deadline.end()
      unwatch()
      cancel.removeEventListener('abort', stop)
      running = null
    }
    // Counting must neither delay an answer nor lose one.
    if (sent && costs) void onUsed?.(result.usage).catch(() => undefined)
    return result
  }

  return {
    async closedReason(to, kind = 'recipes') {
      const deadline = startDeadline(new AbortController().signal)
      try {
        const opened = await deadline.race(open(to, kind))
        return 'closed' in opened ? opened.closed : null
      } catch {
        return 'storage_not_ready'
      } finally {
        deadline.end()
      }
    },
    writer(to, model) {
      const withModel = async <T>(task: Task | PhotoTask, signal: AbortSignal, call: (access: Access) => Promise<Result<T>>): Promise<Result<T>> => {
        if (!isModelOf(to, model)) return fail('rejected')
        const result = await run(to, consentFor(task), signal, true, call)
        if (!result.ok && result.code === 'form_refused' && typeof to !== 'string') void onFormRefused?.(to, model).catch(() => undefined)
        return result
      }
      return {
        id: providerOf(to),
        generateJson: (task, input, signal) => withModel(task, signal, (access) => CALLS.json(to, access, model, task, input)),
        readPhoto: (photo, signal) => withModel('photo', signal, (access) => CALLS.photos(to, access, model, 'photo', [photo])),
        readRecipe: (photos, signal) => withModel('recipe_photo', signal, (access) => CALLS.photos(to, access, model, 'recipe_photo', photos)),
        readDocument: (photo, signal) => withModel('document_photo', signal, (access) => CALLS.photos(to, access, model, 'document_photo', [photo])),
      }
    },
    listModels: (to, signal) => run(to, 'recipes', signal, false, (access) => CALLS.models(to, access)),
    stop: () => running?.abort(),
  }
}
