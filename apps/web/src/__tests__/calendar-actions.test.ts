import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// Mock Supabase clients
// ---------------------------------------------------------------------------

const mockSingle = vi.fn()
const mockSelect = vi.fn(() => ({ single: mockSingle }))
const mockInsert = vi.fn(() => ({ select: mockSelect }))
const mockUpdate = vi.fn(() => ({ eq: vi.fn(() => ({ select: mockSelect })) }))
const mockDeleteFn = vi.fn(() => ({ eq: vi.fn(() => ({ error: null })) }))
const mockEq = vi.fn().mockReturnThis()
const mockOr = vi.fn().mockReturnThis()
const mockGte = vi.fn().mockReturnThis()
const mockLte = vi.fn().mockReturnThis()
const mockOrder = vi.fn().mockReturnThis()
const mockLimit = vi.fn(() => ({ single: mockSingle }))

/**
 * The parental-lock gate (lib/parental-lock.ts) resolves through `maybeSingle`,
 * and it asks TWO different questions of TWO different tables:
 *
 *   members    -- "is this caller a member of the household?"  (must be yes, or
 *                 the gate refuses before it looks at the lock at all)
 *   households -- "does this household have a PIN configured?" (the filtered
 *                 `.not(hash,'is',null)` probe)
 *
 * One shared `maybeSingle` cannot answer both, so the mock routes by table.
 * Defaults are "caller is a member" + "no PIN configured", which makes the lock
 * transparent to every pre-existing test. Tests that want the lock ON override
 * `mockHouseholdMaybeSingle`.
 */
const mockMemberMaybeSingle = vi.fn()
const mockHouseholdMaybeSingle = vi.fn()

function maybeSingleFor(table: string) {
  return table === 'members' ? mockMemberMaybeSingle : mockHouseholdMaybeSingle
}

function createChainMock(table = 'events') {
  const chain: any = {
    select: vi.fn().mockReturnThis(),
    insert: mockInsert,
    update: mockUpdate,
    delete: mockDeleteFn,
    eq: mockEq,
    or: mockOr,
    gte: mockGte,
    lte: mockLte,
    order: mockOrder,
    limit: mockLimit,
    // `.not('parental_lock_pin_hash', 'is', null)` — the filter the gate uses so
    // the digest is never selected into a variable.
    not: vi.fn().mockReturnThis(),
    single: mockSingle,
    maybeSingle: maybeSingleFor(table),
  }
  // Make all chainable methods return the chain
  for (const key of Object.keys(chain)) {
    if (typeof chain[key] === 'function' && key !== 'single' && key !== 'maybeSingle') {
      chain[key] = vi.fn().mockReturnValue(chain)
    }
  }
  chain.single = mockSingle
  chain.maybeSingle = maybeSingleFor(table)
  return chain
}

const chainsByTable: Record<string, ReturnType<typeof createChainMock>> = {
  members: createChainMock('members'),
  households: createChainMock('households'),
  events: createChainMock('events'),
}

const mockAdminFrom = vi.fn(
  (table: string) => chainsByTable[table] ?? chainsByTable.events
)

const mockAuthGetUser = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() =>
    Promise.resolve({
      auth: { getUser: mockAuthGetUser },
    })
  ),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: mockAdminFrom,
  })),
}))

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))

/** Cookie jar for the parental-lock unlock token. Empty = locked. */
const testCookies = new Map<string, string>()

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      testCookies.has(name) ? { name, value: testCookies.get(name) } : undefined,
    set: (name: string, value: string) => {
      testCookies.set(name, value)
    },
    delete: (name: string) => {
      testCookies.delete(name)
    },
  }),
}))

vi.mock('@/lib/google-calendar-write', () => ({
  pushEventToGoogle: vi.fn(),
  updateEventOnGoogle: vi.fn(),
  deleteEventOnGoogle: vi.fn(),
}))

// ---------------------------------------------------------------------------
// Import the actions under test (after mocks are set up)
// ---------------------------------------------------------------------------
import { createEvent, updateEvent, deleteEvent, getEvents } from '@/app/(dashboard)/calendar/actions'
import { signUnlockToken, UNLOCK_COOKIE_NAME, UNLOCK_DURATION_MS } from '@/lib/parental-lock-token'

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) {
    fd.set(k, v)
  }
  return fd
}

