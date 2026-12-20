import { beforeEach, describe, expect, it, vi } from 'vitest'

const cal = vi.hoisted(() => ({ getCalendarsAsync: vi.fn() }))
vi.mock('expo-calendar', () => cal)

const { groupBySource, loadDeviceCalendars, normalizeCalendars, normalizeColor } = await import('./calendars')

const raw = (over: Record<string, unknown>) => ({
  id: 'c1',
  title: 'Home',
  color: '#FF2D55',
  source: { id: 's1', name: 'iCloud', type: 'caldav' },
  allowsModifications: true,
  entityType: 'event',
  ...over,
})

beforeEach(() => {
  cal.getCalendarsAsync.mockReset()
})

describe('normalizeCalendars (R2.1)', () => {
  it('keeps the name, colour, source and whether it can be changed', () => {
    const [c] = normalizeCalendars([raw({}) as never])
    expect(c).toEqual({
      id: 'c1',
      title: 'Home',
      color: '#FF2D55',
      sourceId: 's1',
      sourceName: 'iCloud',
      sourceType: 'caldav',
      allowsModifications: true,
    })
  })

  it('drops malformed entries and reminder lists', () => {
    const out = normalizeCalendars([
      raw({ id: '' }) as never,
      raw({ id: 'r', entityType: 'reminder' }) as never,
      null as never,
      raw({ id: 'ok' }) as never,
    ])
    expect(out.map((c) => c.id)).toEqual(['ok'])
  })

  it('falls back to the source name as the group id and to a safe colour', () => {
    const [c] = normalizeCalendars([raw({ source: { name: 'Gmail', type: 'caldav' }, color: 'banana' }) as never])
    expect(c.sourceId).toBe('caldav:Gmail')
    expect(c.color).toBeNull()
  })
})

describe('normalizeColor', () => {
  it('accepts six digit hex and nothing else', () => {
    expect(normalizeColor('#aabbcc')).toBe('#aabbcc')
    expect(normalizeColor(' #AABBCC ')).toBe('#AABBCC')
    expect(normalizeColor('red')).toBeNull()
    expect(normalizeColor(undefined)).toBeNull()
  })
})

describe('groupBySource (R2.1, R2.3, R2.4)', () => {
  const mk = (id: string, title: string, sourceName: string, mod = true) => ({
    id,
    title,
    color: null,
    sourceId: `src-${sourceName}`,
    sourceName,
    sourceType: 'caldav',
    allowsModifications: mod,
  })

  it('groups by account, iCloud first, then alphabetically', () => {
    const groups = groupBySource([mk('1', 'Work', 'Gmail'), mk('2', 'Home', 'iCloud'), mk('3', 'Tasks', 'Exchange')])
    expect(groups.map((g) => g.name)).toEqual(['iCloud', 'Exchange', 'Gmail'])
  })

  it('sorts calendars inside an account by name, ignoring case', () => {
    const [g] = groupBySource([mk('1', 'work', 'iCloud'), mk('2', 'Birthdays', 'iCloud'), mk('3', 'Home', 'iCloud')])
    expect(g.calendars.map((c) => c.title)).toEqual(['Birthdays', 'Home', 'work'])
  })

  it('keeps read only calendars in the list', () => {
    const [g] = groupBySource([mk('1', 'Holidays', 'Subscribed', false)])
    expect(g.calendars[0].allowsModifications).toBe(false)
  })
})

describe('loadDeviceCalendars', () => {
  it('asks for event calendars only', async () => {
    cal.getCalendarsAsync.mockResolvedValue([raw({})])
    expect((await loadDeviceCalendars()).map((c) => c.id)).toEqual(['c1'])
    expect(cal.getCalendarsAsync).toHaveBeenCalledWith('event')
  })

  it('returns an empty list when the system call fails (no access)', async () => {
    cal.getCalendarsAsync.mockRejectedValue(new Error('denied'))
    expect(await loadDeviceCalendars()).toEqual([])
  })
})
