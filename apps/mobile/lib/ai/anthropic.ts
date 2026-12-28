/**
 * Requests to the Claude API with plain fetch. Anthropic's TypeScript SDK does not support React Native
 * (https://github.com/anthropics/anthropic-sdk-typescript, Requirements).
 *
 * Only guard.ts may import this file (lib/no-cloud-code.test.ts). Nothing here reads the Keychain, a
 * setting or the database, and nothing is logged or thrown: every outcome is a Result, and a failure
 * holds fixed text only.
 *
 * Read in the documentation on 2026-12-27:
 * - The key goes into `Authorization: Bearer`; x-api-key is the older form. `anthropic-version` is
 *   required. https://platform.claude.com/docs/en/api/overview
 * - A JSON answer may be read only when stop_reason is end_turn, and it is in the last text block.
 *   https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting
 * - Thinking counts toward max_tokens and cannot be turned off on every model, so the limits below leave
 *   room for it. No effort is sent, because some models reject it, and no temperature, because this
 *   version of the API rejects it.
 * - A reached spending limit is not only HTTP 402. https://platform.claude.com/docs/en/api/errors
 *
 * The fetch must be expo/fetch. React Native's own fetch ignores `redirect`: on iOS it always follows
 * (RCTHTTPRequestHandler.mm). In expo/fetch, `redirect: 'manual'` stops the redirect in native code and
 * gives back the 3xx answer, and aborting cancels the native request. But after the answer has started,
 * a cancelled or broken connection leaves its text() waiting for ever, and it has no time limit of its
 * own. That is why every wait here also ends with the abort signal, and why there is always a timer.
 *
 * What JavaScript cannot do: stop a request that has already reached the provider (it may be billed),
 * limit how much of an answer the native code takes into memory, choose the certificates that are
 * trusted, or forbid the system to cache an answer (`cache-control: no-store` only asks).
 */
import { fail, type AiErrorCode } from './errors'
import { PHOTO_PROMPT, isSendablePhoto, promptFor } from './payload'
import { SCHEMAS, readAnswer, readFoods } from './schemas'
import type { AiFetch, AiResponse, Failure, ModelInfo, PreparedPhoto, Result, Task, Tasks, Usage } from './types'

const ORIGIN = 'https://api.anthropic.com'
const VERSION = '2026-10-21'

/** For the whole request, the answer's body included. */
export const AI_TIMEOUT_MS = 60_000

/** The most tokens an answer may cost, thinking included. */
export const MAX_TOKENS: Readonly<Record<Task | 'photo', number>> = { plan: 8000, recipe: 8000, photo: 4000 }

/** Far above any answer that fits MAX_TOKENS, and above a list of 1000 models. */
const MAX_ANSWER_CHARS = 2_000_000

/** What a call needs. The guard gives it for one request only. */
export interface AnthropicAccess {
  fetchImpl: AiFetch
  key: string
}

type Answer = { ok: true; body: Record<string, unknown> } | Failure

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const string = (v: unknown): string => (typeof v === 'string' ? v : '')

function parse(text: string): Record<string, unknown> {
  try {
    return record(JSON.parse(text))
  } catch {
    return {}
  }
}

/** The code for a status other than 200. The provider's words are only compared here, never passed on. */
function codeFor(status: number, text: string): AiErrorCode {
  const error = record(parse(text).error)
  const detail = string(record(error.details).error_code)
  const message = string(error.message)
  if (status === 400) {
    // Two cases of a 400 that only its text or code tells apart from a bad request.
    if (/^You have reached your specified (?:workspace )?API usage limits/i.test(message) || /credit balance is too low/i.test(message)) return 'no_credit'
    if (/not scoped to a workspace/i.test(message) || detail === 'organization_on_hold') return 'key_refused'
    return 'rejected'
  }
  if (status === 401 || status === 403) return 'key_refused'
  if (status === 402) return 'no_credit'
  if (status === 429) return detail === 'enforced_spend_limit_reached' || detail === 'contract_spend_limit_reached' ? 'no_credit' : 'busy'
  if (status > 403 && status < 500) return 'rejected'
  if (status === 503 || status === 529) return 'busy'
  if (status === 504) return 'timeout'
  return 'provider_problem'
}

/** True when the platform followed a redirect although it was told not to. */
const strayed = (r: AiResponse) => r.redirected === true || (!!r.url && !r.url.startsWith(`${ORIGIN}/`))

