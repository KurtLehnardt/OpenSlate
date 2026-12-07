import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
  METERING_CONFIG_MESSAGE,
  METERING_KEY_INVALID_LOG,
  METERING_NOT_CONFIGURED,
  METERING_PERMISSION_LOG,
  METERING_TABLES_MISSING_LOG,
  METERING_TABLES_MISSING_MESSAGE,
  METERING_TRANSIENT_MESSAGE,
  classifyMeteringError,
} from '@/lib/billing/metering-errors'
import { checkMeteringHealth } from '@/lib/billing/health'
import { TIER_LIMITS } from '@/lib/billing/tiers'

// ---------------------------------------------------------------------------
// Mocks: one fake admin client whose tables answer with scripted results.
// ---------------------------------------------------------------------------

type DbResult = { data?: unknown; error?: Record<string, unknown> | null; count?: number | null; status?: number }

const tables: Record<string, () => DbResult> = {}
const membersRows: { current: unknown[] } = { current: [] }
const authUser: { current: { id: string } | null } = { current: { id: 'user-1' } }
const cookieValue: { current: string | undefined } = { current: undefined }

type Chain = PromiseLike<unknown> & Record<'select' | 'eq' | 'is' | 'limit' | 'insert' | 'update' | 'order', () => Chain>

function chain(table: string): Chain {
  const resolve = () => {
    if (table === 'members') return { data: membersRows.current, error: null }
    const r = tables[table]?.() ?? { data: [], error: null }
    return { data: null, error: null, count: 0, status: 200, ...r }
  }
  const c = {
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve(resolve()).then(ok, bad),
  } as Chain
  for (const m of ['select', 'eq', 'is', 'limit', 'insert', 'update', 'order'] as const) c[m] = () => c
  return c
}

const fakeAdmin = { from: (table: string) => chain(table) }

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => fakeAdmin }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: authUser.current } }) } }),
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (n: string) => (n === 'skylite-selected-household' && cookieValue.current ? { value: cookieValue.current } : undefined) }),
}))
vi.mock('@/lib/entitlements', () => ({
  getEntitlement: async (householdId: string) => ({
    householdId,
    effectiveTier: 'free',
    limits: TIER_LIMITS.free,
  }),
}))

import { reserveUsage } from '@/lib/usage'
import { GET } from '@/app/api/health/metering/route'

const MISSING = { code: 'PGRST205', message: "Could not find the table 'public.usage_counters' in the schema cache" }
const BAD_KEY = { message: 'Invalid API key', hint: 'Double check your Supabase `anon` or `service_role` API key.' }
const RLS = { code: '42501', message: 'permission denied for table usage_counters' }
const BLIP = { code: '57014', message: 'canceling statement due to statement timeout' }

let errorSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  membersRows.current = []
  authUser.current = { id: 'user-1' }
  cookieValue.current = undefined
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

const logged = () => errorSpy.mock.calls.map((c) => c.join(' ')).join('\n')

// ===========================================================================
// Classification
// ===========================================================================

