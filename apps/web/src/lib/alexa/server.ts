/**
 * The two routes for Alexa: the environment, the real clock, the certificates of the network and the database. The rules
 * are in verify.ts, skill.ts and device.ts, which know none of these.
 *
 * Without ALEXA_SKILL_ID both routes answer 503 and touch nothing.
 */
import 'server-only'
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto'
import { rootCertificates } from 'node:tls'
import { decrypt, encrypt } from '@/lib/crypto'
import { clientKeyFrom, readBodyLimited } from '@/lib/kroger-broker/broker'
import { createRateLimiter } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { handleDevice, type DeviceAnswer, type DeviceDeps } from './device'
import { readRequest, writeAnswer } from './envelope'
import { answer, type SkillDeps } from './skill'
import type { AlexaStore } from './store'
import { supabaseStore } from './supabase-store'
import { createVerifier, isFresh } from './verify'

/** Alexa waits 8 seconds, with the way there and back. */
export const ANSWER_MS = 6_000
const BODY_MS = 3_000
const SKILL_BODY_BYTES = 128 * 1024
const DEVICE_BODY_BYTES = 512 * 1024

const env = (name: string): string | undefined => process.env[name]?.trim() || undefined

const verifier = createVerifier({
  async fetchCert(url) {
    const res = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(3_000) })
    if (!res.ok) throw new Error('certificate')
    const body = await readBodyLimited(res.body, 32 * 1024, 3_000)
    if (typeof body !== 'string') throw new Error('certificate')
    return body
  },
  now: Date.now,
  roots: rootCertificates,
})

/** The device asks three times a minute. Several devices of one home can have the same address. */
const deviceLimiter = createRateLimiter([{ limit: 60, windowMs: 60_000 }])
/** Codes are also counted one by one in the database, where every instance sees them. */
const codeLimiter = createRateLimiter([{ limit: 10, windowMs: 10 * 60_000 }])

function hash(what: string, value: string): string {
  const key = env('ENCRYPTION_KEY')
  if (!key) throw new Error('ENCRYPTION_KEY environment variable is not set')
  return createHmac('sha256', Buffer.from(key, 'hex')).update(`alexa:${what}:${value}`).digest('hex')
}

/** The first half of a hash in the form of a UUID. */
function commandId(requestId: string): string {
  const h = createHash('sha256').update(`alexa:command:${requestId}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`
}

function depsWith(store: AlexaStore): SkillDeps & DeviceDeps {
  return {
    store,
    now: Date.now,
    hash,
    seal: encrypt,
    open: decrypt,
    commandId,
    newCode: () => String(randomInt(1_000_000)).padStart(6, '0'),
    newToken: () => randomBytes(32).toString('base64url'),
  }
}

const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
const json = (status: number, body: object): Response => new Response(JSON.stringify(body), { status, headers: HEADERS })

/** Only the kind of error and where. Nothing that was said, no id and no message, because a message can quote them. */
const logFailure = (where: string, err: unknown): void => console.error(JSON.stringify({ at: `alexa.${where}`, error: err instanceof Error ? err.name : typeof err, ...(err instanceof Error && err.name === 'AlexaStoreError' && { detail: err.message }) }))

class TookTooLong extends Error {}
async function inTime<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => void (timer = setTimeout(() => reject(new TookTooLong()), ms)))])
  } finally {
    clearTimeout(timer)
  }
}

async function readBytes(request: Request, max: number): Promise<Uint8Array | null> {
  // The text is made of UTF-8 bytes and gives the same bytes back, unless it was not UTF-8. Then the signature does not fit.
  const body = await readBodyLimited(request.body, max, BODY_MS)
  return typeof body === 'string' ? new TextEncoder().encode(body) : null
}

export async function handleSkillRoute(request: Request): Promise<Response> {
  const skillId = env('ALEXA_SKILL_ID')
  if (!skillId) return json(503, { error: 'not_configured' })
  const body = await readBytes(request, SKILL_BODY_BYTES).catch(() => null)
  if (!body) return json(400, { error: 'invalid_request' })
  const refused = await verifier.verifySignature({ signature: request.headers.get('signature-256'), certUrl: request.headers.get('signaturecertchainurl'), body })
  const incoming = refused ? null : readRequest(new TextDecoder().decode(body))
  if (!incoming || !isFresh(incoming.timestamp, Date.now()) || incoming.skillId !== skillId) {
    console.warn(JSON.stringify({ at: 'alexa.skill', refused: refused ?? (!incoming ? 'form' : incoming.skillId !== skillId ? 'skill' : 'age') }))
    return json(400, { error: 'invalid_request' })
  }
  // From here on it is Amazon that asks, for this skill. The rows are the ones of the account that Amazon names.
  try {
    const deps = depsWith(supabaseStore(createAdminClient()))
    return json(200, writeAnswer(await inTime(ANSWER_MS, answer(incoming.request, deps)), incoming.request.isNew))
  } catch (err) {
    logFailure('skill', err)
    return json(200, writeAnswer({ say: "That didn't work. Please check in OpenSlate, or try again in a minute.", bye: true }, incoming.request.isNew))
  }
}

const deviceResponse = ({ status, body }: DeviceAnswer): Response => json(status, body)

export async function handleDeviceRoute(request: Request): Promise<Response> {
  if (!env('ALEXA_SKILL_ID')) return json(503, { error: 'not_configured' })
  const from = clientKeyFrom(request.headers, env('VERCEL') === '1')
  if (!deviceLimiter.take(from).ok) return json(429, { error: 'rate_limited' })
  const body = await readBodyLimited(request.body, DEVICE_BODY_BYTES, BODY_MS).catch(() => null)
  if (typeof body !== 'string') return json(413, { error: 'too_large' })
  const authorization = request.headers.get('authorization')
  // Without a token it can only be a code.
  if (!authorization && !codeLimiter.take(from).ok) return json(429, { error: 'rate_limited' })
  // handleDevice reads and changes only the row whose token is in "authorization: Bearer ...", or whose code was typed.
  try {
    return deviceResponse(await handleDevice(authorization, body, depsWith(supabaseStore(createAdminClient()))))
  } catch (err) {
    logFailure('device', err)
    return json(500, { error: 'server_error' })
  }
}

export const methodNotAllowed = (): Response => new Response(JSON.stringify({ error: 'method_not_allowed' }), { status: 405, headers: { ...HEADERS, Allow: 'POST' } })
