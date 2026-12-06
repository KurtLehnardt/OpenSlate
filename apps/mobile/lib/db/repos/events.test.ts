import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const { runMigrations } = await import('../migrations')
const { openNodeDriver } = await import('../testing/node-driver')
const { subscribe } = await import('../bus')
const { createEventsRepo } = await import('./events')

let db: ReturnType<typeof openNodeDriver>
let events: ReturnType<typeof createEventsRepo>

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  await db.run("INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'America/New_York')")
  await db.run("INSERT INTO members (id, household_id, name, color) VALUES ('m1', 'h1', 'Ada', '#ff0000')")
  events = createEventsRepo(db)
})
afterEach(() => db.close())

const base = { household_id: 'h1', title: 'Event' }

describe('events repo CRUD', () => {
  it('creates with a generated id and decodes booleans and exdates', async () => {
    const e = await events.create({ ...base, start_time: '2026-01-01T09:00:00', all_day: true })
    expect(e.id).toMatch(/.+/)
    expect(e.all_day).toBe(true)
    expect(e.exdates).toEqual([])
    expect(await events.get(e.id)).toEqual(e)
  })

  it('rejects non wall-clock times before touching SQL, naming the field', async () => {
    await expect(events.create({ ...base, start_time: '2026-01-01T09:00:00.000Z' })).rejects.toThrow(/start_time/)
    await expect(
      events.create({ ...base, start_time: '2026-01-01T09:00:00', end_time: '2026-01-01T10:00:00Z' })
    ).rejects.toThrow(/end_time/)
    await expect(
      events.create({ ...base, start_time: '2026-01-01T09:00:00', exdates: ['2026-01-02'] })
    ).rejects.toThrow(/exdates\[0\]/)
    expect(await events.list('h1')).toEqual([])
  })

  it('updates a patch, returns null for an unknown id, removes', async () => {
    const e = await events.create({ ...base, start_time: '2026-01-01T09:00:00', location: 'Park' })
    const u = await events.update(e.id, { title: 'Renamed', location: null })
    expect(u).toMatchObject({ title: 'Renamed', location: null, start_time: '2026-01-01T09:00:00' })
    expect(await events.update('nope', { title: 'x' })).toBeNull()
    expect(await events.remove(e.id)).toBe(true)
    expect(await events.remove(e.id)).toBe(false)
  })

  it('emits events after a write', async () => {
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    await events.create({ ...base, start_time: '2026-01-01T09:00:00' })
    await new Promise((r) => setTimeout(r, 0))
    off()
    expect(seen).toContain('events')
  })
})

describe('events.listRange', () => {
  it('joins the member, or null when there is none', async () => {
    await events.create({ ...base, id: 'a', start_time: '2026-01-05T09:00:00', member_id: 'm1' })
    await events.create({ ...base, id: 'b', start_time: '2026-01-05T10:00:00' })
    const rows = await events.listRange('h1', '2026-01-05T00:00:00', '2026-01-06T00:00:00')
    expect(rows.map((r) => [r.id, r.member])).toEqual([
      ['a', { id: 'm1', name: 'Ada', color: '#ff0000' }],
      ['b', null],
    ])
  })

  it('keeps a soft-deleted member joined', async () => {
    await db.run("UPDATE members SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE id = 'm1'")
    await events.create({ ...base, id: 'a', start_time: '2026-01-05T09:00:00', member_id: 'm1' })
    const [row] = await events.listRange('h1', '2026-01-05T00:00:00', '2026-01-06T00:00:00')
    expect(row.member?.name).toBe('Ada')
  })

  it('filters [start, end): includes start, excludes end, includes events running into the range', async () => {
    await events.create({ ...base, id: 'at-start', start_time: '2026-01-10T00:00:00' })
    await events.create({ ...base, id: 'at-end', start_time: '2026-01-11T00:00:00' })
    await events.create({ ...base, id: 'before', start_time: '2026-01-09T08:00:00', end_time: '2026-01-09T09:00:00' })
    await events.create({ ...base, id: 'ends-at-start', start_time: '2026-01-09T23:00:00', end_time: '2026-01-10T00:00:00' })
    await events.create({ ...base, id: 'overnight', start_time: '2026-01-09T22:00:00', end_time: '2026-01-10T02:00:00' })
    const rows = await events.listRange('h1', '2026-01-10T00:00:00', '2026-01-11T00:00:00')
    expect(rows.map((r) => r.id)).toEqual(['overnight', 'at-start'])
  })

  it('returns masters that started earlier with all their overrides, and only this household', async () => {
    await events.create({ ...base, id: 'm', start_time: '2025-01-01T09:00:00', recurrence_rule: 'RRULE:FREQ=DAILY' })
    await events.create({
      ...base,
      id: 'o',
      start_time: '2025-02-01T12:00:00',
      recurrence_parent_id: 'm',
      original_start: '2025-02-01T09:00:00',
    })
    await events.create({ ...base, id: 'future', start_time: '2027-01-01T09:00:00', recurrence_rule: 'RRULE:FREQ=DAILY' })
    const rows = await events.listRange('h1', '2026-01-01T00:00:00', '2026-02-01T00:00:00')
    expect(rows.map((r) => r.id).sort()).toEqual(['m', 'o'])
    expect(await events.listRange('other-household', '2026-01-01T00:00:00', '2026-02-01T00:00:00')).toEqual([])
  })

  it('validates the bounds', async () => {
    await expect(events.listRange('h1', '2026-01-01', '2026-02-01T00:00:00')).rejects.toThrow(/start/)
  })
})

describe('series helpers', () => {
  beforeEach(async () => {
    await events.create({ ...base, id: 'm', start_time: '2026-01-01T09:00:00', recurrence_rule: 'RRULE:FREQ=DAILY' })
    await events.create({ ...base, id: 'o2', start_time: '2026-01-02T11:00:00', recurrence_parent_id: 'm', original_start: '2026-01-02T09:00:00' })
    await events.create({ ...base, id: 'o5', start_time: '2026-01-05T11:00:00', recurrence_parent_id: 'm', original_start: '2026-01-05T09:00:00' })
  })

  it('addExdate appends sorted without duplicates and deletes that occurrence override', async () => {
    await events.addExdate('m', '2026-01-03T09:00:00')
    await events.addExdate('m', '2026-01-02T09:00:00')
    const m = await events.addExdate('m', '2026-01-03T09:00:00')
    expect(m?.exdates).toEqual(['2026-01-02T09:00:00', '2026-01-03T09:00:00'])
    expect(await events.get('o2')).toBeNull()
    expect(await events.get('o5')).not.toBeNull()
  })

  it('addExdate resolves null for an unknown id or a non-recurring event', async () => {
    expect(await events.addExdate('nope', '2026-01-03T09:00:00')).toBeNull()
    expect(await events.addExdate('o2', '2026-01-03T09:00:00')).toBeNull()
    await expect(events.addExdate('m', '2026-01-03')).rejects.toThrow(/occurrenceStart/)
  })

  it('lists overrides by original_start and removes those from a point on', async () => {
    expect((await events.listSeriesOverrides('m')).map((o) => o.id)).toEqual(['o2', 'o5'])
    expect(await events.listSeriesOverrides('nope')).toEqual([])
    expect(await events.removeSeriesOverridesFrom('m', '2026-01-04T00:00:00')).toBe(1)
    expect((await events.listSeriesOverrides('m')).map((o) => o.id)).toEqual(['o2'])
  })

  it('deleting the master cascades to its overrides', async () => {
    expect(await events.remove('m')).toBe(true)
    expect(await events.listSeriesOverrides('m')).toEqual([])
  })
})