describe('classifyMeteringError', () => {
  it('maps PGRST205 and 42P01 to tables_missing', () => {
    expect(classifyMeteringError({ code: 'PGRST205', message: 'x' })).toBe('tables_missing')
    expect(classifyMeteringError({ code: '42P01', message: 'relation "usage_counters" does not exist' })).toBe('tables_missing')
  })

  it('maps invalid API key, 401 and JWT errors to key_invalid', () => {
    expect(classifyMeteringError(BAD_KEY)).toBe('key_invalid')
    expect(classifyMeteringError({ message: 'whatever', status: 401 })).toBe('key_invalid')
    expect(classifyMeteringError({ code: 'PGRST301', message: 'JWT expired' })).toBe('key_invalid')
    expect(classifyMeteringError({ message: 'invalid JWT: unable to parse' })).toBe('key_invalid')
  })

  it('maps 42501 to permission', () => {
    expect(classifyMeteringError(RLS)).toBe('permission')
  })

  it('treats PGRST001, PGRST002 and any 5xx as transient, not tables_missing', () => {
    // PGRST002 says "schema cache" but is a 503 blip while PostgREST reloads.
    expect(
      classifyMeteringError({ code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' })
    ).toBe('other')
    expect(classifyMeteringError({ message: 'Could not query the database for the schema cache. Retrying.' })).toBe('other')
    expect(classifyMeteringError({ code: 'PGRST001', message: 'Database client error' })).toBe('other')
    expect(classifyMeteringError({ message: 'Bad gateway', status: 502 })).toBe('other')
    expect(classifyMeteringError({ code: 'PGRST205', message: 'x', status: 503 })).toBe('tables_missing')
  })

  it('maps everything else to other, and null to null', () => {
    expect(classifyMeteringError(BLIP)).toBe('other')
    expect(classifyMeteringError({ message: 'TypeError: fetch failed' })).toBe('other')
    expect(classifyMeteringError(null)).toBeNull()
  })
})

// ===========================================================================
// reserveUsage: real cause logged, still fails closed
// ===========================================================================

describe('reserveUsage diagnostics', () => {
  it('table missing: logs the migration hint, returns the setup error, no reservation', async () => {
    tables.usage_counters = () => ({ error: MISSING })
    const result = await reserveUsage('hh-1', 'ai_recipes')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(METERING_NOT_CONFIGURED)
    expect(result.error.message).toBe(METERING_TABLES_MISSING_MESSAGE)
    expect(result.error.message).not.toMatch(/usage_counters|00033/)
    expect(logged()).toContain(METERING_TABLES_MISSING_LOG)
  })

  it('invalid key: logs the key line, returns the setup error, no secrets in the message', async () => {
    tables.usage_counters = () => ({ error: BAD_KEY, status: 401 })
    const result = await reserveUsage('hh-1', 'ai_recipes')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(METERING_NOT_CONFIGURED)
    expect(result.error.message).toBe(METERING_CONFIG_MESSAGE)
    expect(logged()).toContain(METERING_KEY_INVALID_LOG)
  })

  it('42501 on write: logs the permission line and returns the setup error', async () => {
    // Reads succeed with no rows, the insert is refused.
    let calls = 0
    tables.usage_counters = () => (calls++ === 0 ? { data: [] } : { error: RLS })
    const result = await reserveUsage('hh-1', 'ai_recipes')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(METERING_NOT_CONFIGURED)
    expect(logged()).toContain(METERING_PERMISSION_LOG)
  })

  it('transient READ error fails closed too: no reservation, so budget cannot be bypassed', async () => {
    tables.usage_counters = () => ({ error: BLIP })
    const result = await reserveUsage('hh-1', 'ai_recipes')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('USAGE_LIMIT')
    expect(result.error.message).toBe(METERING_TRANSIENT_MESSAGE)
    expect(logged()).toContain('[usage] failed to read usage counters')
  })

  it('PGRST002 on read is transient, not "not set up"', async () => {
    tables.usage_counters = () => ({
      error: { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' },
    })
    const result = await reserveUsage('hh-1', 'ai_recipes')
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('USAGE_LIMIT')
    expect(logged()).not.toContain(METERING_TABLES_MISSING_LOG)
  })

  it('transient write error keeps the old USAGE_LIMIT "temporarily unavailable" message', async () => {
    let calls = 0
    tables.usage_counters = () => (calls++ === 0 ? { data: [] } : { error: BLIP })
    const result = await reserveUsage('hh-1', 'ai_recipes')

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe('USAGE_LIMIT')
    expect(result.error.message).toBe(METERING_TRANSIENT_MESSAGE)
    expect(logged()).toContain('[usage] failed to create usage counter')
  })

  it('still reserves when the database is healthy', async () => {
    tables.usage_counters = () => ({ data: [] })
    const result = await reserveUsage('hh-1', 'ai_recipes')
    expect(result.ok).toBe(true)
  })
})

// ===========================================================================
// checkMeteringHealth
// ===========================================================================

describe('checkMeteringHealth', () => {
  it('all tables present: ok', async () => {
    const health = await checkMeteringHealth(fakeAdmin)
    expect(health).toEqual({ ok: true, missing: [], keyInvalid: false, permissionDenied: false, failed: [] })
  })

  it('reports each missing table', async () => {
    tables.usage_counters = () => ({ error: MISSING })
    tables.subscriptions = () => ({ error: { ...MISSING, message: "Could not find the table 'public.subscriptions'" } })
    const health = await checkMeteringHealth(fakeAdmin)
    expect(health.ok).toBe(false)
    expect(health.missing).toEqual(['subscriptions', 'usage_counters'])
    expect(health.keyInvalid).toBe(false)
  })

  it('reports an invalid key, and does not blame the tables', async () => {
    for (const t of ['usage_counters', 'usage_events', 'subscriptions']) {
      tables[t] = () => ({ error: BAD_KEY, status: 401 })
    }
    const health = await checkMeteringHealth(fakeAdmin)
    expect(health.ok).toBe(false)
    expect(health.keyInvalid).toBe(true)
    expect(health.missing).toEqual([])
  })

  it('treats a thrown probe as a failure, not a crash', async () => {
    const boom = { from: () => { throw new Error('network down') } }
    const health = await checkMeteringHealth(boom)
    expect(health.ok).toBe(false)
    expect(health.failed).toHaveLength(3)
  })
})

// ===========================================================================
// GET /api/health/metering
// ===========================================================================

describe('GET /api/health/metering', () => {
  const req = (qs = '') => new Request(`http://localhost/api/health/metering${qs}`)

  it('returns 404 with no detail when signed out', async () => {
    authUser.current = null
    tables.usage_counters = () => ({ error: MISSING })
    const res = await GET(req())
    expect(res.status).toBe(404)
    expect(JSON.stringify(await res.json())).not.toMatch(/usage_|subscriptions|missing/)
  })

  it('returns 404 with no table names for a non-admin member', async () => {
    membersRows.current = [{ household_id: 'hh-1', role: 'member' }]
    tables.usage_counters = () => ({ error: MISSING })
    const res = await GET(req('?householdId=hh-1'))
    expect(res.status).toBe(404)
    expect(JSON.stringify(await res.json())).not.toMatch(/usage_|subscriptions|missing/)
  })

  it('does not let an admin of another household through', async () => {
    membersRows.current = [
      { household_id: 'hh-1', role: 'member' },
      { household_id: 'hh-2', role: 'admin' },
    ]
    const res = await GET(req('?householdId=hh-1'))
    expect(res.status).toBe(404)
  })

  it('falls back to the first membership when no household is selected', async () => {
    membersRows.current = [
      { household_id: 'hh-1', role: 'member' },
      { household_id: 'hh-2', role: 'admin' },
    ]
    expect((await GET(req())).status).toBe(404)
    membersRows.current = [
      { household_id: 'hh-1', role: 'admin' },
      { household_id: 'hh-2', role: 'member' },
    ]
    expect((await GET(req())).status).toBe(200)
  })

  it('uses the selected-household cookie', async () => {
    membersRows.current = [
      { household_id: 'hh-1', role: 'member' },
      { household_id: 'hh-2', role: 'admin' },
    ]
    cookieValue.current = 'hh-2'
    expect((await GET(req())).status).toBe(200)
  })

  describe('METERING_HEALTH_ALLOWED_USER_IDS', () => {
    afterEach(() => {
      delete process.env.METERING_HEALTH_ALLOWED_USER_IDS
    })

    it('denies a household admin who is not on the allowlist', async () => {
      process.env.METERING_HEALTH_ALLOWED_USER_IDS = 'someone-else, another'
      membersRows.current = [{ household_id: 'hh-1', role: 'admin' }]
      expect((await GET(req('?householdId=hh-1'))).status).toBe(404)
    })

    it('admits an allowlisted household admin, and still requires admin', async () => {
      process.env.METERING_HEALTH_ALLOWED_USER_IDS = 'someone-else, user-1'
      membersRows.current = [{ household_id: 'hh-1', role: 'admin' }]
      expect((await GET(req('?householdId=hh-1'))).status).toBe(200)
      membersRows.current = [{ household_id: 'hh-1', role: 'member' }]
      expect((await GET(req('?householdId=hh-1'))).status).toBe(404)
    })
  })

  it('returns 200 and the result for an admin when healthy', async () => {
    membersRows.current = [{ household_id: 'hh-1', role: 'admin' }]
    const res = await GET(req('?householdId=hh-1'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, missing: [], keyInvalid: false })
  })

  it('returns 503 with the missing tables for an admin when metering is not set up', async () => {
    membersRows.current = [{ household_id: 'hh-1', role: 'admin' }]
    tables.usage_events = () => ({ error: { code: 'PGRST205', message: 'Could not find the table' } })
    const res = await GET(req())
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ ok: false, missing: ['usage_events'] })
  })
})
