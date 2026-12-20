import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../../db/migrations'
import { openNodeDriver } from '../../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => {}, getItemAsync: async () => null }))

const { KV_KEYS, kvGet, kvSet } = await import('../../db/kv')
const { BACKUP_KV_KEYS } = await import('../../db/backup')
const {
  DEFAULT_DEVICE_SETTINGS,
  loadDeviceSettings,
  parseDeviceSettings,
  patchDeviceSettings,
  resolveDeviceSettings,
  setCalendarMembers,
  toggleCalendar,
} = await import('./settings')

const cal = (id: string, mod = true) => ({
  id,
  title: id,
  color: null,
  sourceId: 's',
  sourceName: 'iCloud',
  sourceType: 'caldav',
  allowsModifications: mod,
})

describe('storage keys (R8)', () => {
  it('uses the three documented kv keys and carries all of them in backups', () => {
    expect(KV_KEYS.deviceCalendarSelected).toBe('calendar.device.selected')
    expect(KV_KEYS.deviceCalendarMembers).toBe('calendar.device.members')
    expect(KV_KEYS.deviceCalendarTarget).toBe('calendar.device.target')
    for (const k of [KV_KEYS.deviceCalendarSelected, KV_KEYS.deviceCalendarMembers, KV_KEYS.deviceCalendarTarget]) {
      expect([...BACKUP_KV_KEYS]).toContain(k)
    }
  })
})

describe('parseDeviceSettings (R8.4)', () => {
  it('reads nothing as the defaults: no calendar shown (R2.2)', () => {
    expect(parseDeviceSettings({ selected: null, members: null, target: null })).toEqual(DEFAULT_DEVICE_SETTINGS)
    expect(DEFAULT_DEVICE_SETTINGS).toEqual({ selected: [], members: {}, target: 'local' })
  })

  it('reads good values', () => {
    expect(
      parseDeviceSettings({ selected: '["a","b"]', members: '{"a":["m1","m2"]}', target: 'b' })
    ).toEqual({ selected: ['a', 'b'], members: { a: ['m1', 'm2'] }, target: 'b' })
  })

  it('never throws on junk and falls back per field', () => {
    expect(parseDeviceSettings({ selected: '{oops', members: '[1,2]', target: '' })).toEqual(DEFAULT_DEVICE_SETTINGS)
    expect(parseDeviceSettings({ selected: '[1,"a",null,"a"]', members: '{"a":"m","b":["x",3]}', target: '  ' })).toEqual({
      selected: ['a'],
      members: { b: ['x'] },
      target: 'local',
    })
  })
})

describe('edits', () => {
  it('toggles a calendar on and off without mutating', () => {
    const a: string[] = ['x']
    expect(toggleCalendar(a, 'y')).toEqual(['x', 'y'])
    expect(toggleCalendar(['x', 'y'], 'x')).toEqual(['y'])
    expect(a).toEqual(['x'])
  })

  it('sets and clears the members of a calendar (R3.1)', () => {
    expect(setCalendarMembers({}, 'a', ['m1'])).toEqual({ a: ['m1'] })
    expect(setCalendarMembers({ a: ['m1'], b: ['m2'] }, 'a', [])).toEqual({ b: ['m2'] })
  })
})

describe('resolveDeviceSettings (R2.5, R3.5, R8.5)', () => {
  const stored = { selected: ['a', 'gone', 'ro'], members: { a: ['m1', 'removed'], gone: ['m1'] }, target: 'gone' }

  it('ignores calendars and members that do not exist here', () => {
    const r = resolveDeviceSettings(stored, [cal('a'), cal('ro', false)], ['m1', 'm2'])
    expect(r.selected).toEqual(['a', 'ro'])
    expect(r.members).toEqual({ a: ['m1'] })
  })

  it('falls back to OpenSlate when the default calendar is gone, unselected or read only', () => {
    expect(resolveDeviceSettings(stored, [cal('a')], []).target).toBe('local')
    expect(resolveDeviceSettings({ ...stored, target: 'ro' }, [cal('a'), cal('ro', false)], []).target).toBe('local')
    expect(resolveDeviceSettings({ ...stored, target: 'x' }, [cal('a'), cal('x')], []).target).toBe('local')
    expect(resolveDeviceSettings({ ...stored, target: 'a' }, [cal('a')], []).target).toBe('a')
  })
})

describe('persistence (R8.6)', () => {
  let db: ReturnType<typeof openNodeDriver>
  beforeEach(async () => {
    db = openNodeDriver()
    await runMigrations(db)
  })
  afterEach(() => db.close())

  it('is the defaults on a fresh database', async () => {
    expect(await loadDeviceSettings(db)).toEqual(DEFAULT_DEVICE_SETTINGS)
  })

  it('saves a patch and loads it back', async () => {
    const saved = await patchDeviceSettings(db, { selected: ['a'], target: 'a' })
    expect(saved).toEqual({ selected: ['a'], members: {}, target: 'a' })
    expect(await loadDeviceSettings(db)).toEqual(saved)
    expect(await kvGet(db, KV_KEYS.deviceCalendarSelected)).toBe('["a"]')
  })

  it('applies two quick function patches in order without losing either', async () => {
    await Promise.all([
      patchDeviceSettings(db, (cur) => ({ selected: toggleCalendar(cur.selected, 'a') })),
      patchDeviceSettings(db, (cur) => ({ selected: toggleCalendar(cur.selected, 'b') })),
    ])
    expect((await loadDeviceSettings(db)).selected.sort()).toEqual(['a', 'b'])
  })

  it('writes nothing for a patch that changes nothing', async () => {
    await kvSet(db, KV_KEYS.deviceCalendarSelected, '["a"]')
    await patchDeviceSettings(db, { selected: ['a'] })
    expect(await kvGet(db, KV_KEYS.deviceCalendarMembers)).toBeNull()
  })
})
