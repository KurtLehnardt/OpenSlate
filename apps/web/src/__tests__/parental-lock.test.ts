/**
 * Parental lock — server-side enforcement.
 *
 * The web side of this feature previously had no tests at all, which is part of
 * how it shipped comparing PINs in the browser against a hash the browser was
 * handed. These cover the pieces an attacker actually touches: the unlock token
 * (forge it, age it, point it at someone else's household), the cookie gate
 * (`assertParentalUnlocked`), and the PIN exchange itself (correct, wrong,
 * throttled).
 *
 * Every assertion here is pinned to a behaviour that can break. The mutations
 * that make each block fail are recorded above it, because a security test that
 * passes against a gutted implementation is worse than none.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as joinPath, resolve as resolvePath } from 'node:path'

// The signing key is read lazily inside the module, so setting it here — before
// any test runs, after the imports are hoisted — is sufficient.
const TEST_KEY = 'a'.repeat(64)
const OTHER_KEY = 'b'.repeat(64)
process.env.ENCRYPTION_KEY = TEST_KEY

// --- Fakes -----------------------------------------------------------------

/** Stands in for the browser's cookie jar across a request. */
const cookieJar = new Map<string, string>()

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieJar.has(name) ? { name, value: cookieJar.get(name) } : undefined,
    set: (name: string, value: string) => {
      cookieJar.set(name, value)
    },
    delete: (name: string) => {
      cookieJar.delete(name)
    },
  }),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

/** Households that have a PIN set, by id. Drives `isParentalLockEnabled`. */
const householdsWithPin = new Set<string>()
/** Members keyed `${householdId}:${userId}` -> role. */
const memberRoles = new Map<string, string>()

interface AdminChain {
  select(columns: string): AdminChain
  eq(column: string, value: string): AdminChain
  not(column: string, operator: string, value: null): AdminChain
  maybeSingle(): Promise<{ data: Record<string, unknown> | null; error: null }>
}

function adminQuery(table: string) {
  const state: { notNullCols: string[]; eq: Record<string, string> } = {
    notNullCols: [],
    eq: {},
  }
  const chain: AdminChain = {
    select: () => chain,
    eq: (col: string, val: string) => {
      state.eq[col] = val
      return chain
    },
    not: (col: string, op: string) => {
      if (op === 'is') state.notNullCols.push(col)
      return chain
    },
    maybeSingle: async () => {
      if (table === 'households') {
        const id = state.eq.id
        const requiresPin = state.notNullCols.includes('parental_lock_pin_hash')
        if (requiresPin && !householdsWithPin.has(id)) return { data: null, error: null }
        return { data: { id }, error: null }
      }
      if (table === 'members') {
        const role = memberRoles.get(`${state.eq.household_id}:${state.eq.user_id}`)
        return { data: role ? { role } : null, error: null }
      }
      return { data: null, error: null }
    },
  }
  return chain
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: (table: string) => adminQuery(table) }),
}))

/** Current signed-in user, and the next RPC outcome. */
let currentUserId: string | null = 'user-parent'
let rpcHandler: (fn: string, args: Record<string, unknown>) => { data: unknown; error: unknown }

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: currentUserId ? { id: currentUserId } : null },
        error: null,
      }),
    },
    rpc: async (fn: string, args: Record<string, unknown>) => rpcHandler(fn, args),
  }),
}))

// --- Subjects --------------------------------------------------------------

import {
  signUnlockToken,
  verifyUnlockToken,
  UNLOCK_COOKIE_NAME,
  UNLOCK_DURATION_MS,
} from '@/lib/parental-lock-token'
import { assertParentalUnlocked, LOCKED_MESSAGE } from '@/lib/parental-lock'
import {
  unlockParentalLock,
  getParentalLockState,
  lockParentalLock,
  setParentalPin,
} from '@/app/(dashboard)/household/parental-actions'
import { toPublicHousehold } from '@/lib/household-public'
import type { Household } from '@/types/database'

const HOUSEHOLD = 'household-1'
const OTHER_HOUSEHOLD = 'household-2'
const USER = 'user-parent'
const OTHER_USER = 'user-sibling'

