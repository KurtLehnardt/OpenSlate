import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../bus'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import { createIcsSubscriptionsRepo, MAX_ICS_SUBSCRIPTIONS } from './ics-subscriptions'

vi.mock('react-native-get-random-values', () => ({}))

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.exec(`
    INSERT INTO households (id, name) VALUES ('h1', 'Home');
    INSERT INTO members (id, household_id, name, role, color) VALUES
      ('m1', 'h1', 'Ann', 'admin', '#f00'), ('m2', 'h1', 'Bo', 'child', '#0f0');
    UPDATE members SET deleted_at = '2026-11-01T00:00:00.000Z' WHERE id = 'm2';
  `)
})
afterEach(() => db.close())

const repo = () => createIcsSubscriptionsRepo(db)
const input = (over: Record<string, unknown> = {}) => ({
  household_id: 'h1',
  url: 'https://example.com/private/SECRETTOKEN/basic.ics',
  name: 'Team',
  color: '#4F46E5',
  memberIds: [] as string[],
  ...over,
})
const feed = { body: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n', etag: '"e1"', lastModified: 'Wed, 02 Dec 2026 10:00:00 GMT', at: '2026-12-10T12:00:00.000Z' }

describe('R4 / R1 creating', () => {
  it('stores the subscription and its first copy together', async () => {
    const sub = await repo().create(input({ memberIds: ['m1'] }), feed)
    expect(sub).toMatchObject({
      household_id: 'h1',
      name: 'Team',
      color: '#4F46E5',
      memberIds: ['m1'],
      enabled: true,
      etag: '"e1"',
      last_modified: 'Wed, 02 Dec 2026 10:00:00 GMT',
      last_success_at: feed.at,
      last_error: null,
    })
    expect(await repo().loadCache(sub.id)).toEqual({ body: feed.body, fetched_at: feed.at })
  })

  it('can create without a copy (no success time yet)', async () => {
    const sub = await repo().create(input())
    expect(sub).toMatchObject({ last_success_at: null, etag: null })
    expect(await repo().loadCache(sub.id)).toBeNull()
  })

  it('with no members it is a Family subscription', async () => {
    expect((await repo().create(input())).memberIds).toEqual([])
  })

  it.each([
    ['an http address', { url: 'http://example.com/c.ics' }],
    ['a name that is empty after trimming', { name: '   ' }],
    ['a name over 100 characters', { name: 'n'.repeat(101) }],
    ['a colour that is not hex', { color: 'blue' }],
    ['a removed member', { memberIds: ['m2'] }],
    ['an unknown member', { memberIds: ['nope'] }],
    ['an unknown household', { household_id: 'nope' }],
  ])('R7.3 refuses %s and writes nothing', async (_l, over) => {
    await expect(repo().create(input(over), feed)).rejects.toThrow()
    expect(await db.get('SELECT count(*) AS n FROM ics_subscriptions')).toEqual({ n: 0 })
    expect(await db.get('SELECT count(*) AS n FROM ics_feed_cache')).toEqual({ n: 0 })
  })

  it('trims the name and drops duplicate member ids', async () => {
    const sub = await repo().create(input({ name: '  Team  ', memberIds: ['m1', 'm1'] }))
    expect(sub).toMatchObject({ name: 'Team', memberIds: ['m1'] })
  })

  it('R1.7 refuses the 21st subscription in a household', async () => {
    expect(MAX_ICS_SUBSCRIPTIONS).toBe(20)
    for (let i = 0; i < 20; i++) await repo().create(input({ url: `https://example.com/${i}.ics` }))
    await expect(repo().create(input({ url: 'https://example.com/21.ics' }))).rejects.toThrow(/20/)
  })

  it('R1.8 refuses the same address twice (compared case-insensitively on scheme and host)', async () => {
    await repo().create(input({ url: 'https://example.com/c.ics' }))
    await expect(repo().create(input({ url: 'https://EXAMPLE.com/c.ics' }))).rejects.toThrow(/already/)
  })
})

describe('reading', () => {
  it('lists a household oldest first, with decoded members and booleans', async () => {
    const a = await repo().create(input({ url: 'https://example.com/a.ics', name: 'A', memberIds: ['m1'] }))
    await new Promise((r) => setTimeout(r, 3))
    const b = await repo().create(input({ url: 'https://example.com/b.ics', name: 'B' }))
    const list = await repo().list('h1')
    expect(list.map((s) => s.id)).toEqual([a.id, b.id])
    expect(list[0]).toMatchObject({ memberIds: ['m1'], enabled: true })
    expect(await repo().get(b.id)).toMatchObject({ name: 'B' })
    expect(await repo().get('nope')).toBeNull()
  })

  it('F6 list carries when each copy was fetched but never the feed text', async () => {
    const a = await repo().create(input({ url: 'https://example.com/a.ics' }), feed)
    const b = await repo().create(input({ url: 'https://example.com/b.ics' }))
    const list = await repo().list('h1')
    expect(list.find((s) => s.id === a.id)!.fetched_at).toBe(feed.at)
    expect(list.find((s) => s.id === b.id)!.fetched_at).toBeNull()
    for (const s of list) expect(JSON.stringify(s)).not.toContain('BEGIN:VCALENDAR')
  })
})

describe('R7.1 updating', () => {
  it('changes name, colour, members and enabled', async () => {
    const sub = await repo().create(input())
    const next = await repo().update(sub.id, { name: ' Renamed ', color: '#10B981', memberIds: ['m1'], enabled: false })
    expect(next).toMatchObject({ name: 'Renamed', color: '#10B981', memberIds: ['m1'], enabled: false, url: sub.url })
  })

  it('never changes the address or any fetch bookkeeping', async () => {
    const sub = await repo().create(input(), feed)
    for (const patch of [{ url: 'https://evil.example/x.ics' }, { etag: 'x' }, { last_success_at: null }, { household_id: 'h9' }]) {
      await expect(repo().update(sub.id, patch as never)).rejects.toThrow(/cannot be changed/i)
    }
    expect(await repo().get(sub.id)).toMatchObject({ url: sub.url, etag: '"e1"', last_success_at: feed.at })
  })

  it('validates what it changes', async () => {
    const sub = await repo().create(input())
    await expect(repo().update(sub.id, { name: '' })).rejects.toThrow()
    await expect(repo().update(sub.id, { color: 'x' })).rejects.toThrow()
  })

  it('F7 drops members who are no longer active instead of refusing the update, so the subscription stays editable', async () => {
    const sub = await repo().create(input({ memberIds: ['m1'] }))
    // m2 was removed (see beforeEach); 'nope' was never a member (a restored backup can name either).
    await db.run(`UPDATE ics_subscriptions SET member_ids = '["m1","m2","nope"]' WHERE id = ?`, [sub.id])
    const next = await repo().update(sub.id, { name: 'Renamed', memberIds: ['m1', 'm2', 'nope'] })
    expect(next).toMatchObject({ name: 'Renamed', memberIds: ['m1'] })
    expect((await repo().update(sub.id, { memberIds: ['m2'] }))!.memberIds).toEqual([])
  })

  it('still refuses an inactive member when creating', async () => {
    await expect(repo().create(input({ memberIds: ['m2'] }))).rejects.toThrow(/member/)
  })

  it('resolves null for an unknown id', async () => {
    expect(await repo().update('nope', { name: 'x' })).toBeNull()
  })
})

describe('R6.4 recording a fetch', () => {
  it('a success with a copy replaces the copy and validators, sets the time, and clears the error', async () => {
    const sub = await repo().create(input(), feed)
    await repo().saveError(sub.id, 'not found')
    await repo().saveSuccess(sub.id, { feed: { body: 'NEW', etag: '"e2"', lastModified: null }, at: '2026-12-11T00:00:00.000Z' })
    expect(await repo().get(sub.id)).toMatchObject({ etag: '"e2"', last_modified: null, last_success_at: '2026-12-11T00:00:00.000Z', last_error: null })
    expect(await repo().loadCache(sub.id)).toEqual({ body: 'NEW', fetched_at: '2026-12-11T00:00:00.000Z' })
  })

  it('a 304 (no copy) keeps the copy and validators and moves the time', async () => {
    const sub = await repo().create(input(), feed)
    await repo().saveSuccess(sub.id, { feed: null, at: '2026-12-11T00:00:00.000Z' })
    expect(await repo().get(sub.id)).toMatchObject({ etag: '"e1"', last_success_at: '2026-12-11T00:00:00.000Z' })
    expect((await repo().loadCache(sub.id))!.body).toBe(feed.body)
  })

  it('an error keeps the copy and the success time', async () => {
    const sub = await repo().create(input(), feed)
    await repo().saveError(sub.id, 'you appear to be offline')
    expect(await repo().get(sub.id)).toMatchObject({ last_error: 'you appear to be offline', last_success_at: feed.at })
    expect((await repo().loadCache(sub.id))!.body).toBe(feed.body)
  })

  it('writes for a subscription that was deleted meanwhile do nothing and do not throw', async () => {
    await expect(repo().saveSuccess('gone', { feed: { body: 'x', etag: null, lastModified: null }, at: feed.at })).resolves.toBeUndefined()
    await expect(repo().saveError('gone', 'x')).resolves.toBeUndefined()
    expect(await db.get('SELECT count(*) AS n FROM ics_feed_cache')).toEqual({ n: 0 })
  })

  it('a long error is cut to a sensible length', async () => {
    const sub = await repo().create(input())
    await repo().saveError(sub.id, 'e'.repeat(1000))
    expect((await repo().get(sub.id))!.last_error!.length).toBeLessThanOrEqual(300)
  })
})

describe('F4 fetch state is device-only', () => {
  const changeLogRows = async () => (await db.get<{ n: number }>(`SELECT count(*) AS n FROM change_log WHERE table_name = 'ics_subscriptions'`))!.n

  it('ten refreshes (a download, 304s and failures) add no change_log row and do not touch updated_at', async () => {
    const sub = await repo().create(input(), feed)
    const before = (await db.get<{ updated_at: string }>('SELECT updated_at FROM ics_subscriptions WHERE id = ?', [sub.id]))!.updated_at
    const logged = await changeLogRows()
    await repo().saveSuccess(sub.id, { feed: { body: 'NEW', etag: '"e2"', lastModified: null }, at: '2026-12-11T00:00:00.000Z' })
    for (let i = 1; i <= 5; i++) await repo().saveSuccess(sub.id, { feed: null, at: `2026-12-11T00:0${i}:00.000Z` })
    for (let i = 1; i <= 4; i++) await repo().saveError(sub.id, `down ${i}`)
    expect(await changeLogRows()).toBe(logged)
    expect((await db.get<{ updated_at: string }>('SELECT updated_at FROM ics_subscriptions WHERE id = ?', [sub.id]))!.updated_at).toBe(before)
  })

  it('a failure before any download is remembered even though there is no copy', async () => {
    const sub = await repo().create(input())
    await repo().saveError(sub.id, 'not found')
    expect(await repo().get(sub.id)).toMatchObject({ last_error: 'not found', last_success_at: null, fetched_at: null })
    expect(await repo().loadCache(sub.id)).toBeNull()
    await repo().saveSuccess(sub.id, { feed: { body: 'B', etag: null, lastModified: null }, at: feed.at })
    expect(await repo().get(sub.id)).toMatchObject({ last_error: null, last_success_at: feed.at, fetched_at: feed.at })
  })

  it('the subscriptions table has no fetch columns', async () => {
    const cols = (await db.all<{ name: string }>('PRAGMA table_info(ics_subscriptions)')).map((c) => c.name)
    for (const c of ['etag', 'last_modified', 'last_success_at', 'last_error']) expect(cols).not.toContain(c)
  })
})

describe('R7.2 deleting', () => {
  it('removes the row and its copy together', async () => {
    const sub = await repo().create(input(), feed)
    expect(await repo().remove(sub.id)).toBe(true)
    expect(await repo().get(sub.id)).toBeNull()
    expect(await repo().loadCache(sub.id)).toBeNull()
    expect(await repo().remove(sub.id)).toBe(false)
  })
})

describe('the change bus', () => {
  const tick = () => new Promise<void>((r) => setTimeout(r, 0))
  const seenAfter = async (act: () => Promise<unknown>) => {
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    await act()
    await tick()
    off()
    return seen
  }

  it('announces ics_subscriptions after create, update, a new copy and delete', async () => {
    const sub = await seenAfter(() => repo().create(input(), feed))
    expect(sub).toContain('ics_subscriptions')
    const made = (await repo().list('h1'))[0]
    expect(await seenAfter(() => repo().update(made.id, { name: 'x' }))).toContain('ics_subscriptions')
    expect(await seenAfter(() => repo().saveSuccess(made.id, { feed: { body: 'B', etag: null, lastModified: null }, at: feed.at }))).toContain('ics_subscriptions')
    expect(await seenAfter(() => repo().remove(made.id))).toContain('ics_subscriptions')
  })

  it('a 304 and an error announce only the status, so the events are not reloaded', async () => {
    const made = await repo().create(input(), feed)
    await tick()
    for (const act of [() => repo().saveSuccess(made.id, { feed: null, at: feed.at }), () => repo().saveError(made.id, 'this calendar is too complex to show in full')]) {
      const seen = await seenAfter(act)
      expect(seen).toEqual(['ics_status'])
    }
  })

  it('writes for a subscription that is gone announce nothing', async () => {
    expect(await seenAfter(() => repo().saveError('nobody', 'e'))).toEqual([])
    expect(await seenAfter(() => repo().saveSuccess('nobody', { feed: null, at: feed.at }))).toEqual([])
  })
})
