import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { MemberSendResult } from '@/lib/push'

/**
 * The reminder cron must write a sent_notifications receipt only after a push
 * actually went out. A failed send leaves no receipt, so the reminder stays
 * eligible and the next run retries it; once it succeeds, later runs skip it.
 */

const EVENT_ID = 'evt-1'
const MEMBER_ID = 'mem-1'
const HOUSEHOLD_ID = 'hh-1'

type Row = Record<string, unknown>
const db: Record<string, Row[]> = {}
const inserts: { table: string; rows: Row[] }[] = []

/** Chainable stand-in for the PostgREST builder: filters are ignored, rows come from `db`. */
function builder(table: string) {
  const result = () => Promise.resolve({ data: db[table] ?? [], error: null })
  const b: Record<string, unknown> = {
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => result().then(res, rej),
    insert: (rows: Row[]) => {
      inserts.push({ table, rows })
      db[table] = [...(db[table] ?? []), ...rows]
      return Promise.resolve({ data: null, error: null })
    },
  }
  for (const m of ['select', 'not', 'gt', 'lte', 'in', 'eq']) b[m] = () => b
  return b
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: (t: string) => builder(t) }),
}))

const sendToMember = vi.fn<(memberId: string, payload: unknown) => Promise<MemberSendResult>>()
vi.mock('@/lib/push', () => ({ sendToMember: (...a: [string, unknown]) => sendToMember(...a) }))

const START = new Date('2026-12-10T18:00:00Z')

async function runCron(at: Date) {
  vi.setSystemTime(at)
  const { GET } = await import('@/app/api/cron/notifications/route')
  const req = new NextRequest('http://localhost/api/cron/notifications', {
    headers: { authorization: 'Bearer test-secret' },
  })
  const res = await GET(req)
  return (await res.json()) as { sent?: number; error?: string }
}

describe('notifications cron retries failed pushes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.stubEnv('CRON_SECRET', 'test-secret')
    for (const k of Object.keys(db)) delete db[k]
    inserts.length = 0
    sendToMember.mockReset()
    db.events = [
      {
        id: EVENT_ID,
        title: 'Dentist',
        start_time: START.toISOString(),
        reminder_minutes: 15,
        member_id: MEMBER_ID,
        household_id: HOUSEHOLD_ID,
      },
    ]
    db.households = [{ id: HOUSEHOLD_ID, timezone: 'UTC' }]
    db.notification_preferences = []
    db.sent_notifications = []
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('writes no receipt when every send fails, then sends and records on the next run', async () => {
    sendToMember.mockResolvedValueOnce({ lookupFailed: false, delivered: 0, failed: 1 })
    expect(await runCron(new Date(START.getTime() - 20 * 60_000))).toEqual({ sent: 0 })
    expect(inserts).toHaveLength(0)

    sendToMember.mockResolvedValueOnce({ lookupFailed: false, delivered: 1, failed: 0 })
    expect(await runCron(new Date(START.getTime() - 15 * 60_000))).toEqual({ sent: 1 })
    expect(inserts).toEqual([
      {
        table: 'sent_notifications',
        rows: [{ event_id: EVENT_ID, member_id: MEMBER_ID, notification_type: 'event_reminder' }],
      },
    ])

    // Already recorded: a later run in the window does not send again.
    expect(await runCron(new Date(START.getTime() - 10 * 60_000))).toEqual({ sent: 0 })
    expect(sendToMember).toHaveBeenCalledTimes(2)
  })

  it('writes no receipt when the subscription lookup fails or the send rejects', async () => {
    sendToMember.mockResolvedValueOnce({ lookupFailed: true, delivered: 0, failed: 0 })
    expect(await runCron(new Date(START.getTime() - 20 * 60_000))).toEqual({ sent: 0 })
    sendToMember.mockRejectedValueOnce(new Error('boom'))
    expect(await runCron(new Date(START.getTime() - 15 * 60_000))).toEqual({ sent: 0 })
    expect(inserts).toHaveLength(0)
    expect(sendToMember).toHaveBeenCalledTimes(2)
  })

  it('uses the real time left in the push text', async () => {
    sendToMember.mockResolvedValueOnce({ lookupFailed: false, delivered: 1, failed: 0 })
    await runCron(new Date(START.getTime() - 19 * 60_000))
    expect(sendToMember).toHaveBeenCalledWith(
      MEMBER_ID,
      expect.objectContaining({ body: 'Dentist in 19 minutes' })
    )
  })
})
