import { parse as parseUrl } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const upsert = vi.fn<(row: Record<string, unknown>) => Promise<{ error: null }>>(async () => ({ error: null }))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({ data: { id: 'mem-1' } }),
        upsert,
      }
      return query
    },
  }),
}))

import { savePushSubscription } from '@/app/(dashboard)/household/notifications/actions'
import { isPushServiceEndpoint } from '@/lib/push-endpoint'

const SERVICES = [
  'https://fcm.googleapis.com/fcm/send/abc',
  'https://jmt17.google.com/fcm/send/abc',
  'https://updates.push.services.mozilla.com/wpush/v2/abc',
  'https://web.push.apple.com/abc',
  'https://wns2-by3p.notify.windows.com/w/?token=abc',
]
const OTHERS = [
  'http://fcm.googleapis.com/fcm/send/abc',
  'https://fcm.googleapis.com:8443/fcm/send/abc',
  'https://user@fcm.googleapis.com/fcm/send/abc',
  'https://storage.googleapis.com/abc',
  'https://push.apple.com.example.com/abc',
  'https://examplenotify.windows.com/abc',
  'https://example.com/abc',
  'https://127.0.0.1/abc',
  'https://127.0.0.1%2epush.apple.com/x',
  'https://internal.example;.push.apple.com/x',
  'https://example.com\\.push.apple.com/x',
  'https://example.com#.push.apple.com/x',
  'https://example.com?.notify.windows.com/x',
  'https://user@web.push.apple.com/x',
  'https://web.push.apple.com:443/x',
  'https://web.push.apple.com',
  'https://.push.apple.com/x',
  ' https://web.push.apple.com/x',
  'https://web.push.apple.com/x\n',
  'https://example.com/\nhttps://web.push.apple.com/x',
  'https:\\\\web.push.apple.com/x',
  'not a link',
]

describe('isPushServiceEndpoint', () => {
  it.each(SERVICES)('accepts %s', (url) => expect(isPushServiceEndpoint(url)).toBe(true))

  it.each([
    ...SERVICES,
    'https://fcm.googleapis.com/fcm/send/a:b_c-d@e;f%2e\\g?h#i',
    'https://WEB.push.apple.com/Q@example.com/',
    'https://a-b.c1.notify.windows.com/w/?token=a%2fb%3d&x=https://example.com/',
  ])('both URL parsers see the same host in %s', (url) => {
    expect(isPushServiceEndpoint(url)).toBe(true)
    const older = parseUrl(url)
    const newer = new URL(url)
    expect(older.hostname).toBe(newer.hostname)
    expect(older.protocol).toBe(newer.protocol)
    expect([older.port, older.auth, newer.port, newer.username]).toEqual([null, null, '', ''])
  })

  it.each(OTHERS)('refuses %s', (url) => expect(isPushServiceEndpoint(url)).toBe(false))
})

describe('savePushSubscription', () => {
  beforeEach(() => upsert.mockClear())

  const save = (endpoint: string) => {
    const form = new FormData()
    for (const [k, v] of Object.entries({ endpoint, p256dh: 'p', auth: 'a', householdId: 'house-1' })) form.set(k, v)
    return savePushSubscription(form)
  }

  it('saves a browser subscription', async () => {
    expect(await save(SERVICES[0])).toEqual({ success: true })
    expect(upsert.mock.calls[0][0]).toMatchObject({ endpoint: SERVICES[0], member_id: 'mem-1' })
  })

  it('does not save another address', async () => {
    expect(await save('https://example.com/abc')).toHaveProperty('error')
    expect(upsert).not.toHaveBeenCalled()
  })
})
