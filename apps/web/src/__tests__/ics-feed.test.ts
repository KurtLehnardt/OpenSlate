import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type https from 'node:https'
import type { ClientRequest } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_FEED_BYTES, fetchAndParseICS } from '@/lib/ics-sync'
import type { RequestFn, ResolvedAddress, Resolver } from '@/lib/recipe-link-fetch'

/**
 * Calendar feeds are read through the pinned link fetch. No network: DNS and
 * the https request are fakes, and a global fetch fails the test.
 */

interface Reply {
  status?: number
  headers?: Record<string, string>
  body?: string
}

const PUBLIC: ResolvedAddress[] = [{ address: '93.184.215.14', family: 4 }]
const FEED = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//test//EN',
  'BEGIN:VEVENT',
  'UID:one',
  'DTSTAMP:20270101T000000Z',
  'DTSTART:20270105T150000Z',
  'DTEND:20270105T160000Z',
  'SUMMARY:Café visit',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n')

function fakes(replies: Record<string, Reply>, hosts: Record<string, ResolvedAddress[]> = {}) {
  const calls: https.RequestOptions[] = []
  const resolve: Resolver = async (host) => hosts[host] ?? PUBLIC
  const request = ((opts: https.RequestOptions) => {
    calls.push(opts)
    const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: () => unknown }
    req.destroy = () => req
    req.end = () =>
      setImmediate(() => {
        const reply = replies[`${opts.hostname}${opts.path}`] ?? { status: 404 }
        const res = Object.assign(new PassThrough(), { statusCode: reply.status ?? 200, headers: reply.headers ?? {} })
        req.emit('response', res)
        res.end(reply.body)
      })
    return req as unknown as ClientRequest
  }) as RequestFn
  return { calls, resolve, request }
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('global fetch used'))))
})
afterEach(() => vi.unstubAllGlobals())

describe('fetchAndParseICS', () => {
  it.each(['text/calendar; charset=utf-8', 'text/plain', 'application/octet-stream', ''])(
    'reads a feed sent as %j',
    async (type) => {
      const net = fakes({ 'cal.example.com/a.ics?key=1': { headers: { 'content-type': type }, body: FEED } })
      const events = await fetchAndParseICS('https://cal.example.com/a.ics?key=1', net)
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ uid: 'one', title: 'Café visit', allDay: false })
      expect(events[0].start.toISOString()).toBe('2027-01-05T15:00:00.000Z')
      expect(net.calls[0].headers).toMatchObject({ Accept: 'text/calendar, */*;q=0.5' })
      expect(String((net.calls[0].headers as Record<string, string>)['User-Agent'])).toContain('calendar feed')
    }
  )

  it('follows a redirect to another public address, also with a sign-in word in its path', async () => {
    const net = fakes({
      'cal.example.com/a': { status: 302, headers: { location: 'https://feeds.example.com/auth/a.ics' } },
      'feeds.example.com/auth/a.ics': { body: FEED },
    })
    expect(await fetchAndParseICS('https://cal.example.com/a', net)).toHaveLength(1)
  })

  it('checks the address of every step before requesting it', async () => {
    const inside: ResolvedAddress[] = [{ address: '10.0.0.5', family: 4 }]
    const replies = { 'cal.example.com/a': { status: 302, headers: { location: 'https://in.example.com/a' } } }
    const net = fakes(replies, { 'in.example.com': inside })
    await expect(fetchAndParseICS('https://in.example.com/a', net)).rejects.toThrow('blocked_address')
    expect(net.calls).toHaveLength(0)
    await expect(fetchAndParseICS('https://cal.example.com/a', net)).rejects.toThrow('blocked_address')
    expect(net.calls.map((c) => c.hostname)).toEqual(['cal.example.com'])
    await expect(fetchAndParseICS('http://cal.example.com/a', net)).rejects.toThrow('invalid')
  })

  it('stops at the size limit', async () => {
    const headers = { 'content-length': String(MAX_FEED_BYTES + 1) }
    const net = fakes({ 'cal.example.com/a': { headers, body: FEED } })
    await expect(fetchAndParseICS('https://cal.example.com/a', net)).rejects.toThrow('too_large')
  })

  it('an answer that is not a calendar is an error, not an empty calendar', async () => {
    const net = fakes({
      'cal.example.com/page': { headers: { 'content-type': 'text/html' }, body: '<html>Sign in</html>' },
      'cal.example.com/empty': { body: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' },
    })
    await expect(fetchAndParseICS('https://cal.example.com/page', net)).rejects.toThrow('not a calendar')
    expect(await fetchAndParseICS('https://cal.example.com/empty', net)).toEqual([])
  })
})
