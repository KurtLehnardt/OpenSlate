/**
 * Requests in the format of OpenAI's Chat Completions, to OpenAI itself and to an address of the family's own: a service
 * such as Groq or NVIDIA, a proxy, or a program such as Ollama on a computer at home.
 *
 * Only guard.ts may import this file (lib/no-cloud-code.test.ts). Nothing here reads the Keychain, a setting or the
 * database, and nothing is logged or thrown: every outcome is a Result, and a failure holds fixed text only.
 *
 * Read in the documentation on 2026-12-29 (the links are in docs/specs/recipe-ideas.md, 10.4):
 * - OpenAI: `max_completion_tokens` has replaced `max_tokens`, which its reasoning models refuse, and it covers the
 *   thinking too. `store: false` keeps the answer out of the stored completions. A refusal is in `message.refusal`.
 * - Groq: a strict schema works with some models only. JSON mode works with all, and the prompt then has to ask for JSON.
 *   When the model does not keep to a schema that is not strict, Groq answers with HTTP 400 after the work was done.
 * - NVIDIA: the parameters differ from model to model. `max_tokens` is documented, `response_format` is not, and
 *   `content`, `usage` and `finish_reason` can be null.
 * - Ollama: supports `response_format` and `max_tokens`, and needs no key.
 * - Photos: all of them take a JPEG as a `data:` address in `image_url`. Groq takes 3 or 5 of them, depending on the model.
 *   Which model takes photos is said in the list of OpenRouter (`architecture.input_modalities`) and of Mistral
 *   (`capabilities.vision`), and in no other. None documents an error for a model without them (photo-refusal.ts).
 * So an own address gets only what all of them know. Whether it knows the schema shows only in its answer: when it
 * refuses the form, the result is `form_refused`, and the next request, which a person starts, uses a simpler one.
 */
import { readAddress, type OwnAddress } from './address'
import { fail, type AiErrorCode } from './errors'
import { areSendablePhotos, photoParts, promptFor, type Prompt } from './payload'
import { photoRefusal } from './photo-refusal'
import { PHOTO_READERS, SCHEMAS, readAnswer } from './schemas'
import { list, parse, record, send as sendTo, string, type Answer, type Connection } from './transport'
import { isModelName, providerOf, type AnswerForm, type ModelInfo, type PhotoAnswers, type PhotoTask, type PreparedPhoto, type ReadsImages, type Receiver, type Result, type Task, type Tasks, type Usage } from './types'

const OPENAI = { base: 'https://api.openai.com/v1', origin: 'https://api.openai.com' }

/**
 * The most tokens an answer may cost, thinking included. It is lower for an own address: free plans limit the tokens of
 * a minute (Groq: 8000 for several models), and a small model at home has little room.
 */
export const OPENAI_MAX_TOKENS: Readonly<Record<Task | PhotoTask, number>> = { plan: 8000, recipe: 8000, document: 8000, photo: 4000, recipe_photo: 8000, document_photo: 8000 }
export const OWN_MAX_TOKENS: Readonly<Record<Task | PhotoTask, number>> = { plan: 4000, recipe: 4000, document: 4000, photo: 2000, recipe_photo: 4000, document_photo: 4000 }

/** What a call needs. The guard gives it for one request only. */
export interface OpenAiAccess extends Connection {
  to: Exclude<Receiver, 'anthropic'>
  /** Null for an own address without a key. */
  key: string | null
  /** How an own address is asked for JSON. OpenAI always gets the schema. */
  form: AnswerForm
}

/** Words of a service that does not know how it was asked for JSON. */
const FORM_UNKNOWN = /response[_ ]?format|json[_ ](?:schema|object|mode)|structured[_ ]outputs?/i
/** Words of a service that knows it, but whose model did not keep to it. */
const FORM_NOT_KEPT = /json_validate_failed|does not match the expected schema|failed to (?:generate|validate) json/i
const NO_CREDIT = /^(?:insufficient_quota|credit_balance_exhausted|[a-z_]+_(?:spend|usage)_limit_exceeded)$/
const TOO_LONG_FOR_MODEL = /context_length_exceeded|maximum context length/i

