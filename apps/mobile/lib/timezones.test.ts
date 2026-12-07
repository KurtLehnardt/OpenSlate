import { describe, expect, it } from 'vitest'
import {
  COMMON_ZONES,
  canonicalTimeZone,
  COMMON_ZONE_LIMIT,
  SEARCH_RESULT_LIMIT,
  commonZones,
  pickerMaxHeight,
  searchZones,
  zoneLabel,
} from './timezones'

const ZONES = [
  'America/Denver',
  'America/New_York',
  'America/Indiana/Indianapolis',
  'America/Sao_Paulo',
  'Europe/London',
  'Europe/Paris',
  'Asia/Kolkata',
  'Asia/Ho_Chi_Minh',
  'Africa/Abidjan',
  'UTC',
]

describe('commonZones', () => {
  it('puts the device zone first', () => {
    expect(commonZones('America/Denver')[0]).toBe('America/Denver')
    expect(commonZones('Asia/Kolkata')[0]).toBe('Asia/Kolkata')
  })

  it('canonicalises the device zone and does not list it twice', () => {
    const list = commonZones('america/new_york')
    expect(list[0]).toBe('America/New_York')
    expect(list.filter((z) => z === 'America/New_York')).toHaveLength(1)
  })

  it('lists same-region common zones before the rest', () => {
    const list = commonZones('America/Denver')
    expect(list.slice(0, 6)).toEqual([
      'America/Denver',
      'America/New_York',
      'America/Chicago',
      'America/Phoenix',
      'America/Los_Angeles',
      'America/Anchorage',
    ])
  })

  it('stays short and has no duplicates', () => {
    for (const zone of ['America/Denver', 'Europe/Berlin', 'Pacific/Auckland', 'UTC']) {
      const list = commonZones(zone)
      expect(list.length).toBeLessThanOrEqual(COMMON_ZONE_LIMIT)
      expect(new Set(list).size).toBe(list.length)
    }
    expect(commonZones('Europe/Berlin', 3)).toHaveLength(3)
  })

  it('drops an invalid device zone and falls back to the fixed list', () => {
    const list = commonZones('Mars/Olympus_Mons')
    expect(list).toEqual(COMMON_ZONES.slice(0, COMMON_ZONE_LIMIT))
    expect(commonZones('')[0]).toBe(COMMON_ZONES[0])
  })

  it('only lists zones Intl accepts', () => {
    for (const z of commonZones('Europe/Paris')) expect(canonicalTimeZone(z)).not.toBeNull()
  })
})

describe('searchZones', () => {
  it('ranks prefix matches before substring matches', () => {
    const zones = ['Europe/Madrid', 'Asia/Aden', 'Africa/Addis_Ababa', 'America/Denver']
    expect(searchZones('ad', 8, zones)).toEqual(['Africa/Addis_Ababa', 'Asia/Aden', 'Europe/Madrid'])
  })

  it('ranks a city prefix above a region prefix, even when alphabetically later', () => {
    expect(searchZones('am', 8, ['America/Denver', 'Europe/Amsterdam', 'Asia/Dhaka'])).toEqual([
      'Europe/Amsterdam',
      'America/Denver',
    ])
  })

  it('ignores case, diacritics and underscores versus spaces', () => {
    expect(searchZones('NEW york', 8, ZONES)[0]).toBe('America/New_York')
    expect(searchZones('new_york', 8, ZONES)[0]).toBe('America/New_York')
    expect(searchZones('São paulo', 8, ZONES)).toEqual(['America/Sao_Paulo'])
    expect(searchZones('sao', 8, ZONES)).toEqual(['America/Sao_Paulo'])
  })

  it('matches a region name', () => {
    expect(searchZones('europe', 8, ZONES)).toEqual(['Europe/London', 'Europe/Paris'])
  })

  it('limits results (default 8)', () => {
    expect(searchZones('a', 3)).toHaveLength(3)
    expect(searchZones('a')).toHaveLength(SEARCH_RESULT_LIMIT)
    expect(searchZones('a', 0)).toEqual([])
  })

  it('returns nothing for a blank query or no match', () => {
    expect(searchZones('', 8, ZONES)).toEqual([])
    expect(searchZones('   ', 8, ZONES)).toEqual([])
    expect(searchZones('zzzz-no-match', 8, ZONES)).toEqual([])
  })

  it('skips zones Intl rejects', () => {
    expect(searchZones('mars', 8, ['Mars/Olympus_Mons', 'Mars/Phobos'])).toEqual([])
    expect(searchZones('lon', 8, ['Europe/Nowhere_Lon', 'Europe/London'])).toEqual(['Europe/London'])
  })

  it('offers a valid zone typed in full that the list lacks', () => {
    expect(searchZones('Europe/Paris', 8, ['UTC'])[0]).toBe('Europe/Paris')
  })
})

describe('zoneLabel', () => {
  const winter = new Date('2026-01-15T12:00:00Z')
  const summer = new Date('2026-07-15T12:00:00Z')

  it('adds the readable zone name, same in daylight and standard time', () => {
    expect(zoneLabel('America/Denver', winter)).toBe('America/Denver (Mountain Time)')
    expect(zoneLabel('America/Denver', summer)).toBe('America/Denver (Mountain Time)')
  })

  it('shows underscores as spaces', () => {
    expect(zoneLabel('America/New_York', winter)).toBe('America/New York (Eastern Time)')
  })

  it('falls back to the zone name for an invalid zone', () => {
    expect(zoneLabel('Mars/Olympus_Mons', winter)).toBe('Mars/Olympus Mons')
    expect(zoneLabel('', winter)).toBe('')
  })
})

describe('pickerMaxHeight', () => {
  it('is half the window with no keyboard', () => {
    expect(pickerMaxHeight(1000, 0, 44)).toBe(500)
  })

  it('shrinks with the keyboard open and keeps two rows', () => {
    expect(pickerMaxHeight(768, 400, 44)).toBe(166)
    expect(pickerMaxHeight(300, 280, 44)).toBe(88)
  })

  it('never exceeds the visible area when it has room for two rows', () => {
    for (const [h, k] of [[1024, 0], [768, 350], [834, 0], [667, 300]] as const) {
      expect(pickerMaxHeight(h, k, 44)).toBeLessThanOrEqual(h - k)
    }
  })
})