beforeEach(() => {
  cookieJar.clear()
  householdsWithPin.clear()
  memberRoles.clear()
  // Default: the caller belongs to both households. Tests that exercise the
  // non-member paths clear this explicitly.
  memberRoles.set(`${HOUSEHOLD}:${USER}`, 'member')
  memberRoles.set(`${OTHER_HOUSEHOLD}:${USER}`, 'member')
  currentUserId = USER
  process.env.ENCRYPTION_KEY = TEST_KEY
  rpcHandler = () => ({ data: true, error: null })
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------

describe('unlock token', () => {
  /**
   * MUTATION CHECK: make `signUnlockToken` return a constant, or make
   * `verifyUnlockToken` return `{ valid: true }` unconditionally — this fails
   * either way, because it asserts the bound identity, not just the boolean.
   */
  it('round-trips a token bound to one household and one user', () => {
    const token = signUnlockToken(HOUSEHOLD, USER)
    const result = verifyUnlockToken(token, { householdId: HOUSEHOLD, userId: USER })

    expect(result.valid).toBe(true)
    if (!result.valid) return
    expect(result.payload.hid).toBe(HOUSEHOLD)
    expect(result.payload.uid).toBe(USER)
  })

  it('does not put the PIN, a hash, or a salt anywhere in the token', () => {
    const token = signUnlockToken(HOUSEHOLD, USER)
    const decoded = Buffer.from(token, 'base64url').toString('utf-8')

    expect(decoded).not.toMatch(/pin/i)
    expect(decoded).not.toMatch(/hash/i)
    expect(decoded).not.toMatch(/salt/i)
  })

  it('issues a distinct token each time, so one cannot be recognised by shape', () => {
    const a = signUnlockToken(HOUSEHOLD, USER, 1_000_000)
    const b = signUnlockToken(HOUSEHOLD, USER, 1_000_000)
    expect(a).not.toBe(b)
  })

  /**
   * FORGED TOKEN — the devtools attack. Edit the payload to extend the window
   * or borrow another household, re-encode, and present it.
   *
   * MUTATION CHECK: delete the `timingSafeEqual` block in `verifyUnlockToken`
   * and all three of these flip to valid.
   */
  describe('forged tokens', () => {
    function reforge(
      token: string,
      mutate: (p: Record<string, unknown>) => void
    ): string {
      const decoded = Buffer.from(token, 'base64url').toString('utf-8')
      const dot = decoded.lastIndexOf('.')
      const payload = JSON.parse(decoded.slice(0, dot))
      const sig = decoded.slice(dot + 1)
      mutate(payload)
      return Buffer.from(`${JSON.stringify(payload)}.${sig}`).toString('base64url')
    }

    it('rejects a token whose expiry was pushed forward', () => {
      const token = signUnlockToken(HOUSEHOLD, USER, Date.now() - 10 * 60 * 1000)
      const forged = reforge(token, (p) => {
        p.ts = Date.now()
      })

      const result = verifyUnlockToken(forged, { householdId: HOUSEHOLD, userId: USER })
      expect(result).toEqual({ valid: false, reason: 'bad-signature' })
    })

    it('rejects a token repointed at another household', () => {
      const token = signUnlockToken(OTHER_HOUSEHOLD, USER)
      const forged = reforge(token, (p) => {
        p.hid = HOUSEHOLD
      })

      const result = verifyUnlockToken(forged, { householdId: HOUSEHOLD, userId: USER })
      expect(result).toEqual({ valid: false, reason: 'bad-signature' })
    })

    it('rejects a token signed with a different key', () => {
      process.env.ENCRYPTION_KEY = OTHER_KEY
      const token = signUnlockToken(HOUSEHOLD, USER)
      process.env.ENCRYPTION_KEY = TEST_KEY

      const result = verifyUnlockToken(token, { householdId: HOUSEHOLD, userId: USER })
      expect(result).toEqual({ valid: false, reason: 'bad-signature' })
    })

    it('rejects a signature of the wrong length without throwing', () => {
      // timingSafeEqual throws on a length mismatch; an unguarded implementation
      // turns this into a 500 rather than a clean rejection.
      const token = signUnlockToken(HOUSEHOLD, USER)
      const decoded = Buffer.from(token, 'base64url').toString('utf-8')
      const truncated = decoded.slice(0, decoded.lastIndexOf('.') + 5)
      const forged = Buffer.from(truncated).toString('base64url')

      expect(() =>
        verifyUnlockToken(forged, { householdId: HOUSEHOLD, userId: USER })
      ).not.toThrow()
      expect(
        verifyUnlockToken(forged, { householdId: HOUSEHOLD, userId: USER })
      ).toEqual({ valid: false, reason: 'bad-signature' })
    })

    it.each([
      ['empty', ''],
      ['not base64url of anything dotted', Buffer.from('nodot').toString('base64url')],
      ['a plain string', 'garbage'],
    ])('rejects a malformed token (%s)', (_label, token) => {
      const result = verifyUnlockToken(token, { householdId: HOUSEHOLD, userId: USER })
      expect(result.valid).toBe(false)
    })

    it('rejects a missing token', () => {
      expect(verifyUnlockToken(null, { householdId: HOUSEHOLD, userId: USER })).toEqual({
        valid: false,
        reason: 'missing',
      })
    })
  })

  /**
   * EXPIRED TOKEN.
   *
   * MUTATION CHECK: remove the `age > UNLOCK_DURATION_MS` test and the first two
   * fail; remove the `age < 0` test and the third fails.
   */
  describe('expiry', () => {
    it('accepts a token one second inside the window', () => {
      const now = 2_000_000_000_000
      const token = signUnlockToken(HOUSEHOLD, USER, now - (UNLOCK_DURATION_MS - 1000))

      expect(
        verifyUnlockToken(token, { householdId: HOUSEHOLD, userId: USER, now }).valid
      ).toBe(true)
    })

    it('rejects a token one second past the window', () => {
      const now = 2_000_000_000_000
      const token = signUnlockToken(HOUSEHOLD, USER, now - (UNLOCK_DURATION_MS + 1000))

      expect(verifyUnlockToken(token, { householdId: HOUSEHOLD, userId: USER, now })).toEqual(
        { valid: false, reason: 'expired' }
      )
    })

    it('rejects a token stamped in the future rather than trusting it forever', () => {
      const now = 2_000_000_000_000
      const token = signUnlockToken(HOUSEHOLD, USER, now + 60_000)

      expect(verifyUnlockToken(token, { householdId: HOUSEHOLD, userId: USER, now })).toEqual(
        { valid: false, reason: 'expired' }
      )
    })
  })

  /**
   * MUTATION CHECK: drop either binding check in `verifyUnlockToken` and the
   * corresponding case starts passing a token it should not.
   */
  describe('binding', () => {
    it('does not unlock a different household', () => {
      const token = signUnlockToken(OTHER_HOUSEHOLD, USER)
      expect(verifyUnlockToken(token, { householdId: HOUSEHOLD, userId: USER })).toEqual({
        valid: false,
        reason: 'household-mismatch',
      })
    })

    it('does not unlock for a different user', () => {
      const token = signUnlockToken(HOUSEHOLD, OTHER_USER)
      expect(verifyUnlockToken(token, { householdId: HOUSEHOLD, userId: USER })).toEqual({
        valid: false,
        reason: 'user-mismatch',
      })
    })
  })
})

// ---------------------------------------------------------------------------

/**
 * THE GATE. This is what every mutating server action calls; before this PR the
 * equivalent check did not exist anywhere on the server.
 *
 * MUTATION CHECK: make `assertParentalUnlocked` `return null` unconditionally —
 * the "blocks" cases fail. Make it always return an error — the "allows" cases
 * fail.
 */
describe('assertParentalUnlocked', () => {
  it('allows the mutation when the household has no PIN configured', async () => {
    expect(await assertParentalUnlocked(HOUSEHOLD, USER)).toBeNull()
  })

  it('blocks the mutation when a PIN is set and no unlock cookie is present', async () => {
    householdsWithPin.add(HOUSEHOLD)
    expect(await assertParentalUnlocked(HOUSEHOLD, USER)).toEqual({ error: LOCKED_MESSAGE })
  })

  it('allows the mutation with a valid unlock cookie', async () => {
    householdsWithPin.add(HOUSEHOLD)
    cookieJar.set(UNLOCK_COOKIE_NAME, signUnlockToken(HOUSEHOLD, USER))

    expect(await assertParentalUnlocked(HOUSEHOLD, USER)).toBeNull()
  })

  it('blocks when the cookie has aged out', async () => {
    householdsWithPin.add(HOUSEHOLD)
    cookieJar.set(
      UNLOCK_COOKIE_NAME,
      signUnlockToken(HOUSEHOLD, USER, Date.now() - (UNLOCK_DURATION_MS + 1000))
    )

    expect(await assertParentalUnlocked(HOUSEHOLD, USER)).toEqual({ error: LOCKED_MESSAGE })
  })

  it('blocks when the cookie was forged', async () => {
    householdsWithPin.add(HOUSEHOLD)
    process.env.ENCRYPTION_KEY = OTHER_KEY
    const forged = signUnlockToken(HOUSEHOLD, USER)
    process.env.ENCRYPTION_KEY = TEST_KEY
    cookieJar.set(UNLOCK_COOKIE_NAME, forged)

    expect(await assertParentalUnlocked(HOUSEHOLD, USER)).toEqual({ error: LOCKED_MESSAGE })
  })

  it("blocks when the cookie belongs to a sibling's session", async () => {
    householdsWithPin.add(HOUSEHOLD)
    cookieJar.set(UNLOCK_COOKIE_NAME, signUnlockToken(HOUSEHOLD, OTHER_USER))

    expect(await assertParentalUnlocked(HOUSEHOLD, USER)).toEqual({ error: LOCKED_MESSAGE })
  })

  /**
   * MUTATION CHECK: delete the membership lookup in `assertParentalUnlocked`
   * and this passes a service-role probe of a household the caller has no
   * relationship to.
   */
  it('blocks a caller who is not a member of the household at all', async () => {
    memberRoles.clear()
    householdsWithPin.add(HOUSEHOLD)
    cookieJar.set(UNLOCK_COOKIE_NAME, signUnlockToken(HOUSEHOLD, USER))

    expect(await assertParentalUnlocked(HOUSEHOLD, USER)).toEqual({ error: LOCKED_MESSAGE })
  })

  it('refuses a non-member even when the household has no PIN, revealing nothing', async () => {
    memberRoles.clear()
    // No PIN set. A member would be allowed through; a non-member must not be
    // able to tell that apart from a locked household.
    expect(await assertParentalUnlocked(HOUSEHOLD, USER)).toEqual({ error: LOCKED_MESSAGE })
  })

  it('blocks a household switch carrying the previous household’s cookie', async () => {
    householdsWithPin.add(HOUSEHOLD)
    householdsWithPin.add(OTHER_HOUSEHOLD)
    cookieJar.set(UNLOCK_COOKIE_NAME, signUnlockToken(OTHER_HOUSEHOLD, USER))

    expect(await assertParentalUnlocked(HOUSEHOLD, USER)).toEqual({ error: LOCKED_MESSAGE })
  })
})

// ---------------------------------------------------------------------------

/**
 * MUTATION CHECK: change `unlockParentalLock` to skip the RPC and grant
 * unconditionally — "rejects the wrong PIN" and "surfaces a lockout" fail.
 * Remove the `grantUnlock` call — "sets an httpOnly unlock cookie" fails.
 */
describe('unlockParentalLock', () => {
  it('sets an unlock cookie when the database accepts the PIN', async () => {
    let seen: Record<string, unknown> | null = null
    rpcHandler = (fn, args) => {
      seen = { fn, ...args }
      return { data: true, error: null }
    }

    const result = await unlockParentalLock(HOUSEHOLD, '1234')

    expect(result.success).toBe(true)
    expect(result.expiresAt).toBeGreaterThan(Date.now())
    expect(cookieJar.get(UNLOCK_COOKIE_NAME)).toBeTruthy()
    // The PIN goes to the RPC, in the clear, over the server-side connection —
    // and is compared there. It is never hashed in JavaScript.
    expect(seen).toEqual({
      fn: 'verify_parental_pin',
      p_household_id: HOUSEHOLD,
      p_pin: '1234',
    })
  })

  it('rejects the wrong PIN and sets no cookie', async () => {
    rpcHandler = () => ({ data: false, error: null })

    const result = await unlockParentalLock(HOUSEHOLD, '9999')

    expect(result.error).toBe('Incorrect PIN')
    expect(result.success).toBeUndefined()
    expect(cookieJar.has(UNLOCK_COOKIE_NAME)).toBe(false)
  })

  /**
   * THROTTLING. `verify_parental_pin` raises SQLSTATE PT429 once the caller has
   * burned five wrong PINs; PostgREST forwards it as `error.code`. Without this
   * branch the user is told their correct PIN is wrong and keeps guessing,
   * extending the lockout.
   */
  it('surfaces a lockout distinctly from a wrong PIN', async () => {
    rpcHandler = () => ({
      data: null,
      error: { code: 'PT429', message: 'Too many incorrect PIN attempts. Try again in 15 minute(s).' },
    })

    const result = await unlockParentalLock(HOUSEHOLD, '1234')

    expect(result.throttled).toBe(true)
    expect(result.error).toMatch(/Too many incorrect PIN attempts/)
    expect(cookieJar.has(UNLOCK_COOKIE_NAME)).toBe(false)
  })

  it('reports a legacy PBKDF2 row as needing a reset, not as a wrong PIN', async () => {
    rpcHandler = () => ({
      data: null,
      error: { code: '22023', message: 'Parental PIN is stored in a legacy format and must be re-set' },
    })

    const result = await unlockParentalLock(HOUSEHOLD, '1234')
    expect(result.error).toMatch(/must be set again/i)
  })

  it('does not leak the database error text for unexpected failures', async () => {
    rpcHandler = () => ({ data: null, error: { code: '42501', message: 'permission denied for relation households' } })

    const result = await unlockParentalLock(HOUSEHOLD, '1234')
    expect(result.error).toBe('Could not verify PIN. Please try again.')
  })

  it.each(['', '12', '12345', 'abcd', '12a4'])(
    'refuses a malformed PIN (%s) without spending a throttled attempt',
    async (pin) => {
      let called = false
      rpcHandler = () => {
        called = true
        return { data: true, error: null }
      }

      const result = await unlockParentalLock(HOUSEHOLD, pin)

      expect(result.error).toBe('PIN must be 4 digits')
      expect(called).toBe(false)
    }
  )

  it('refuses an unauthenticated caller', async () => {
    currentUserId = null
    expect(await unlockParentalLock(HOUSEHOLD, '1234')).toEqual({ error: 'Not authenticated' })
  })

  it('clears the cookie on lock', async () => {
    await unlockParentalLock(HOUSEHOLD, '1234')
    expect(cookieJar.has(UNLOCK_COOKIE_NAME)).toBe(true)

    await lockParentalLock()
    expect(cookieJar.has(UNLOCK_COOKIE_NAME)).toBe(false)
  })
})

// ---------------------------------------------------------------------------

describe('getParentalLockState', () => {
  it('reports a household with no PIN as disabled', async () => {
    expect(await getParentalLockState(HOUSEHOLD)).toEqual({
      enabled: false,
      unlocked: false,
      expiresAt: null,
    })
  })

  it('reports enabled-but-locked when no cookie is held', async () => {
    householdsWithPin.add(HOUSEHOLD)
    expect(await getParentalLockState(HOUSEHOLD)).toEqual({
      enabled: true,
      unlocked: false,
      expiresAt: null,
    })
  })

  /**
   * MUTATION CHECK: delete the membership lookup in `getParentalLockState` and
   * this reports `enabled: true` for a household the caller does not belong to
   * — a one-bit service-role leak about another family.
   */
  it('tells a non-member nothing about another household', async () => {
    memberRoles.clear()
    householdsWithPin.add(HOUSEHOLD)

    expect(await getParentalLockState(HOUSEHOLD)).toEqual({
      enabled: false,
      unlocked: false,
      expiresAt: null,
    })
  })

  it('reports the remaining window when a valid cookie is held', async () => {
    householdsWithPin.add(HOUSEHOLD)
    const issuedAt = Date.now()
    cookieJar.set(UNLOCK_COOKIE_NAME, signUnlockToken(HOUSEHOLD, USER, issuedAt))

    const state = await getParentalLockState(HOUSEHOLD)
    expect(state.enabled).toBe(true)
    expect(state.unlocked).toBe(true)
    expect(state.expiresAt).toBe(issuedAt + UNLOCK_DURATION_MS)
  })
})

// ---------------------------------------------------------------------------

/**
 * MUTATION CHECK: delete the `isParentalLockEnabled` branch that demands the
 * current PIN and "requires the current PIN" fails — which is the bypass that
 * would otherwise let a child overwrite the lock they cannot open.
 */
describe('setParentalPin', () => {
  beforeEach(() => {
    memberRoles.set(`${HOUSEHOLD}:${USER}`, 'admin')
  })

  it('sets a first PIN through the RPC, sending the PIN and never a hash', async () => {
    const calls: Array<Record<string, unknown>> = []
    rpcHandler = (fn, args) => {
      calls.push({ fn, ...args })
      return { data: true, error: null }
    }

    const result = await setParentalPin(HOUSEHOLD, null, '4321')

    expect(result).toEqual({ success: true })
    expect(calls).toEqual([
      { fn: 'set_parental_pin', p_household_id: HOUSEHOLD, p_pin: '4321' },
    ])
  })

  it('requires the current PIN when one is already set', async () => {
    householdsWithPin.add(HOUSEHOLD)
    rpcHandler = (fn) => {
      if (fn === 'verify_parental_pin') return { data: false, error: null }
      throw new Error('set_parental_pin must not be reached without the current PIN')
    }

    const result = await setParentalPin(HOUSEHOLD, '0000', '4321')
    expect(result.error).toBe('Incorrect PIN')
  })

  it('verifies the current PIN through the SAME throttled RPC as the keypad', async () => {
    householdsWithPin.add(HOUSEHOLD)
    rpcHandler = (fn) => {
      if (fn === 'verify_parental_pin') {
        return {
          data: null,
          error: { code: 'PT429', message: 'Too many incorrect PIN attempts. Try again in 15 minute(s).' },
        }
      }
      throw new Error('set_parental_pin must not be reached while throttled')
    }

    const result = await setParentalPin(HOUSEHOLD, '0000', '4321')
    expect(result.throttled).toBe(true)
  })

  it('drops the unlock cookie after a successful change', async () => {
    householdsWithPin.add(HOUSEHOLD)
    rpcHandler = () => ({ data: true, error: null })

    await setParentalPin(HOUSEHOLD, '1234', '4321')
    expect(cookieJar.has(UNLOCK_COOKIE_NAME)).toBe(false)
  })

  it('refuses a non-admin member', async () => {
    memberRoles.set(`${HOUSEHOLD}:${USER}`, 'member')
    rpcHandler = () => {
      throw new Error('no RPC should run for a non-admin')
    }

    expect(await setParentalPin(HOUSEHOLD, null, '4321')).toEqual({
      error: 'Only admins can manage parental lock',
    })
  })

  it.each(['12', '12345', 'abcd'])('refuses a malformed new PIN (%s)', async (pin) => {
    expect((await setParentalPin(HOUSEHOLD, null, pin)).error).toBe(
      'PIN must be exactly 4 digits'
    )
  })

  it('disables the lock by passing a null PIN to the RPC', async () => {
    householdsWithPin.add(HOUSEHOLD)
    const calls: Array<Record<string, unknown>> = []
    rpcHandler = (fn, args) => {
      calls.push({ fn, ...args })
      return { data: true, error: null }
    }

    const result = await setParentalPin(HOUSEHOLD, '1234', null)

    expect(result).toEqual({ success: true })
    expect(calls.at(-1)).toEqual({
      fn: 'set_parental_pin',
      p_household_id: HOUSEHOLD,
      p_pin: null,
    })
  })
})

// ---------------------------------------------------------------------------

/**
 * MUTATION CHECK: change `toPublicHousehold` to spread the row unchanged and
 * every case here fails. This is the regression guard for the original defect —
 * a `select('*')` row reaching a client component intact.
 */
describe('toPublicHousehold', () => {
  const row = {
    id: HOUSEHOLD,
    name: 'Test Family',
    timezone: 'America/Chicago',
    location_zip: '60601',
    location_name: 'Chicago',
    sleep_start: '21:00',
    sleep_end: '06:00',
    parental_lock_pin_hash: '$2a$10$abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ012',
    parental_lock_pin_salt: 'deadbeef',
    settings: {},
    is_premium: false,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
  } as unknown as Household

  it('removes the hash and the salt entirely, not merely nulls them', () => {
    const publicRow = toPublicHousehold(row)

    expect('parental_lock_pin_hash' in publicRow).toBe(false)
    expect('parental_lock_pin_salt' in publicRow).toBe(false)
  })

  it('leaves nothing PIN-shaped in the serialised payload', () => {
    // This is the exact question that matters: what does React put on the wire?
    const serialised = JSON.stringify(toPublicHousehold(row))

    expect(serialised).not.toContain('$2a$')
    expect(serialised).not.toContain('deadbeef')
  })

  it('carries the enabled bit the UI needs in the secret’s place', () => {
    expect(toPublicHousehold(row).parental_lock_enabled).toBe(true)
    expect(
      toPublicHousehold({ ...row, parental_lock_pin_hash: null }).parental_lock_enabled
    ).toBe(false)
  })

  it('preserves every non-secret column', () => {
    const publicRow = toPublicHousehold(row)
    expect(publicRow.id).toBe(HOUSEHOLD)
    expect(publicRow.name).toBe('Test Family')
    expect(publicRow.timezone).toBe('America/Chicago')
    expect(publicRow.sleep_start).toBe('21:00')
    expect(publicRow.is_premium).toBe(false)
  })
})


// ---------------------------------------------------------------------------

/**
 * REPO INVARIANT: no browser-reachable `select('*')` on `households`.
 *
 * Migration 00037 revokes column-level SELECT on the two PIN columns from
 * `anon` and `authenticated`. Postgres expands `*` at PARSE time to every
 * column, revoked ones included, so a star select on households from a client
 * carrying the anon key now fails the whole query with 42501 — the screen does
 * not lose two fields, it loses the household entirely and looks to the user
 * like "you have no household".
 *
 * A type check cannot see this: `select('*')` is perfectly well-typed. The only
 * thing between a future edit and a hard failure for every user of that screen
 * is this test.
 *
 * `service_role` is deliberately exempt — 00037 names only PUBLIC/anon/
 * authenticated in its REVOKE, and service_role retains table-level SELECT
 * (verified against the live catalogue). Star selects through the admin client
 * are therefore safe and are left alone.
 */
describe('no browser-reachable select(*) on households', () => {
  /** Identifiers that hold a service-role client in this codebase. */
  const SERVICE_ROLE_CLIENTS = new Set(['admin', 'adminClient', 'supabaseAdmin'])

  interface Site {
    file: string
    line: number
    client: string
    columns: string
  }

  function collectHouseholdSelects(root: string): Site[] {
    const sites: Site[] = []

    function walk(dir: string) {
      for (const entry of readdirSync(dir)) {
        if (entry === 'node_modules' || entry.startsWith('.')) continue
        const full = joinPath(dir, entry)
        if (statSync(full).isDirectory()) walk(full)
        else if (/\.(ts|tsx)$/.test(full)) inspect(full)
      }
    }

    function inspect(file: string) {
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (!/\.from\(\s*['"`]households['"`]\s*\)/.test(line)) return

        // The client the chain hangs off. Three shapes occur in this codebase:
        //   await admin.from('households')          -- inline
        //   await admin\n  .from('households')      -- awaited, broken line
        //   admin\n  .from('households')            -- inside Promise.all([...])
        // The third has no `await` at all, which an earlier version of this
        // scanner required; it reported `<unknown>` for both layout.tsx sites
        // and failed rather than passing vacuously, which is how it should
        // behave when it cannot tell.
        let client = '<unknown>'
        for (let b = i; b >= Math.max(0, i - 4); b--) {
          // `await admin.from(` / `admin.from(` on one line.
          const inline = lines[b].match(/([A-Za-z_$][\w$]*)\s*\.from\(/)
          if (inline) {
            client = inline[1]
            break
          }
          // `const { data } = await admin` with `.from(` on the next line.
          const awaited = lines[b].match(/await\s+([A-Za-z_$][\w$]*)\s*$/)
          if (awaited) {
            client = awaited[1]
            break
          }
          // A bare receiver on its own line, as inside `Promise.all([ ... ])`.
          const bare = lines[b].match(/^\s*([A-Za-z_$][\w$]*)\s*,?\s*$/)
          if (bare) {
            client = bare[1]
            break
          }
        }

        // The select argument, on this line or shortly after.
        let columns = '<none>'
        for (let f = i; f <= Math.min(lines.length - 1, i + 8); f++) {
          const m = lines[f].match(/\.select\(\s*(['"`])([\s\S]*?)\1/)
          if (m) {
            columns = m[2]
            break
          }
          if (/\.select\(\s*$/.test(lines[f])) {
            // Multi-line `.select(` — read the first quoted chunk after it,
            // skipping comment lines.
            const next = lines
              .slice(f + 1, f + 8)
              .find((l) => l.trim().length > 0 && !l.trim().startsWith('//'))
            const q = next?.match(/(['"`])([\s\S]*?)\1/)
            columns = q ? q[2] : '<multiline>'
            break
          }
        }

        sites.push({ file, line: i + 1, client, columns })
      })
    }

    walk(root)
    return sites
  }

  const WEB_SRC = resolvePath(__dirname, '..')
  const MOBILE_SRC = resolvePath(__dirname, '../../../mobile')

  it('finds household queries to check (guards against a broken scanner)', () => {
    // A scanner that silently matched nothing would make every assertion below
    // vacuously true.
    expect(collectHouseholdSelects(WEB_SRC).length).toBeGreaterThan(5)
  })

  it('scanner detects a select(*) on households in a synthetic source tree', () => {
    // apps/mobile is local-first and no longer queries Supabase households, so
    // scanning it legitimately finds nothing and cannot prove the scanner
    // works. Prove it against a synthetic fixture instead, so the mobile
    // assertions below stay meaningful rather than vacuously true.
    const dir = mkdtempSync(joinPath(tmpdir(), 'household-scan-'))
    try {
      writeFileSync(
        joinPath(dir, 'sample.ts'),
        // Split so this test file's own source does not match the scanner,
        // which also walks apps/web/src/__tests__.
        "const { data } = await supabase.from('house" + "holds').select('*')\n",
      )
      const sites = collectHouseholdSelects(dir)
      expect(sites).toHaveLength(1)
      expect(sites[0]).toMatchObject({ client: 'supabase', columns: '*', line: 1 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('apps/mobile: has no household queries (local-first, no Supabase households access)', () => {
    expect(collectHouseholdSelects(MOBILE_SRC)).toEqual([])
  })

  it('apps/web: every select(*) on households goes through the service role', () => {
    // `<unknown>` counts as an offender: if the scanner cannot prove the query
    // runs as service_role, it must not be assumed safe.
    const offenders = collectHouseholdSelects(WEB_SRC)
      .filter((s) => s.columns === '*')
      .filter((s) => !SERVICE_ROLE_CLIENTS.has(s.client))
      .map((s) => `${s.file.replace(WEB_SRC, 'apps/web/src')}:${s.line} (client: ${s.client})`)

    expect(offenders).toEqual([])
  })

  it('apps/mobile: no select(*) on households at all', () => {
    // Mobile has no service-role client — every query runs with the anon key
    // and the user's session, so a star select is always fatal there.
    const offenders = collectHouseholdSelects(MOBILE_SRC)
      .filter((s) => s.columns === '*')
      .map((s) => `${s.file.replace(MOBILE_SRC, 'apps/mobile')}:${s.line} (client: ${s.client})`)

    expect(offenders).toEqual([])
  })

  it('apps/mobile: named household columns never include the PIN columns', () => {
    const leaks = collectHouseholdSelects(MOBILE_SRC)
      .filter((s) => /parental_lock_pin/.test(s.columns))
      .map((s) => `${s.file.replace(MOBILE_SRC, 'apps/mobile')}:${s.line}`)

    expect(leaks).toEqual([])
  })
})