/** The code for a status other than 200. The service's words are only compared here, never passed on. */
const codeFor =
  ({ to, key, form }: OpenAiAccess, isList: boolean, photosTo: string | null) =>
  (status: number, text: string): AiErrorCode => {
    const own = providerOf(to) === 'compatible'
    const error = record(parse(text).error)
    const words = text.slice(0, 5000)
    if (isList && own && (status === 404 || status === 405 || status === 501)) return 'no_model_list'
    const isBad = status === 400 || status === 422
    if (isBad && FORM_NOT_KEPT.test(words)) return 'invalid_answer'
    if (isBad && own && !isList && form !== 'text' && FORM_UNKNOWN.test(words)) return 'form_refused'
    const photo = photosTo === null ? null : photoRefusal(status, words, photosTo)
    if (photo) return photo
    if (isBad) {
      return TOO_LONG_FOR_MODEL.test(words) ? 'too_large' : 'rejected'
    }
    if (status === 401 || status === 403) return key === null ? 'key_needed' : 'key_refused'
    if (status === 402) return 'no_credit'
    if (status === 413) return 'too_large'
    if (status === 429) return NO_CREDIT.test(string(error.code)) || NO_CREDIT.test(string(error.type)) ? 'no_credit' : 'busy'
    // 498 is Groq's "capacity exceeded", 529 is used by others for the same.
    if (status === 498 || status === 503 || status === 529) return 'busy'
    if (status > 403 && status < 500) return 'rejected'
    if (status === 504) return 'timeout'
    return 'provider_problem'
  }

/** True when every part of the address is what reading it again gives. */
function isWhole(to: OwnAddress): boolean {
  const again = readAddress(to.base)
  return again.ok && again.address.base === to.base && again.address.origin === to.origin
}

/** Sends one request, once. `path` is always one of the fixed paths below. */
async function send(access: OpenAiAccess, method: 'GET' | 'POST', path: string, body?: object, photosTo: string | null = null): Promise<Answer> {
  const { to, key, fetchImpl, deadline } = access
  // The last look before the address is used: a wrong one is refused here, whoever handed it over.
  if (to !== 'openai' && !isWhole(to)) return fail('not_allowed')
  const { base, origin } = to === 'openai' ? OPENAI : to
  return sendTo(
    { fetchImpl, deadline },
    {
      method,
      origin,
      path: base.slice(origin.length) + path,
      headers: key === null ? {} : { Authorization: `Bearer ${key}` },
      body,
      codeFor: codeFor(access, method === 'GET', photosTo),
      unreachable: to !== 'openai' && to.local ? 'home_not_reached' : 'no_internet',
    }
  )
}

/** The tokens as the service counted them, or null: some count nothing. */
function usageOf(body: Record<string, unknown>): Usage | null {
  const { prompt_tokens: input, completion_tokens: output } = record(body.usage)
  const counted = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
  return counted(input) && counted(output) ? { inputTokens: input, outputTokens: output } : null
}

function askFor(form: AnswerForm, task: Task | PhotoTask): object {
  if (form === 'text') return {}
  return { response_format: form === 'json' ? { type: 'json_object' } : { type: 'json_schema', json_schema: { name: task, strict: true, schema: SCHEMAS[task] } } }
}

