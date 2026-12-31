/**
 * The three requests to the server for Alexa. Each is a POST to the one address, with a time limit, without cookies and
 * without following a redirect. The fetch is passed in (components/alexa/alexaRuntime.ts). Nothing is logged here, and an
 * error is only a word.
 */
import { readAlexaLinkAnswer, readAlexaSyncAnswer, type AlexaDeviceRequest, type AlexaSnapshot, type AlexaSyncAnswer } from '@skylite/shared'

export const ALEXA_TIMEOUT_MS = 15_000
const MAX_ANSWER_CHARS = 512 * 1024

export interface AlexaRequestInit {
  method: 'POST'
  headers: Record<string, string>
  body: string
  redirect: 'manual'
  credentials: 'omit'
  signal: AbortSignal
}
export type AlexaFetch = (url: string, init: AlexaRequestInit) => Promise<{ status: number; text(): Promise<string> }>

/** `refused`: the server does not know the token or the code. `off`: it is there and not set up for Alexa. */
export type AlexaProblem = 'refused' | 'busy' | 'off' | 'offline'
export type AlexaResult<T> = { ok: true; value: T } | { ok: false; problem: AlexaProblem }

export interface AlexaClient {
  link(code: string): Promise<AlexaResult<{ token: string }>>
  sync(token: string, body: { done: string[]; snapshot?: AlexaSnapshot }): Promise<AlexaResult<AlexaSyncAnswer>>
  unlink(token: string): Promise<AlexaResult<object>>
}

const isObject = (v: unknown): v is object => typeof v === 'object' && v !== null

export function createAlexaClient({ url, fetchImpl, timeoutMs = ALEXA_TIMEOUT_MS }: { url: string; fetchImpl: AlexaFetch; timeoutMs?: number }): AlexaClient {
  async function send<T>(body: AlexaDeviceRequest, token: string | null, read: (value: unknown) => T | null): Promise<AlexaResult<T>> {
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    // The limit also covers an answer that begins and never ends.
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        stop.abort()
        reject(new Error('timeout'))
      }, timeoutMs)
    })
    try {
      const answer = async () => {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token !== null && { Authorization: `Bearer ${token}` }) },
          body: JSON.stringify(body),
          redirect: 'manual',
          credentials: 'omit',
          signal: stop.signal,
        })
        return { status: res.status, text: res.status === 200 ? await res.text() : '' }
      }
      const { status, text } = await Promise.race([answer(), late])
      if (status === 400 || status === 401) return { ok: false, problem: 'refused' }
      if (status === 429) return { ok: false, problem: 'busy' }
      if (status === 503 || status === 404) return { ok: false, problem: 'off' }
      const value = status === 200 && text.length <= MAX_ANSWER_CHARS ? read(JSON.parse(text)) : null
      return value === null ? { ok: false, problem: 'offline' } : { ok: true, value }
    } catch {
      return { ok: false, problem: 'offline' }
    } finally {
      clearTimeout(timer)
    }
  }
  return {
    link: (code) => send({ op: 'link', code }, null, readAlexaLinkAnswer),
    sync: (token, { done, snapshot }) => send({ op: 'sync', done, ...(snapshot && { snapshot }) }, token, readAlexaSyncAnswer),
    unlink: (token) => send({ op: 'unlink' }, token, (v) => (isObject(v) ? v : null)),
  }
}
