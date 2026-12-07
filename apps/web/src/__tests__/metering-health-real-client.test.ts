import { describe, it, expect } from 'vitest'
import { createClient } from '@supabase/supabase-js'

import { checkMeteringHealth } from '@/lib/billing/health'

/**
 * The health check through the REAL supabase-js / postgrest-js client, with
 * only the network replaced by a custom fetch. Mocking error bodies by hand
 * once hid a defect: a HEAD probe against a missing table comes back as status
 * 204 with error null, i.e. healthy. These tests keep the client's own
 * response handling in the loop.
 */

type Reply = () => Response

const json = (status: number, body: unknown): Reply => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function clientWith(routes: Record<string, Reply>, seen: string[] = []) {
  const customFetch: typeof fetch = async (input, init) => {
    const req = new Request(input as RequestInfo, init)
    const table = new URL(req.url).pathname.replace('/rest/v1/', '')
    seen.push(req.method)
    return (routes[table] ?? json(200, []))()
  }
  return createClient('http://localhost:54321', 'test-key', {
    auth: { persistSession: false },
    global: { fetch: customFetch },
  })
}

const ALL = ['usage_counters', 'usage_events', 'subscriptions']
const all = (reply: Reply) => Object.fromEntries(ALL.map((t) => [t, reply]))

const missingBody = (t: string) =>
  json(404, {
    code: 'PGRST205',
    details: null,
    hint: null,
    message: `Could not find the table 'public.${t}' in the schema cache`,
  })

describe('checkMeteringHealth through real supabase-js', () => {
  it('all tables present: ok, and probes with GET', async () => {
    const seen: string[] = []
    const health = await checkMeteringHealth(clientWith({}, seen))
    expect(health.ok).toBe(true)
    expect(new Set(seen)).toEqual(new Set(['GET']))
  })

  it('PGRST205 JSON 404 for every table: not ok, all missing', async () => {
    const health = await checkMeteringHealth(
      clientWith(Object.fromEntries(ALL.map((t) => [t, missingBody(t)])))
    )
    expect(health.ok).toBe(false)
    expect(health.missing).toEqual(['subscriptions', 'usage_counters', 'usage_events'])
  })

  it('one table missing: only that one is reported', async () => {
    const health = await checkMeteringHealth(clientWith({ usage_events: missingBody('usage_events') }))
    expect(health.ok).toBe(false)
    expect(health.missing).toEqual(['usage_events'])
  })

  it('bare 404 with an empty body (postgrest-js reports 204) is reported missing', async () => {
    const health = await checkMeteringHealth(clientWith(all(() => new Response(null, { status: 404 }))))
    expect(health.ok).toBe(false)
    expect(health.missing).toEqual(['subscriptions', 'usage_counters', 'usage_events'])
  })

  it('401 Invalid API key: keyInvalid, not missing', async () => {
    const health = await checkMeteringHealth(
      clientWith(all(json(401, { message: 'Invalid API key', hint: 'Double check your Supabase `anon` or `service_role` API key.' })))
    )
    expect(health.ok).toBe(false)
    expect(health.keyInvalid).toBe(true)
    expect(health.missing).toEqual([])
  })

  it('42501: permissionDenied, not failed', async () => {
    const health = await checkMeteringHealth(
      clientWith(all(json(403, { code: '42501', details: null, hint: null, message: 'permission denied for table usage_counters' })))
    )
    expect(health.ok).toBe(false)
    expect(health.permissionDenied).toBe(true)
    expect(health.failed).toEqual([])
    expect(health.missing).toEqual([])
  })

  it('PGRST002 503: transient failure, not missing', async () => {
    const health = await checkMeteringHealth(
      clientWith(
        all(json(503, { code: 'PGRST002', details: null, hint: null, message: 'Could not query the database for the schema cache. Retrying.' }))
      )
    )
    expect(health.ok).toBe(false)
    expect(health.missing).toEqual([])
    expect(health.failed).toHaveLength(3)
  })
})