/** Sends one message and reads the JSON of its answer with `read`. */
async function ask<T>(access: OpenAiAccess, model: string, task: Task | PhotoTask, messages: object[], read: (raw: string) => T | undefined): Promise<Result<T>> {
  const body =
    access.to === 'openai'
      ? { model, max_completion_tokens: OPENAI_MAX_TOKENS[task], store: false, messages, ...askFor('schema', task) }
      : { model, max_tokens: OWN_MAX_TOKENS[task], messages, ...askFor(access.form, task) }
  const answer = await send(access, 'POST', '/chat/completions', body, task in PHOTO_READERS ? model : null)
  if (!answer.ok) return answer
  const usage = usageOf(answer.body)
  const choice = record(list(answer.body.choices)[0])
  const message = record(choice.message)
  if (string(message.refusal) !== '') return fail('refused', usage)
  switch (choice.finish_reason) {
    case 'stop':
      break
    case 'length':
      return fail('too_long', usage)
    case 'content_filter':
      return fail('refused', usage)
    default:
      // A tool call, null, and any reason this version does not know.
      return fail('invalid_answer', usage)
  }
  const value = read(string(message.content))
  return value === undefined ? fail('invalid_answer', usage) : { ok: true, value, usage }
}

export async function openAiJson<K extends Task>(access: OpenAiAccess, model: string, task: K, input: Tasks[K]['input']): Promise<Result<Tasks[K]['answer']>> {
  let prompt: Prompt
  try {
    prompt = promptFor(task, input, providerOf(access.to))
  } catch {
    return fail('not_prepared')
  }
  const messages = [
    { role: 'system', content: prompt.system },
    { role: 'user', content: prompt.user },
  ]
  return ask(access, model, task, messages, (raw) => readAnswer(task, raw, input))
}

export async function openAiPhotos<K extends PhotoTask>(access: OpenAiAccess, model: string, task: K, photos: readonly PreparedPhoto[]): Promise<Result<PhotoAnswers[K]>> {
  if (!areSendablePhotos(task, photos)) return fail('photo_not_sendable')
  const content = photoParts(task, photos.length, providerOf(access.to)).map((part) =>
    'text' in part ? { type: 'text', text: part.text } : { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${photos[part.photo].jpegBase64}` } }
  )
  return ask(access, model, task, [{ role: 'user', content }], PHOTO_READERS[task])
}

/**
 * OpenAI's list has models of every kind and does not say what they can do. Those that answer in text and keep to a
 * schema begin with gpt-4o, gpt-4.1, gpt-5 and later, or are o-models.
 */
const canAnswer = (id: string) =>
  /^(?:ft:)?(?:gpt-(?:4o|4\.1|[5-9]|[1-9]\d)|o[1-9])(?![a-z0-9])/.test(id) && !/audio|realtime|transcribe|tts|image|search|codex|deep-research|embedding/.test(id)

/** "All latest OpenAI models support text and image input". The two small ones of the first years did not. */
const openAiReads = (id: string): ReadsImages => (/^(?:ft:)?o[13]-mini/.test(id) ? 'no' : 'yes')

/** What an entry of another list says about photos. */
function saidOf(entry: Record<string, unknown>): ReadsImages {
  const inputs = record(entry.architecture).input_modalities
  if (Array.isArray(inputs)) return inputs.includes('image') ? 'yes' : 'no'
  const { vision } = record(entry.capabilities)
  return typeof vision === 'boolean' ? (vision ? 'yes' : 'no') : 'unknown'
}

/** The models at this address. It costs nothing, so it is also the test of a key and of an address. */
export async function openAiModels(access: OpenAiAccess): Promise<Result<ModelInfo[]>> {
  const answer = await send(access, 'GET', '/models')
  if (!answer.ok) return answer
  const { data } = answer.body
  const own = access.to !== 'openai'
  // Ollama says null when it has no model.
  if (!Array.isArray(data) && data !== null) return fail(own ? 'no_model_list' : 'invalid_answer')
  const models = new Map<string, ModelInfo>()
  for (const entry of list(data).map(record)) {
    const { id } = entry
    if (entry.active === false || !isModelName(id) || models.has(id)) continue
    if (own || canAnswer(id)) models.set(id, { id, name: id, images: own ? saidOf(entry) : openAiReads(id) })
  }
  return { ok: true, value: [...models.keys()].sort().map((id) => models.get(id)!), usage: null }
}
