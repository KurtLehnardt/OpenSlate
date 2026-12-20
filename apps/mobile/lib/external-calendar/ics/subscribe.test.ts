import { describe, expect, it } from 'vitest'
import type { FetchFeedResult } from './fetch-feed'
import { subscribeToFeed } from './subscribe'
import { GOOGLE } from './testing/fixtures'
import { makeSub } from './testing/fake-store'

const NOW = new Date('2026-12-10T12:00:00.000Z')

function setup(reply: FetchFeedResult, existing: string[] = []) {
  const fetched: { url: string; cache: unknown }[] = []
  const created: { input: unknown; feed: unknown }[] = []
  const deps = {
    now: () => NOW,
    fetch: async (url: string, opts: { cache: unknown }) => {
      fetched.push({ url, cache: opts.cache })
      return reply
    },
    store: {
      create: async (input: { url: string; name: string; color: string; memberIds: string[] }, feed: unknown) => {
        created.push({ input, feed })
        return makeSub({ ...input, id: 'new' })
      },
    },
  }
  const input = { url: 'webcal://example.com/c.ics', name: '', color: '#4F46E5', memberIds: [] as string[], existingUrls: existing }
  return { deps, input, fetched, created }
}

const ok = (text = GOOGLE()): FetchFeedResult => ({ ok: true, notModified: false, text, etag: '"e1"', lastModified: 'lm' })

describe('R1.4 subscribing fetches and parses first', () => {
  it('saves a feed that downloads and parses, with its copy and validators', async () => {
    const { deps, input, fetched, created } = setup(ok())
    const r = await subscribeToFeed(deps, input)
    expect(r).toMatchObject({ ok: true })
    expect(fetched).toEqual([{ url: 'https://example.com/c.ics', cache: null }])
    expect(created).toHaveLength(1)
    expect(created[0].feed).toEqual({ body: GOOGLE(), etag: '"e1"', lastModified: 'lm', at: NOW.toISOString() })
  })

  it('saves nothing when the download fails, and returns the reason', async () => {
    const { deps, input, created } = setup({ ok: false, code: 'not_found', message: 'that calendar address was not found' })
    expect(await subscribeToFeed(deps, input)).toEqual({ ok: false, field: 'url', message: "Couldn't subscribe: that calendar address was not found" })
    expect(created).toEqual([])
  })

  it('saves nothing when the file is not a calendar', async () => {
    const { deps, input, created } = setup(ok('hello'))
    expect(await subscribeToFeed(deps, input)).toMatchObject({ ok: false, field: 'url' })
    expect(created).toEqual([])
  })

  it('saves nothing when the download is cut off, and tolerates trailing blank space', async () => {
    const cut = setup(ok('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:cut'))
    expect(await subscribeToFeed(cut.deps, cut.input)).toMatchObject({ ok: false, field: 'url', message: expect.stringContaining('cut off') })
    expect(cut.created).toEqual([])
    const padded = setup(ok(GOOGLE() + '\r\n\r\n   \r\n'))
    expect(await subscribeToFeed(padded.deps, padded.input)).toMatchObject({ ok: true })
  })

  it('does not fetch an invalid, plain http or duplicate address', async () => {
    for (const [url, existing] of [['http://example.com/c.ics', []], ['nonsense', []], ['webcal://example.com/c.ics', ['https://example.com/c.ics']]] as const) {
      const { deps, input, fetched } = setup(ok(), [...existing])
      expect(await subscribeToFeed(deps, { ...input, url })).toMatchObject({ ok: false, field: 'url' })
      expect(fetched).toEqual([])
    }
  })

  it('the failure message holds no address', async () => {
    const { deps, input } = setup({ ok: false, code: 'bad_url', message: 'x' })
    const r = await subscribeToFeed(deps, { ...input, url: 'https://example.com/private/SECRETTOKEN/c.ics' })
    expect(JSON.stringify(r)).not.toContain('SECRETTOKEN')
  })
})

describe('R1.5 / R1.6 name and members', () => {
  it('takes X-WR-CALNAME when no name is typed', async () => {
    const { deps, input, created } = setup(ok())
    await subscribeToFeed(deps, input)
    expect(created[0].input).toMatchObject({ name: 'Synthetic Family', memberIds: [], url: 'https://example.com/c.ics' })
  })

  it('a typed name wins; the host is the last resort', async () => {
    const a = setup(ok())
    await subscribeToFeed(a.deps, { ...a.input, name: ' Our team ' })
    expect(a.created[0].input).toMatchObject({ name: 'Our team' })
    const b = setup(ok('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'))
    await subscribeToFeed(b.deps, b.input)
    expect(b.created[0].input).toMatchObject({ name: 'example.com' })
  })

  it('keeps the chosen colour and members', async () => {
    const { deps, input, created } = setup(ok())
    await subscribeToFeed(deps, { ...input, color: '#10B981', memberIds: ['m1', 'm2'] })
    expect(created[0].input).toMatchObject({ color: '#10B981', memberIds: ['m1', 'm2'] })
  })
})
