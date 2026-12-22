import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('expo-calendar', () => ({}))
vi.mock('../../db/client', () => ({ getDb: async () => ({}) }))
vi.mock('../../db/kv', () => ({ KV_KEYS: {}, kvGet: async () => null, kvSet: async () => {} }))
const { createDeviceProvider } = await import('./provider')
const { calendarTraceLines, resetCalendarTraceForTests } = await import('../../calendar-trace')

const cal = (id: string, mod = true) => ({
  id,
  title: `Cal ${id}`,
  color: '#112233',
  sourceId: 's',
  sourceName: 'iCloud',
  sourceType: 'caldav',
  allowsModifications: mod,
})
const rawEv = (id: string, calendarId: string, start: string, over: Record<string, unknown> = {}) => ({
  id,
  calendarId,
  title: `Event ${id}`,
  startDate: start,
  endDate: new Date(Date.parse(start) + 3600_000).toISOString(),
  allDay: false,
  status: 'confirmed',
  ...over,
})
const range = { start: new Date('2026-12-01T00:00:00Z'), end: new Date('2026-12-31T00:00:00Z') }

function deps(over: Record<string, unknown> = {}) {
  return {
    access: vi.fn(async () => 'granted' as const),
    calendars: vi.fn(async () => [cal('a'), cal('b')]),
    settings: vi.fn(async () => ({ selected: ['a'], members: { a: ['m1'] }, target: 'local' })),
    events: vi.fn(async () => [] as never[]),
    ...over,
  }
}

beforeEach(() => vi.clearAllMocks())

describe('device provider (R1.5, R2.2, R4)', () => {
  it('is the device kind', () => {
    expect(createDeviceProvider(deps() as never).kind).toBe('device')
  })

  it('is active only with calendar access, so the hook polls only then', async () => {
    const p = (a: string) => createDeviceProvider(deps({ access: vi.fn(async () => a) }) as never)
    expect(await p('granted').isActive!()).toBe(true)
    expect(await p('denied').isActive!()).toBe(false)
    expect(await p('undetermined').isActive!()).toBe(false)
  })

  it('makes no EventKit read when access was not granted (R1.5)', async () => {
    const d = deps({ access: vi.fn(async () => 'denied') })
    expect(await createDeviceProvider(d as never).list(range)).toEqual([])
    expect(d.calendars).not.toHaveBeenCalled()
    expect(d.events).not.toHaveBeenCalled()
  })

  it('shows nothing until a calendar is selected (R2.2)', async () => {
    const d = deps({ settings: vi.fn(async () => ({ selected: [], members: {}, target: 'local' })) })
    expect(await createDeviceProvider(d as never).list(range)).toEqual([])
    expect(d.events).not.toHaveBeenCalled()
  })

  it('reads only the selected calendars that exist, for the asked range (R4.2, R2.5)', async () => {
    const d = deps({ settings: vi.fn(async () => ({ selected: ['a', 'gone'], members: {}, target: 'local' })) })
    await createDeviceProvider(d as never).list(range)
    expect(d.events).toHaveBeenCalledWith(['a'], range.start, range.end)
  })

  it('does not read at all when every selected calendar is gone', async () => {
    const d = deps({ settings: vi.fn(async () => ({ selected: ['gone'], members: {}, target: 'local' })) })
    expect(await createDeviceProvider(d as never).list(range)).toEqual([])
    expect(d.events).not.toHaveBeenCalled()
  })

  it('maps events with the members of their calendar (R3.2)', async () => {
    const d = deps({ events: vi.fn(async () => [rawEv('e1', 'a', '2026-12-10T17:00:00.000Z')]) })
    const [e] = await createDeviceProvider(d as never).list(range)
    expect(e.memberIds).toEqual(['m1'])
    expect(e.sourceName).toBe('Cal a')
  })

  it('returns each occurrence of a repeating event with its own key (R4.3)', async () => {
    const d = deps({
      events: vi.fn(async () => [
        rawEv('r', 'a', '2026-12-07T17:00:00.000Z'),
        rawEv('r', 'a', '2026-12-14T17:00:00.000Z'),
        rawEv('r', 'a', '2026-12-21T17:00:00.000Z'),
      ]),
    })
    const out = await createDeviceProvider(d as never).list(range)
    expect(new Set(out.map((e) => e.key)).size).toBe(3)
  })

  it('leaves out cancelled events and events from a calendar that is not selected (R4.7)', async () => {
    const d = deps({
      events: vi.fn(async () => [
        rawEv('x', 'a', '2026-12-10T17:00:00.000Z', { status: 'canceled' }),
        rawEv('y', 'b', '2026-12-10T17:00:00.000Z'),
        rawEv('z', 'a', '2026-12-11T17:00:00.000Z'),
      ]),
    })
    expect((await createDeviceProvider(d as never).list(range)).map((e) => e.eventId)).toEqual(['z'])
  })

  it('records one calendar trace line per read, with counts and timings and no titles or calendar names', async () => {
    resetCalendarTraceForTests()
    const d = deps({ events: vi.fn(async () => [rawEv('x', 'a', '2026-12-05T10:00:00Z'), rawEv('y', 'a', '2026-12-06T10:00:00Z', { status: 'cancelled' })]) })
    await createDeviceProvider(d as never).list(range)
    const lines = calendarTraceLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/ device\.list cals=1 days=30 setupMs=\d+ eventsMs=\d+ mapMs=\d+ raw=2 n=1$/)
    expect(lines[0]).not.toMatch(/Event|Cal a|iCloud/)
    resetCalendarTraceForTests()
  })
})
