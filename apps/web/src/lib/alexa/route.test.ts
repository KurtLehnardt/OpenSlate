/** The two routes as Next.js calls them, with a request that is really signed, and with the database replaced. */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import signed from './testing/signed.json'
import { memoryStore } from './testing/memory-store'

vi.mock('@/lib/supabase/middleware', () => ({ updateSession: vi.fn() }))
const fake = vi.hoisted(() => ({ store: null as unknown, clients: 0 }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => (fake.clients++, {}) }))
vi.mock('./supabase-store', () => ({ supabaseStore: () => fake.store }))
vi.mock('node:tls', async () => {
  const { default: s } = await import('./testing/signed.json')
  return { default: {}, rootCertificates: [s.root] }
})

const SKILL = 'amzn1.ask.skill.00000000-0000-4000-8000-000000000001'
const NOW = Date.parse('2027-01-15T12:00:10Z')
let db: ReturnType<typeof memoryStore>
let certs: ReturnType<typeof vi.fn>

beforeEach(() => {
  db = memoryStore()
  Object.assign(fake, { store: db.store, clients: 0 })
  vi.stubEnv('ALEXA_SKILL_ID', SKILL)
  vi.stubEnv('ENCRYPTION_KEY', 'ab'.repeat(32))
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  for (const level of ['warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
  certs = vi.fn(async () => new Response(signed.chain))
  vi.stubGlobal('fetch', certs)
  vi.resetModules()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const headers = { 'Content-Type': 'application/json', 'Signature-256': signed.signature, SignatureCertChainUrl: 'https://s3.amazonaws.com/echo.api/echo-api-cert.pem' }
async function skill(body = signed.body, more: Record<string, string> = {}) {
  const { POST } = await import('@/app/api/alexa/skill/route')
  return POST(new Request('https://example.test/api/alexa/skill', { method: 'POST', headers: { ...headers, ...more }, body }))
}
async function device(body: unknown, token?: string) {
  const { POST } = await import('@/app/api/alexa/device/route')
  return POST(new Request('https://example.test/api/alexa/device', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: typeof body === 'string' ? body : JSON.stringify(body) }))
}
const codeIn = async (res: Response) => /digits">(\d{6})</.exec(((await res.json()) as { response: { outputSpeech: { ssml: string } } }).response.outputSpeech.ssml)![1]

describe('from the code to the list', () => {
  it('works with the real hashes, seals and ids', async () => {
    const first = await skill()
    expect([first.status, first.headers.get('content-type'), first.headers.get('cache-control')]).toEqual([200, 'application/json', 'no-store'])
    const linked = await device({ op: 'link', code: await codeIn(first) })
    const { token } = (await linked.json()) as { token: string }
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const said = (await (await skill()).json()) as { response: { outputSpeech: { text: string }; shouldEndSession: boolean } }
    expect(said.response).toMatchObject({ outputSpeech: { text: 'Added 2 things to Groceries: jalapeños and milk.' }, shouldEndSession: true })
    const answer = await device({ op: 'sync', done: [] }, token)
    expect(await answer.json()).toEqual({
      commands: [{ id: expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/), at: '2027-01-15T12:00:10.000Z', command: { kind: 'grocery.add', items: 'jalapeños and milk' } }],
      needsSnapshot: true,
    })
    // The certificate was asked for once, at Amazon's address, without a redirect.
    expect(certs).toHaveBeenCalledTimes(1)
    expect(certs.mock.calls[0]).toMatchObject(['https://s3.amazonaws.com/echo.api/echo-api-cert.pem', { redirect: 'error' }])

    const kept = JSON.stringify([db.links, db.commands])
    for (const secret of [token, 'milk', 'TESTACCOUNT']) expect(kept).not.toContain(secret)
  })
})

describe('what is refused before the database is asked', () => {
  it.each<[string, () => Promise<Response>, number]>([
    ['a body that was changed', () => skill(signed.body.replace('milk', 'silk')), 400],
    ['no signature', () => skill(signed.body, { 'Signature-256': '' }), 400],
    ['a certificate from elsewhere', () => skill(signed.body, { SignatureCertChainUrl: 'https://example.com/echo.api/cert.pem' }), 400],
    ['a recorded request', () => (vi.spyOn(Date, 'now').mockReturnValue(NOW + 200_000), skill()), 400],
    ['another skill', () => (vi.stubEnv('ALEXA_SKILL_ID', `${SKILL}0`), skill()), 400],
    ['the skill while it is not set up', () => (vi.stubEnv('ALEXA_SKILL_ID', ''), skill()), 503],
    ['the device while it is not set up', () => (vi.stubEnv('ALEXA_SKILL_ID', ''), device({ op: 'unlink' }, 'x')), 503],
    ['a body without end', () => device('x'.repeat(600 * 1024)), 413],
  ])('%s', async (_name, send, status) => {
    expect((await send()).status).toBe(status)
    expect(fake.clients).toBe(0)
  })

  it('more than ten codes in ten minutes from one address', async () => {
    const tried: number[] = []
    for (let i = 0; i < 11; i++) tried.push((await device({ op: 'link', code: '000000' })).status)
    expect(tried).toEqual([...Array(10).fill(400), 429])
  })
})

describe('when the database fails', () => {
  it('Alexa still says something, the app hears of it, and the log has no word of what was said', async () => {
    const fails = async () => Promise.reject(new Error('row: jalapeños'))
    Object.assign(db.store, { linkOfUser: fails, linkOfToken: fails })
    const said = await skill()
    expect([said.status, JSON.stringify(await said.json())]).toEqual([200, expect.stringContaining("That didn't work")])
    expect((await device({ op: 'sync', done: [] }, 't'.repeat(43))).status).toBe(500)
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    expect(logged).toContain('alexa.skill')
    expect(logged).not.toContain('jalape')
  })

  it('Alexa gets an answer in time when it hangs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      Object.assign(db.store, { linkOfUser: () => new Promise(() => undefined) })
      const said = skill()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(JSON.stringify(await (await said).json())).toContain("That didn't work")
    } finally {
      vi.useRealTimers()
    }
  })
})

it('every other method is refused', async () => {
  for (const route of [await import('@/app/api/alexa/skill/route'), await import('@/app/api/alexa/device/route')])
    for (const method of ['GET', 'OPTIONS', 'PUT', 'DELETE', 'PATCH'] as const) expect((await route[method]()).status).toBe(405)
})

it('the session middleware does not run on the two paths, and does on what looks like them', async () => {
  const { config } = await import('@/middleware')
  const { getMiddlewareMatchers } = (await import('next/dist/build/analysis/get-page-static-info')) as unknown as { getMiddlewareMatchers: (m: unknown, c: object) => Array<{ regexp: string }> }
  const all = getMiddlewareMatchers(config.matcher, {}).map((m) => new RegExp(m.regexp))
  const runs = (path: string) => all.some((re) => re.test(path))
  expect(['/api/alexa/skill', '/api/alexa/device', '/api/alexa/device/'].map(runs)).toEqual([false, false, false])
  expect(['/api/alexa', '/api/alexa/skills', '/api/alexa/device/x', '/api/alexa/other', '/dashboard'].map(runs)).toEqual([true, true, true, true, true])
})
