/**
 * Sends one request to an AI service, once, and reads its JSON. Only anthropic.ts and openai-compatible.ts may import it
 * (lib/no-cloud-code.test.ts). Nothing is logged or thrown: every outcome is a value, and a failure holds fixed text only.
 *
 * The fetch must be expo/fetch. React Native's own fetch ignores `redirect`: on iOS it always follows
 * (RCTHTTPRequestHandler.mm). In expo/fetch, `redirect: 'manual'` stops the redirect in native code and
 * gives back the 3xx answer, and aborting cancels the native request. But after the answer has started,
 * a cancelled or broken connection leaves its text() waiting for ever, and it has no time limit of its
 * own. That is why every wait here also ends with the deadline.
 *
 * What JavaScript cannot do: stop a request that has already reached the provider (it may be billed),
 * limit how much of an answer the native code takes into memory, choose the certificates that are
 * trusted, or forbid the system to cache an answer (`cache-control: no-store` only asks).
 */
import type { Deadline } from './deadline'
import { fail, type AiErrorCode } from './errors'
import type { AiFetch, AiResponse, Failure } from './types'

/** Far above any answer that fits the limits of the tokens, and above a list of 1000 models. */
const MAX_ANSWER_CHARS = 2_000_000

/** What the guard gives for one request only. */
export interface Connection {
  fetchImpl: AiFetch
  /** Started by the guard before its own reads, so Cancel and the time limit cover everything. */
  deadline: Deadline
}

export interface Outgoing {
  method: 'GET' | 'POST'
  /** Scheme, host and port. An answer from anywhere else is thrown away. */
  origin: string
  /** Begins with a slash. */
  path: string
  headers: Record<string, string>
  body?: object
  /** The code for a status other than 200. The service's words may only be compared there, never passed on. */
  codeFor(status: number, text: string): AiErrorCode
  /** The code when nobody answered. */
  unreachable: AiErrorCode
}

export type Answer = { ok: true; body: Record<string, unknown> } | Failure

export const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const string = (v: unknown): string => (typeof v === 'string' ? v : '')
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

export function parse(text: string): Record<string, unknown> {
  try {
    return record(JSON.parse(text))
  } catch {
    return {}
  }
}

/** A name from the service, fit for one line on a screen. */
export const oneLine = (v: unknown): string => string(v).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 100)

/** True when the platform followed a redirect although it was told not to. */
const strayed = (r: AiResponse, origin: string) => r.redirected === true || (!!r.url && !r.url.startsWith(`${origin}/`))

export async function send({ fetchImpl, deadline }: Connection, { method, origin, path, headers, body, codeFor, unreachable }: Outgoing): Promise<Answer> {
  const before = deadline.over()
  if (before) return fail(before)
  try {
    const response = await deadline.race(
      fetchImpl(origin + path, {
        method,
        headers: { ...headers, 'cache-control': 'no-store', ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'manual',
        credentials: 'omit',
        signal: deadline.signal,
      })
    )
    if (strayed(response, origin)) {
      deadline.stop()
      return fail('provider_problem')
    }
    const text = await deadline.race(response.text())
    const over = deadline.over()
    if (over) return fail(over)
    if (response.status !== 200) return fail(response.status >= 300 && response.status < 400 ? 'provider_problem' : codeFor(response.status, text))
    if (text.length > MAX_ANSWER_CHARS) return fail('invalid_answer')
    return { ok: true, body: parse(text) }
  } catch {
    return fail(deadline.over() ?? unreachable)
  }
}