/** Sends one request, once. `path` is always one of the fixed paths below. */
async function send(access: AnthropicAccess, method: 'GET' | 'POST', path: string, body: object | undefined, signal: AbortSignal): Promise<Answer> {
  if (signal.aborted) return fail('cancelled')
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, AI_TIMEOUT_MS)
  const onCancel = () => controller.abort()
  signal.addEventListener('abort', onCancel)
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error('aborted')))
  })
  aborted.catch(() => undefined)
  try {
    const response = await Promise.race([
      access.fetchImpl(ORIGIN + path, {
        method,
        headers: {
          Authorization: `Bearer ${access.key}`,
          'anthropic-version': VERSION,
          'cache-control': 'no-store',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'manual',
        credentials: 'omit',
        signal: controller.signal,
      }),
      aborted,
    ])
    if (strayed(response)) {
      controller.abort()
      return fail('provider_problem')
    }
    const text = await Promise.race([response.text(), aborted])
    if (controller.signal.aborted) return fail(timedOut ? 'timeout' : 'cancelled')
    if (response.status !== 200) return fail(codeFor(response.status, text))
    if (text.length > MAX_ANSWER_CHARS) return fail('invalid_answer')
    return { ok: true, body: parse(text) }
  } catch {
    if (controller.signal.aborted) return fail(timedOut ? 'timeout' : 'cancelled')
    return fail('no_internet')
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onCancel)
  }
}

function usageOf(body: Record<string, unknown>): Usage | null {
  const u = record(body.usage)
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  if (typeof u.input_tokens !== 'number' || typeof u.output_tokens !== 'number') return null
  return {
    inputTokens: n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens),
    outputTokens: n(u.output_tokens),
  }
}

/** Sends one message and reads the JSON of its answer with `read`. */
async function ask<T>(
  access: AnthropicAccess,
  model: string,
  task: Task | 'photo',
  message: { system?: string; content: unknown },
  read: (raw: string) => T | undefined,
  signal: AbortSignal
): Promise<Result<T>> {
  const answer = await send(
    access,
    'POST',
    '/v1/messages',
    {
      model,
      max_tokens: MAX_TOKENS[task],
      ...(message.system ? { system: message.system } : {}),
      messages: [{ role: 'user', content: message.content }],
      output_config: { format: { type: 'json_schema', schema: SCHEMAS[task] } },
    },
    signal
  )
  if (!answer.ok) return answer
  const { body } = answer
  const usage = usageOf(body)
  switch (body.stop_reason) {
    case 'end_turn':
      break
    case 'refusal':
      return fail('refused', usage)
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return fail('too_long', usage)
    default:
      // schema_enforcement_failed, and any reason this version does not know.
      return fail('invalid_answer', usage)
  }
  const texts = (Array.isArray(body.content) ? body.content : []).map(record).filter((b) => b.type === 'text')
  const value = read(string(texts.at(-1)?.text))
  return value === undefined ? fail('invalid_answer', usage) : { ok: true, value, usage }
}

export function anthropicJson<K extends Task>(
  access: AnthropicAccess,
  model: string,
  task: K,
  input: Tasks[K]['input'],
  signal: AbortSignal
): Promise<Result<Tasks[K]['answer']>> {
  const { system, user } = promptFor(task, input)
  return ask(access, model, task, { system, content: user }, (raw) => readAnswer(task, raw), signal)
}

export async function anthropicPhoto(access: AnthropicAccess, model: string, photo: PreparedPhoto, signal: AbortSignal): Promise<Result<string[]>> {
  if (!isSendablePhoto(photo)) return fail('photo_not_sendable')
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: photo.jpegBase64 } }
  return ask(access, model, 'photo', { content: [image, { type: 'text', text: PHOTO_PROMPT }] }, readFoods, signal)
}

/** The form of a model id. A name that does not fit is not put into a request. */
export const isModelId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9.-]{0,99}$/.test(id)

/** The models the key can use that support JSON answers. It costs nothing, so it is also the test of a key. */
export async function anthropicModels(access: AnthropicAccess, signal: AbortSignal): Promise<Result<ModelInfo[]>> {
  const answer = await send(access, 'GET', '/v1/models?limit=1000', undefined, signal)
  if (!answer.ok) return answer
  const { data } = answer.body
  if (!Array.isArray(data)) return fail('invalid_answer')
  const models = data.map(record).flatMap((m) => {
    const can = (name: string) => record(record(m.capabilities)[name]).supported === true
    if (!isModelId(m.id) || !can('structured_outputs')) return []
    return [{ id: m.id, name: string(m.display_name).replace(/\p{Cc}/gu, ' ').trim().slice(0, 100) || m.id, images: can('image_input') }]
  })
  return { ok: true, value: models, usage: null }
}