describe('calendar actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Default: authenticated user
    mockAuthGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
    })
    // Default: caller is a member
    mockSingle.mockResolvedValue({ data: { id: 'member-1' } })
    // Default: the caller is a member, and the household has no parental PIN,
    // so the lock is inert for every test that does not opt in.
    mockMemberMaybeSingle.mockResolvedValue({ data: { id: 'member-1' }, error: null })
    mockHouseholdMaybeSingle.mockResolvedValue({ data: null, error: null })
    testCookies.clear()
    process.env.ENCRYPTION_KEY = 'a'.repeat(64)
  })

  describe('createEvent', () => {
    it('returns error when user is not authenticated', async () => {
      mockAuthGetUser.mockResolvedValue({ data: { user: null } })
      const fd = makeFormData({ title: 'Test', start_time: '2025-03-15T09:00:00Z', householdId: 'hh-1' })
      const result = await createEvent(fd)
      expect(result).toEqual({ error: 'Not authenticated' })
    })

    it('returns error when title is empty', async () => {
      const fd = makeFormData({ title: '', start_time: '2025-03-15T09:00:00Z', householdId: 'hh-1' })
      const result = await createEvent(fd)
      expect(result).toEqual({ error: 'Title is required' })
    })

    it('returns error when start_time is missing', async () => {
      const fd = makeFormData({ title: 'Test', householdId: 'hh-1' })
      const result = await createEvent(fd)
      expect(result).toEqual({ error: 'Start time is required' })
    })

    it('calls admin.from("events").insert with correct fields', async () => {
      // Setup chain for member check then event insert
      mockSingle
        .mockResolvedValueOnce({ data: { id: 'member-1' } }) // caller member check
        .mockResolvedValueOnce({ data: { id: 'evt-1', household_id: 'hh-1', title: 'Dinner', google_event_id: null }, error: null }) // insert

      // Override from to handle both 'members' and 'events' tables
      const memberChain = createChainMock('members')
      memberChain.single = vi.fn().mockResolvedValue({ data: { id: 'member-1' } })

      const eventChain = createChainMock('events')
      eventChain.single = vi.fn().mockResolvedValue({
        data: { id: 'evt-1', household_id: 'hh-1', title: 'Dinner', google_event_id: null },
        error: null,
      })

      const syncedChain = createChainMock('events')
      syncedChain.single = vi.fn().mockResolvedValue({ data: null })

      mockAdminFrom.mockImplementation((table: string) => {
        if (table === 'members') return memberChain
        if (table === 'households') return chainsByTable.households
        if (table === 'synced_calendars') return syncedChain
        return eventChain
      })

      const fd = makeFormData({
        title: 'Dinner',
        start_time: '2025-03-15T18:00:00Z',
        end_time: '2025-03-15T19:00:00Z',
        householdId: 'hh-1',
        all_day: 'false',
      })

      const result = await createEvent(fd)
      expect(result.error).toBeUndefined()
      expect(result.event).toBeDefined()
      expect(mockAdminFrom).toHaveBeenCalledWith('events')
    })
  })

  /**
   * PARENTAL LOCK, enforced in the server action rather than in the UI.
   *
   * These are the tests the feature never had: before this, `isLocked` gated
   * nothing and `createEvent` accepted every request regardless of lock state.
   *
   * MUTATION CHECK: delete the `assertParentalUnlocked` call from `createEvent`
   * and "refuses to create an event while locked" fails. Remove the expiry
   * check in `verifyUnlockToken` and "an expired unlock does not count" fails.
   * Remove the signature check and "a forged unlock cookie does not count"
   * fails.
   */
  describe('createEvent under a parental lock', () => {
    const LOCKED = { error: 'Parental lock is on. Tap the lock icon in the header to enter your PIN.' }

    function enableLock() {
      // The lock-enabled probe selects `id` from households filtered on a
      // non-null hash. Membership keeps its default of "yes", so these tests
      // exercise the lock and not the membership guard in front of it.
      mockHouseholdMaybeSingle.mockResolvedValue({ data: { id: 'hh-1' }, error: null })
    }

    function goodFormData() {
      return makeFormData({
        title: 'Dinner',
        start_time: '2025-03-15T18:00:00Z',
        householdId: 'hh-1',
      })
    }

    it('refuses to create an event while locked', async () => {
      enableLock()
      expect(await createEvent(goodFormData())).toEqual(LOCKED)
      expect(mockInsert).not.toHaveBeenCalled()
    })

    it('allows the create once a valid unlock cookie is held', async () => {
      enableLock()
      testCookies.set(UNLOCK_COOKIE_NAME, signUnlockToken('hh-1', 'user-1'))

      const eventChain = createChainMock('events')
      eventChain.single = vi.fn().mockResolvedValue({
        data: { id: 'evt-1', household_id: 'hh-1', title: 'Dinner', google_event_id: null },
        error: null,
      })
      const syncedChain = createChainMock('events')
      syncedChain.single = vi.fn().mockResolvedValue({ data: null })
      mockAdminFrom.mockImplementation((table: string) => {
        if (table === 'members') return chainsByTable.members
        if (table === 'households') return chainsByTable.households
        if (table === 'synced_calendars') return syncedChain
        return eventChain
      })

      const result = await createEvent(goodFormData())
      expect(result.error).toBeUndefined()
    })

    it('an expired unlock does not count', async () => {
      enableLock()
      testCookies.set(
        UNLOCK_COOKIE_NAME,
        signUnlockToken('hh-1', 'user-1', Date.now() - (UNLOCK_DURATION_MS + 1000))
      )

      expect(await createEvent(goodFormData())).toEqual(LOCKED)
    })

    it('a forged unlock cookie does not count', async () => {
      enableLock()
      process.env.ENCRYPTION_KEY = 'b'.repeat(64)
      const forged = signUnlockToken('hh-1', 'user-1')
      process.env.ENCRYPTION_KEY = 'a'.repeat(64)
      testCookies.set(UNLOCK_COOKIE_NAME, forged)

      expect(await createEvent(goodFormData())).toEqual(LOCKED)
    })

    it("another household's unlock does not count", async () => {
      enableLock()
      testCookies.set(UNLOCK_COOKIE_NAME, signUnlockToken('hh-OTHER', 'user-1'))

      expect(await createEvent(goodFormData())).toEqual(LOCKED)
    })
  })

  describe('updateEvent', () => {
    it('returns error when not authenticated', async () => {
      mockAuthGetUser.mockResolvedValue({ data: { user: null } })
      const fd = makeFormData({ eventId: 'evt-1', title: 'Updated', start_time: '2025-03-15T09:00:00Z' })
      const result = await updateEvent(fd)
      expect(result).toEqual({ error: 'Not authenticated' })
    })

    it('returns error when title is empty', async () => {
      const fd = makeFormData({ eventId: 'evt-1', title: '  ', start_time: '2025-03-15T09:00:00Z' })
      const result = await updateEvent(fd)
      expect(result).toEqual({ error: 'Title is required' })
    })
  })

  describe('deleteEvent', () => {
    it('returns error when not authenticated', async () => {
      mockAuthGetUser.mockResolvedValue({ data: { user: null } })
      const result = await deleteEvent('evt-1')
      expect(result).toEqual({ error: 'Not authenticated' })
    })

    it('verifies admin role before deleting', async () => {
      // Event exists
      const eventChain = createChainMock()
      eventChain.single = vi.fn().mockResolvedValue({
        data: { household_id: 'hh-1', google_event_id: null },
      })

      // Caller is a member (not admin)
      const memberChain = createChainMock()
      memberChain.single = vi.fn().mockResolvedValue({
        data: { id: 'member-1', role: 'member' },
      })

      mockAdminFrom.mockImplementation((table: string) => {
        if (table === 'members') return memberChain
        return eventChain
      })

      const result = await deleteEvent('evt-1')
      expect(result).toEqual({ error: 'Only admins can delete events' })
    })
  })

  describe('getEvents', () => {
    it('returns error when not authenticated', async () => {
      mockAuthGetUser.mockResolvedValue({ data: { user: null } })
      const result = await getEvents('hh-1', '2025-03-01', '2025-03-31')
      expect(result).toEqual({ error: 'Not authenticated', events: [] })
    })
  })
})
