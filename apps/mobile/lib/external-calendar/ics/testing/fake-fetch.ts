/** A scripted fetch for the feed fetcher tests: one response (or error) per call, in order, and a record of every call. */
import type { PageFetch, PageRequestInit, PageResponse } from '../../../recipe-import/fetch-page'

export interface FakeReply {
  status?: number
  headers?: Record<string, string>
  body?: string | Uint8Array | string[]
  /** Reject the call instead of answering. */
  throws?: unknown
  /** Never answer (until the request is aborted). */
  hang?: boolean
  /** Answer with the headers, give the body, then never finish it (until the request is aborted). */
  stall?: boolean
}

export interface FakeCall {
  url: string
  init: PageRequestInit
  chunksRead: number
}

const encode = (s: string) => new TextEncoder().encode(s)

export function fakeFetch(replies: FakeReply[]): { fetchImpl: PageFetch; calls: FakeCall[] } {
  const calls: FakeCall[] = []
  const fetchImpl: PageFetch = (url, init) => {
    const reply = replies[Math.min(calls.length, replies.length - 1)]
    const call: FakeCall = { url, init, chunksRead: 0 }
    calls.push(call)
    if (reply.throws !== undefined) return Promise.reject(reply.throws)
    if (reply.hang) {
      return new Promise<PageResponse>((_, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }
    const chunks = Array.isArray(reply.body) ? reply.body.map(encode) : [typeof reply.body === 'string' ? encode(reply.body) : (reply.body ?? new Uint8Array())]
    let i = 0
    const headers = new Map(Object.entries(reply.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
    return Promise.resolve({
      status: reply.status ?? 200,
      headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
      body: {
        getReader: () => ({
          read: async () => {
            if (i >= chunks.length) {
              if (reply.stall) return new Promise<never>((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))
              return { done: true }
            }
            call.chunksRead++
            return { done: false, value: chunks[i++] }
          },
          cancel: async () => {
            i = chunks.length
          },
        }),
      },
    })
  }
  return { fetchImpl, calls }
}
