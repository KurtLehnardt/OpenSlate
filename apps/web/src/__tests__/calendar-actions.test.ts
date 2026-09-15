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

function createChainMock() {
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
    single: mockSingle,
  }
  // Make all chainable methods return the chain
  for (const key of Object.keys(chain)) {
    if (typeof chain[key] === 'function' && key !== 'single') {
      chain[key] = vi.fn().mockReturnValue(chain)
    }
  }
  chain.single = mockSingle
  return chain
}

const adminChain = createChainMock()
// Typed with the table argument the mockImplementation calls below actually
// take; a bare `vi.fn(() => ...)` infers a zero-arg signature and rejects them.
const mockAdminFrom = vi.fn<(table: string) => typeof adminChain>(() => adminChain)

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

vi.mock('@/lib/google-calendar-write', () => ({
  pushEventToGoogle: vi.fn(),
  updateEventOnGoogle: vi.fn(),
  deleteEventOnGoogle: vi.fn(),
}))

// ---------------------------------------------------------------------------
// Import the actions under test (after mocks are set up)
// ---------------------------------------------------------------------------
import { createEvent, updateEvent, deleteEvent, getEvents } from '@/app/(dashboard)/calendar/actions'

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
      const memberChain = createChainMock()
      memberChain.single = vi.fn().mockResolvedValue({ data: { id: 'member-1' } })

      const eventChain = createChainMock()
      eventChain.single = vi.fn().mockResolvedValue({
        data: { id: 'evt-1', household_id: 'hh-1', title: 'Dinner', google_event_id: null },
        error: null,
      })

      const syncedChain = createChainMock()
      syncedChain.single = vi.fn().mockResolvedValue({ data: null })

      mockAdminFrom.mockImplementation((table: string) => {
        if (table === 'members') return memberChain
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
