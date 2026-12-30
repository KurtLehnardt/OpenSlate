import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COMMON_ZONES,
  canonicalTimeZone,
  clearZoneLabelCache,
  COMMON_ZONE_LIMIT,
  SEARCH_RESULT_LIMIT,
  commonZones,
  pickerMaxHeight,
  searchZones,
  spokenZone,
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
    expect(searchZones('utc', 8, ['Europe/Paris'])).toEqual(['UTC'])
  })

  it('does not offer a bare abbreviation as a zone, even when the runtime accepts it', () => {
    const real = Intl.DateTimeFormat
    // Hermes accepts abbreviations like IST; V8 does not.
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (loc?: unknown, opts?: Intl.DateTimeFormatOptions) {
      return new real(loc as string, opts?.timeZone === 'IST' ? { ...opts, timeZone: 'UTC' } : opts)
    } as never)
    expect(searchZones('IST', 8, ['Europe/Paris'])).toEqual([])
    expect(searchZones('EST', 8, [])).toEqual([])
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  clearZoneLabelCache()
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

  it('joins Hermes-style split timeZoneName parts', () => {
    const parts = [
      { type: 'month', value: '1' },
      { type: 'literal', value: '/' },
      { type: 'day', value: '15' },
      { type: 'literal', value: '/' },
      { type: 'year', value: '2026' },
      { type: 'literal', value: ', ' },
      { type: 'timeZoneName', value: 'Mountain' },
      { type: 'literal', value: ' ' },
      { type: 'timeZoneName', value: 'Time' },
    ]
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () {
      return { formatToParts: () => parts }
    } as never)
    expect(zoneLabel('America/Denver', winter)).toBe('America/Denver (Mountain Time)')
    const split = [
      { type: 'timeZoneName', value: 'New' },
      { type: 'literal', value: ' ' },
      { type: 'timeZoneName', value: 'Zealand' },
      { type: 'literal', value: ' ' },
      { type: 'timeZoneName', value: 'Standard' },
      { type: 'literal', value: ' ' },
      { type: 'timeZoneName', value: 'Time' },
    ]
    vi.restoreAllMocks()
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () {
      return { formatToParts: () => split }
    } as never)
    expect(zoneLabel('Pacific/Auckland', winter)).toBe('Pacific/Auckland (New Zealand Time)')
  })

  it('caches by zone and month', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat')
    const first = zoneLabel('Europe/Paris', winter)
    const calls = spy.mock.calls.length
    expect(calls).toBeGreaterThan(0)
    expect(zoneLabel('Europe/Paris', new Date('2026-01-20T00:00:00Z'))).toBe(first)
    expect(spy.mock.calls.length).toBe(calls)
    zoneLabel('Europe/Paris', summer)
    expect(spy.mock.calls.length).toBeGreaterThan(calls)
  })

  it('falls back to the zone name for an invalid zone', () => {
    expect(zoneLabel('Mars/Olympus_Mons', winter)).toBe('Mars/Olympus Mons')
    expect(zoneLabel('', winter)).toBe('')
  })
})

describe('spokenZone', () => {
  const at = new Date('2026-07-15T12:00:00Z')
  it('has the words of the zone, else its city', () => {
    expect(spokenZone('America/Denver', at)).toBe('Mountain Time')
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new RangeError('unsupported')
    })
    expect(spokenZone('America/New_York', at)).toBe('New York time')
    vi.restoreAllMocks()
  })
})

describe('timeZoneOptions without Intl.supportedValuesOf (Hermes)', () => {
  const original = (Intl as unknown as { supportedValuesOf?: unknown }).supportedValuesOf
  afterEach(() => {
    ;(Intl as unknown as { supportedValuesOf?: unknown }).supportedValuesOf = original
    vi.resetModules()
  })

  const loadWithoutSupportedValuesOf = async () => {
    delete (Intl as unknown as { supportedValuesOf?: unknown }).supportedValuesOf
    vi.resetModules()
    return import('./timezones')
  }

  it('lists the bundled zones so search finds common cities', async () => {
    const tz = await loadWithoutSupportedValuesOf()
    const zones = tz.timeZoneOptions()
    expect(zones.length).toBeGreaterThan(350)
    for (const wanted of ['America/Toronto', 'Europe/Zurich', 'Europe/Vienna', 'America/Lima', 'Asia/Kolkata', 'Europe/Kyiv']) {
      expect(zones).toContain(wanted)
    }
    expect(tz.searchZones('toronto')).toEqual(['America/Toronto'])
    expect(tz.searchZones('zurich')).toEqual(['Europe/Zurich'])
    expect(tz.searchZones('vienna', 8, zones)).toEqual(['Europe/Vienna'])
  })

  it('keeps the first spelling the runtime accepts for an alias pair', async () => {
    const tz = await loadWithoutSupportedValuesOf()
    const real = Intl.DateTimeFormat
    // An Apple-like runtime that only knows the legacy spellings.
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (loc?: unknown, opts?: Intl.DateTimeFormatOptions) {
      if (opts?.timeZone === 'Asia/Kolkata' || opts?.timeZone === 'Europe/Kyiv') throw new RangeError('bad zone')
      return new real(loc as string, opts)
    } as never)
    const zones = (await (async () => {
      vi.resetModules()
      return import('./timezones')
    })()).timeZoneOptions()
    expect(zones).toContain('Asia/Calcutta')
    expect(zones).not.toContain('Asia/Kolkata')
    expect(zones).toContain('Europe/Kiev')
    expect(zones).not.toContain('Europe/Kyiv')
    void tz
  })

  it('never lists a zone the runtime rejects', async () => {
    const tz = await loadWithoutSupportedValuesOf()
    for (const z of tz.timeZoneOptions()) expect(tz.canonicalTimeZone(z)).not.toBeNull()
  })
})

describe('pickerMaxHeight', () => {
  it('leaves room for the field and buttons shown with it when the keyboard is open', () => {
    expect(pickerMaxHeight(600, 300, 44, 200)).toBe(100)
    expect(pickerMaxHeight(768, 400, 44, 176)).toBe(166)
    expect(pickerMaxHeight(1000, 0, 44, 176)).toBe(500)
  })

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
