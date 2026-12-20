import type { KrogerFetch, KrogerRequestInit } from '../http'

export interface Recorded {
  url: string
  init: KrogerRequestInit
}

export interface Reply {
  status: number
  body?: unknown
  /** Raw text instead of JSON. */
  raw?: string
}

/** A fetch that answers from a script, in order, and records every request. Fails the test when the script runs out. */
export function scriptedFetch(replies: Array<Reply | ((r: Recorded) => Reply)>) {
  const calls: Recorded[] = []
  let i = 0
  const fetchImpl: KrogerFetch = async (url, init) => {
    calls.push({ url, init })
    const step = replies[i++]
    if (!step) throw new Error(`Unexpected request #${i}: ${init.method} ${url}`)
    const r = typeof step === 'function' ? step({ url, init }) : step
    const text = r.raw ?? (r.body === undefined ? '' : JSON.stringify(r.body))
    return { status: r.status, text: async () => text }
  }
  return { fetchImpl, calls, remaining: () => replies.length - i }
}

/** A storage backed by a Map, with the KrogerStorage shape. */
import type { KrogerStorage } from '../storage'
import type { KrogerCredentials, KrogerTokens } from '../oauth'

export function memoryStorage(initial?: { creds?: KrogerCredentials; tokens?: KrogerTokens }) {
  let creds = initial?.creds ?? null
  let tokens = initial?.tokens ?? null
  const writes: string[] = []
  const storage: KrogerStorage = {
    getCredentials: async () => creds,
    saveCredentials: async (c) => void ((creds = c), writes.push('creds')),
    getTokens: async () => tokens,
    saveTokens: async (t) => void ((tokens = t), writes.push('tokens')),
    clearTokens: async () => void ((tokens = null), writes.push('clearTokens')),
    clearAll: async () => void ((tokens = null), (creds = null), writes.push('clearAll')),
  }
  return { storage, writes, peek: () => ({ creds, tokens }) }
}
