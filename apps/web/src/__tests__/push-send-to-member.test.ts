import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shouldRecordReminderReceipt } from '@/lib/reminder-window'

/**
 * sendToMember must only try web subscriptions that have an endpoint (mobile
 * rows have a NULL endpoint and go through Expo), prune endpoints the push
 * service reports as gone (404 and 410), and keep transient failures so the
 * reminder cron can retry.
 */

type Row = Record<string, unknown>

let rows: Row[] = []
let deletedIds: string[] = []
let lastFilters: { eq: [string, unknown][]; notNull: string[] } = { eq: [], notNull: [] }

/** In-memory push_subscriptions that honours .eq() and .not(col, 'is', null). */
function fakeTable() {
  const eqs: [string, unknown][] = []
  const notNulls: string[] = []
  const select = {
    eq(col: string, val: unknown) {
      eqs.push([col, val])
      return select
    },
    not(col: string, op: string, val: unknown) {
      if (op === 'is' && val === null) notNulls.push(col)
      return select
    },
    then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
      lastFilters = { eq: eqs, notNull: notNulls }
      const data = rows.filter(
        (r) => eqs.every(([c, v]) => r[c] === v) && notNulls.every((c) => r[c] !== null && r[c] !== undefined)
      )
      return Promise.resolve({ data, error: null }).then(res, rej)
    },
  }
  return {
    select: () => select,
    delete: () => ({
      in: (_col: string, ids: string[]) => {
        deletedIds.push(...ids)
        rows = rows.filter((r) => !ids.includes(r.id as string))
        return Promise.resolve({ error: null })
      },
    }),
  }
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => fakeTable() }),
}))

const sendNotification = vi.fn<(sub: { endpoint: string }, body: string) => Promise<unknown>>()
vi.mock('web-push', () => ({
  default: {
    setVapidDetails: vi.fn(),
    sendNotification: (sub: { endpoint: string }, body: string) => sendNotification(sub, body),
  },
}))

const payload = { title: 'Upcoming Event', body: 'Dentist in 15 minutes' }

const webRow = (id: string, endpoint: string): Row => ({
  id,
  member_id: 'mem-1',
  platform: 'web',
  endpoint,
  p256dh: 'p',
  auth: 'a',
})
const mobileRow = (id: string, platform: 'ios' | 'android'): Row => ({
  id,
  member_id: 'mem-1',
  platform,
  endpoint: null,
  p256dh: null,
  auth: null,
  expo_push_token: `ExponentPushToken[${id}]`,
})

async function send() {
  const { sendToMember } = await import('@/lib/push')
  return sendToMember('mem-1', payload)
}

describe('sendToMember', () => {
  beforeEach(() => {
    rows = []
    deletedIds = []
    sendNotification.mockReset()
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'pub')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('queries only web subscriptions with a non-null endpoint', async () => {
    await send()
    expect(lastFilters.eq).toEqual(
      expect.arrayContaining([
        ['member_id', 'mem-1'],
        ['platform', 'web'],
      ])
    )
    expect(lastFilters.notNull).toEqual(['endpoint'])
  })

  it('mobile-only member: nothing attempted, zero counts, so the cron records a receipt', async () => {
    rows = [mobileRow('m1', 'ios'), mobileRow('m2', 'android')]
    const result = await send()
    expect(sendNotification).not.toHaveBeenCalled()
    expect(result).toEqual({ lookupFailed: false, delivered: 0, failed: 0 })
    // No failure, so the reminder is marked done and is not retried every run.
    expect(shouldRecordReminderReceipt(result)).toBe(true)
  })

  it('mixed member: pushes only to the web endpoint', async () => {
    rows = [mobileRow('m1', 'ios'), webRow('w1', 'https://fcm.googleapis.com/fcm/send/w1'), mobileRow('m2', 'android')]
    sendNotification.mockResolvedValue({})
    const result = await send()
    expect(sendNotification).toHaveBeenCalledTimes(1)
    expect(sendNotification.mock.calls[0][0].endpoint).toBe('https://fcm.googleapis.com/fcm/send/w1')
    expect(result).toEqual({ lookupFailed: false, delivered: 1, failed: 0 })
    expect(deletedIds).toEqual([])
  })

  it.each([404, 410])('prunes an endpoint that answers %i and does not count it as failed', async (statusCode) => {
    rows = [webRow('gone', 'https://fcm.googleapis.com/fcm/send/gone'), webRow('ok', 'https://fcm.googleapis.com/fcm/send/ok')]
    sendNotification.mockImplementation(async (sub) => {
      if (sub.endpoint.endsWith('/gone')) throw Object.assign(new Error('gone'), { statusCode })
      return {}
    })
    const result = await send()
    expect(deletedIds).toEqual(['gone'])
    expect(rows.map((r) => r.id)).toEqual(['ok'])
    expect(result).toEqual({ lookupFailed: false, delivered: 1, failed: 0 })
  })

  it('an endpoint outside the browser push services is skipped, kept and not retried', async () => {
    rows = [webRow('other', 'https://push.example/x'), webRow('ok', 'https://web.push.apple.com/ok')]
    sendNotification.mockResolvedValue({})
    const result = await send()
    expect(sendNotification.mock.calls.map(([sub]) => sub.endpoint)).toEqual(['https://web.push.apple.com/ok'])
    expect(result).toEqual({ lookupFailed: false, delivered: 1, failed: 0 })
    expect(deletedIds).toEqual([])
  })

  it('a transient 500 is kept, counted as failed, and not recorded as done', async () => {
    rows = [webRow('w1', 'https://fcm.googleapis.com/fcm/send/w1')]
    sendNotification.mockRejectedValue(Object.assign(new Error('boom'), { statusCode: 500 }))
    const result = await send()
    expect(deletedIds).toEqual([])
    expect(rows).toHaveLength(1)
    expect(result).toEqual({ lookupFailed: false, delivered: 0, failed: 1 })
    expect(shouldRecordReminderReceipt(result)).toBe(false)
  })
})
