import { describe, expect, it } from 'vitest'
import {
  HOURS_MODES,
  IDLE_MINUTES_OPTIONS,
  INTERVAL_SECONDS_OPTIONS,
  KEEP_AWAKE_HINT,
  MAX_CHOSEN_ALBUMS,
  NIGHT_WINDOW,
  PHOTO_MOTIONS,
  PHOTO_TRANSITIONS,
  SCREENSAVER_DEFAULTS,
  SCREENSAVER_SOURCES,
  CLOCK_POSITIONS,
  CLOCK_SCALE_MAX,
  CLOCK_SCALE_MIN,
  CLOCK_SHADOWS,
  CLOCK_TEXT_MIN_OPACITY_PERCENT,
  CLOCK_TEXT_TRANSPARENCY_MAX,
  applyPatch,
  hhmmToHour,
  hourToHHmm,
  idleTimeoutMs,
  normalizeSettings,
  parseSettings,
  serializeSettings,
} from './settings'

describe('defaults', () => {
  it('is off, 5 minutes, any hour, clock only', () => {
    expect(SCREENSAVER_DEFAULTS).toEqual({
      enabled: false,
      idleMinutes: 5,
      hoursMode: 'always',
      fromHour: 21,
      toHour: 6,
      source: 'clock',
      albumMode: 'marked',
      albumIds: [],
      libraryAlbums: [],
      intervalSeconds: 20,
      shuffle: true,
      showCaption: false,
      clockPosition: 'auto',
      clockScalePercent: 100,
      clockShadow: 'soft',
      clockBackgroundTransparency: 40,
      clockTextTransparency: 0,
      photoMotion: 'none',
      photoTransition: 'crossfade',
      videosMuted: true,
    })
  })

  it('the default idle time is one of the offered options', () => {
    expect(IDLE_MINUTES_OPTIONS).toContain(SCREENSAVER_DEFAULTS.idleMinutes)
  })

  it('offers 1, 2, 5, 10, 15 and 30 minutes', () => {
    expect([...IDLE_MINUTES_OPTIONS]).toEqual([1, 2, 5, 10, 15, 30])
  })

  it('the night preset matches the stored default window', () => {
    expect(NIGHT_WINDOW).toEqual({ fromHour: SCREENSAVER_DEFAULTS.fromHour, toHour: SCREENSAVER_DEFAULTS.toHour })
  })

  it('the sources are the clock and the photo slideshow', () => {
    expect([...SCREENSAVER_SOURCES]).toEqual(['clock', 'photos'])
  })
})

describe('parseSettings', () => {
  it('nothing stored: defaults, as a fresh copy', () => {
    const a = parseSettings(null)
    expect(a).toEqual(SCREENSAVER_DEFAULTS)
    a.enabled = true
    expect(SCREENSAVER_DEFAULTS.enabled).toBe(false)
  })

  it.each(['', 'not json', '{', 'null', '[]', '"x"', '5', 'true'])('unusable text %j: defaults', (text) => {
    expect(parseSettings(text)).toEqual(SCREENSAVER_DEFAULTS)
  })

  it('reads a full valid object', () => {
    const stored = { enabled: true, idleMinutes: 15, hoursMode: 'custom', fromHour: 22, toHour: 7, source: 'clock' }
    expect(parseSettings(JSON.stringify(stored))).toEqual({ ...SCREENSAVER_DEFAULTS, ...stored })
  })

  it('each field falls back on its own and the good ones are kept', () => {
    const s = parseSettings(JSON.stringify({ enabled: true, idleMinutes: 7, hoursMode: 'night', fromHour: 25, toHour: 'x', source: 'clock' }))
    expect(s).toMatchObject({ enabled: true, idleMinutes: 5, hoursMode: 'night', fromHour: 21, toHour: 6 })
  })

  it('a missing field takes its default', () => {
    expect(parseSettings(JSON.stringify({ enabled: true }))).toEqual({ ...SCREENSAVER_DEFAULTS, enabled: true })
  })

  it.each([
    ['enabled', 'yes'],
    ['enabled', 1],
    ['idleMinutes', 0],
    ['idleMinutes', -5],
    ['idleMinutes', 3],
    ['idleMinutes', '5'],
    ['idleMinutes', null],
    ['idleMinutes', 300000],
    ['hoursMode', 'day'],
    ['hoursMode', 3],
    ['source', 'slideshow'],
    ['albumMode', 'some'],
    ['intervalSeconds', 15],
    ['intervalSeconds', '30'],
    ['shuffle', 'yes'],
    ['showCaption', 1],
    ['source', 'video'],
  ])('rejects %s = %j', (field, value) => {
    const s = parseSettings(JSON.stringify({ ...SCREENSAVER_DEFAULTS, enabled: true, [field]: value }))
    expect(s[field as keyof typeof s]).toBe(field === 'enabled' ? SCREENSAVER_DEFAULTS.enabled : SCREENSAVER_DEFAULTS[field as keyof typeof SCREENSAVER_DEFAULTS])
  })

  it.each([-1, 24, 6.5, NaN, '9', null])('rejects hour %j', (hour) => {
    const s = normalizeSettings({ hoursMode: 'custom', fromHour: hour, toHour: 8 })
    expect(s.fromHour).toBe(SCREENSAVER_DEFAULTS.fromHour)
    expect(s.toHour).toBe(8)
  })

  it('accepts every hour 0-23 and every option', () => {
    for (let h = 0; h < 24; h++) {
      expect(normalizeSettings({ fromHour: h, toHour: (h + 5) % 24 })).toMatchObject({ fromHour: h, toHour: (h + 5) % 24 })
    }
    for (const m of IDLE_MINUTES_OPTIONS) expect(normalizeSettings({ idleMinutes: m }).idleMinutes).toBe(m)
    for (const mode of HOURS_MODES) expect(normalizeSettings({ hoursMode: mode }).hoursMode).toBe(mode)
  })

  it('equal custom hours are ambiguous: both fall back to the defaults', () => {
    const s = normalizeSettings({ hoursMode: 'custom', fromHour: 9, toHour: 9 })
    expect(s).toMatchObject({ hoursMode: 'custom', fromHour: 21, toHour: 6 })
  })

  it('ignores unknown fields and prototype tricks', () => {
    const s = normalizeSettings(JSON.parse('{"enabled":true,"__proto__":{"enabled":false},"extra":1}'))
    expect(s).toEqual({ ...SCREENSAVER_DEFAULTS, enabled: true })
    expect(Object.keys(s).sort()).toEqual([
      'albumIds',
      'albumMode',
      'clockBackgroundTransparency',
      'clockPosition',
      'clockScalePercent',
      'clockShadow',
      'clockTextTransparency',
      'enabled',
      'fromHour',
      'hoursMode',
      'idleMinutes',
      'intervalSeconds',
      'libraryAlbums',
      'photoMotion',
      'photoTransition',
      'showCaption',
      'shuffle',
      'source',
      'toHour',
      'videosMuted',
    ])
  })
})

describe('photo settings', () => {
  it('accepts the photos source and every interval', () => {
    expect(normalizeSettings({ source: 'photos' }).source).toBe('photos')
    for (const n of INTERVAL_SECONDS_OPTIONS) expect(normalizeSettings({ intervalSeconds: n }).intervalSeconds).toBe(n)
  })

  it('defaults: marked albums, 20 s, shuffle on, no caption', () => {
    expect(SCREENSAVER_DEFAULTS).toMatchObject({ albumMode: 'marked', albumIds: [], intervalSeconds: 20, shuffle: true, showCaption: false })
  })

  it('keeps distinct string album ids and drops everything else', () => {
    expect(normalizeSettings({ albumIds: ['a', 'b', 'a', '', 3, null, {}] }).albumIds).toEqual(['a', 'b'])
    expect(normalizeSettings({ albumIds: 'a' }).albumIds).toEqual([])
  })

  it('bounds the chosen albums', () => {
    const many = Array.from({ length: MAX_CHOSEN_ALBUMS + 50 }, (_, i) => `a${i}`)
    expect(normalizeSettings({ albumIds: many }).albumIds).toHaveLength(MAX_CHOSEN_ALBUMS)
  })

  it('round-trips through storage', () => {
    const s = { ...SCREENSAVER_DEFAULTS, source: 'photos' as const, albumMode: 'chosen' as const, albumIds: ['x'], intervalSeconds: 60, shuffle: false, showCaption: true }
    expect(parseSettings(serializeSettings(s))).toEqual(s)
  })

  it('an old stored object without the photo fields reads with their defaults', () => {
    const s = parseSettings(JSON.stringify({ enabled: true, idleMinutes: 10, source: 'clock' }))
    expect(s).toEqual({ ...SCREENSAVER_DEFAULTS, enabled: true, idleMinutes: 10 })
  })
})

describe('clock look settings (#333)', () => {
  it('an old stored object without the clock fields reads with their defaults (the overlay looks as before)', () => {
    const s = parseSettings(JSON.stringify({ enabled: true, source: 'photos', showCaption: true }))
    expect(s).toMatchObject({
      clockPosition: 'auto',
      clockScalePercent: 100,
      clockShadow: 'soft',
      clockBackgroundTransparency: 40,
      clockTextTransparency: 0,
    })
  })

  it('offers auto and the nine places of a three by three grid', () => {
    expect(CLOCK_POSITIONS).toHaveLength(10)
    for (const row of ['top', 'middle', 'bottom']) for (const col of ['left', 'center', 'right']) expect(CLOCK_POSITIONS).toContain(`${row}-${col}`)
    for (const p of CLOCK_POSITIONS) expect(normalizeSettings({ clockPosition: p }).clockPosition).toBe(p)
    for (const sh of CLOCK_SHADOWS) expect(normalizeSettings({ clockShadow: sh }).clockShadow).toBe(sh)
  })

  it.each([
    ['clockPosition', 'top'],
    ['clockPosition', 'center'],
    ['clockPosition', 7],
    ['clockPosition', null],
    ['clockShadow', 'medium'],
    ['clockShadow', true],
    ['clockScalePercent', '150'],
    ['clockScalePercent', null],
    ['clockScalePercent', NaN],
    ['clockBackgroundTransparency', 'half'],
    ['clockTextTransparency', {}],
  ])('rejects %s = %j and uses the default', (field, value) => {
    const s = normalizeSettings({ [field]: value })
    expect(s[field as keyof typeof s]).toBe(SCREENSAVER_DEFAULTS[field as keyof typeof SCREENSAVER_DEFAULTS])
  })

  it('clamps the size to its range and rounds it to a whole percent', () => {
    expect(normalizeSettings({ clockScalePercent: 10 }).clockScalePercent).toBe(CLOCK_SCALE_MIN)
    expect(normalizeSettings({ clockScalePercent: 0 }).clockScalePercent).toBe(CLOCK_SCALE_MIN)
    expect(normalizeSettings({ clockScalePercent: -50 }).clockScalePercent).toBe(CLOCK_SCALE_MIN)
    expect(normalizeSettings({ clockScalePercent: 900 }).clockScalePercent).toBe(CLOCK_SCALE_MAX)
    expect(normalizeSettings({ clockScalePercent: Infinity }).clockScalePercent).toBe(100)
    expect(normalizeSettings({ clockScalePercent: 149.6 }).clockScalePercent).toBe(150)
    expect(normalizeSettings({ clockScalePercent: 50 }).clockScalePercent).toBe(50)
    expect(normalizeSettings({ clockScalePercent: 200 }).clockScalePercent).toBe(200)
  })

  it('clamps the background transparency to 0-100', () => {
    expect(normalizeSettings({ clockBackgroundTransparency: -5 }).clockBackgroundTransparency).toBe(0)
    expect(normalizeSettings({ clockBackgroundTransparency: 140 }).clockBackgroundTransparency).toBe(100)
    expect(normalizeSettings({ clockBackgroundTransparency: 0 }).clockBackgroundTransparency).toBe(0)
    expect(normalizeSettings({ clockBackgroundTransparency: 100 }).clockBackgroundTransparency).toBe(100)
    expect(normalizeSettings({ clockBackgroundTransparency: 33.4 }).clockBackgroundTransparency).toBe(33)
  })

  it('the clock text can never be less than 20 percent opaque', () => {
    expect(CLOCK_TEXT_MIN_OPACITY_PERCENT).toBe(20)
    expect(CLOCK_TEXT_TRANSPARENCY_MAX).toBe(80)
    expect(normalizeSettings({ clockTextTransparency: 100 }).clockTextTransparency).toBe(80)
    expect(normalizeSettings({ clockTextTransparency: 95 }).clockTextTransparency).toBe(80)
    expect(normalizeSettings({ clockTextTransparency: 80 }).clockTextTransparency).toBe(80)
    expect(normalizeSettings({ clockTextTransparency: -10 }).clockTextTransparency).toBe(0)
  })

  it('one bad clock field does not discard the others', () => {
    const s = normalizeSettings({ clockPosition: 'bottom-right', clockScalePercent: 'big', clockShadow: 'strong', clockTextTransparency: 30 })
    expect(s).toMatchObject({ clockPosition: 'bottom-right', clockScalePercent: 100, clockShadow: 'strong', clockTextTransparency: 30 })
  })

  it('round-trips through storage and patches validate', () => {
    const s = {
      ...SCREENSAVER_DEFAULTS,
      clockPosition: 'middle-left' as const,
      clockScalePercent: 150,
      clockShadow: 'off' as const,
      clockBackgroundTransparency: 90,
      clockTextTransparency: 50,
    }
    expect(parseSettings(serializeSettings(s))).toEqual(s)
    expect(applyPatch(SCREENSAVER_DEFAULTS, { clockScalePercent: 5000, clockTextTransparency: 100 })).toMatchObject({
      clockScalePercent: CLOCK_SCALE_MAX,
      clockTextTransparency: 80,
    })
  })
})

describe('photo motion, transition and video sound settings', () => {
  it('an old stored object without them reads as today\'s slideshow: still photos, a fade, videos muted', () => {
    const s = parseSettings(JSON.stringify({ enabled: true, source: 'photos', showCaption: true, clockShadow: 'strong' }))
    expect(s).toMatchObject({ photoMotion: 'none', photoTransition: 'crossfade', videosMuted: true })
  })

  it('offers None, Slow zoom and Ken Burns, and Crossfade and Cut', () => {
    expect([...PHOTO_MOTIONS]).toEqual(['none', 'slow-zoom', 'ken-burns'])
    expect([...PHOTO_TRANSITIONS]).toEqual(['crossfade', 'cut'])
    for (const m of PHOTO_MOTIONS) expect(normalizeSettings({ photoMotion: m }).photoMotion).toBe(m)
    for (const t of PHOTO_TRANSITIONS) expect(normalizeSettings({ photoTransition: t }).photoTransition).toBe(t)
    expect(normalizeSettings({ videosMuted: false }).videosMuted).toBe(false)
  })

  it.each([
    ['photoMotion', 'zoom'],
    ['photoMotion', 3],
    ['photoMotion', null],
    ['photoTransition', 'slide'],
    ['photoTransition', true],
    ['videosMuted', 'no'],
    ['videosMuted', 0],
    ['videosMuted', null],
  ])('rejects %s = %j and uses the default', (field, value) => {
    const s = normalizeSettings({ [field]: value })
    expect(s[field as keyof typeof s]).toBe(SCREENSAVER_DEFAULTS[field as keyof typeof SCREENSAVER_DEFAULTS])
  })

  it('one bad field does not discard the others, and they round-trip through storage', () => {
    expect(normalizeSettings({ photoMotion: 'ken-burns', photoTransition: 'wipe', videosMuted: false })).toMatchObject({
      photoMotion: 'ken-burns',
      photoTransition: 'crossfade',
      videosMuted: false,
    })
    const s = { ...SCREENSAVER_DEFAULTS, photoMotion: 'slow-zoom' as const, photoTransition: 'cut' as const, videosMuted: false }
    expect(parseSettings(serializeSettings(s))).toEqual(s)
    expect(applyPatch(SCREENSAVER_DEFAULTS, { photoMotion: 'nope' as never })).toEqual(SCREENSAVER_DEFAULTS)
  })
})

describe('albums from the Photos library (docs/specs/photos-library-albums.md)', () => {
  const ref = (id: string, title = `Album ${id}`, type = 'album') => ({ kind: 'library', id, title, type })

  it('defaults to none, so nothing reads the photo library until albums are chosen', () => {
    expect(SCREENSAVER_DEFAULTS.libraryAlbums).toEqual([])
    expect(parseSettings(null).libraryAlbums).toEqual([])
    expect(parseSettings('{"source":"photos"}').libraryAlbums).toEqual([])
  })

  it('settings saved before this version read back unchanged, with no library albums', () => {
    const old = { enabled: true, source: 'photos', albumMode: 'chosen', albumIds: ['a1'], intervalSeconds: 30 }
    expect(normalizeSettings(old)).toEqual({ ...SCREENSAVER_DEFAULTS, ...old, libraryAlbums: [] })
  })

  it('keeps each valid reference as { kind, id, title, type }, in order', () => {
    const list = [ref('x1', 'Summer'), ref('x2', 'Favorites', 'smart'), ref('x3', 'Grandma', 'shared-cloud')]
    expect(normalizeSettings({ libraryAlbums: list }).libraryAlbums).toEqual(list)
  })

  it('drops bad items one by one and keeps the rest (the other settings are untouched)', () => {
    const s = normalizeSettings({
      enabled: true,
      libraryAlbums: [
        ref('ok', 'Kept'),
        null,
        'x',
        [],
        { kind: 'imported', id: 'a', title: 'A', type: 'album' },
        { kind: 'library', id: '', title: 'Empty id', type: 'album' },
        { kind: 'library', id: 7, title: 'Number id', type: 'album' },
        { kind: 'library', id: 'm', title: 3, type: 'album' },
        { kind: 'library', id: 'moment', title: 'Moment', type: 'moment' },
        { kind: 'library', id: 'long', title: 'x'.repeat(201), type: 'album' },
        ref('ok', 'Duplicate id'),
        ref('ok2', ''),
      ],
    })
    expect(s.enabled).toBe(true)
    expect(s.libraryAlbums).toEqual([ref('ok', 'Kept'), ref('ok2', '')])
  })

  it('a value that is not a list reads as none', () => {
    for (const v of [null, 'x', 3, { kind: 'library' }]) expect(normalizeSettings({ libraryAlbums: v }).libraryAlbums).toEqual([])
  })

  it('keeps only the fields of a reference (no extra keys survive a save)', () => {
    const s = normalizeSettings({ libraryAlbums: [{ ...ref('a'), assets: ['secret'], uri: 'ph://x' }] })
    expect(s.libraryAlbums).toEqual([ref('a')])
    expect(Object.keys(s.libraryAlbums[0]).sort()).toEqual(['id', 'kind', 'title', 'type'])
  })

  it('round-trips through serializeSettings and applyPatch, and Remove is a patch like any other', () => {
    const s = { ...SCREENSAVER_DEFAULTS, source: 'photos' as const, libraryAlbums: [ref('a'), ref('b')] as never }
    expect(parseSettings(serializeSettings(s))).toEqual(s)
    expect(applyPatch(s, { libraryAlbums: [ref('b')] as never }).libraryAlbums).toEqual([ref('b')])
    expect(applyPatch(s, { libraryAlbums: 'bad' as never }).libraryAlbums).toEqual([])
  })
})

describe('serializeSettings', () => {
  it('round-trips', () => {
    const s = { ...SCREENSAVER_DEFAULTS, enabled: true, idleMinutes: 30, hoursMode: 'night' as const }
    expect(parseSettings(serializeSettings(s))).toEqual(s)
  })

  it('never writes an invalid value, whatever it is given', () => {
    const text = serializeSettings({ enabled: 'yes', idleMinutes: 99, hoursMode: 'x', source: 'video', fromHour: 40, toHour: -2 })
    expect(JSON.parse(text)).toEqual(SCREENSAVER_DEFAULTS)
  })
})

describe('applyPatch', () => {
  it('changes the named fields and keeps the rest', () => {
    const next = applyPatch({ ...SCREENSAVER_DEFAULTS, enabled: true }, { idleMinutes: 10 })
    expect(next).toEqual({ ...SCREENSAVER_DEFAULTS, enabled: true, idleMinutes: 10 })
  })

  it('checks the patch: an invalid value leaves the field at its default, not at the old value', () => {
    expect(applyPatch({ ...SCREENSAVER_DEFAULTS, idleMinutes: 30 }, { idleMinutes: 7 }).idleMinutes).toBe(5)
  })
})

describe('idleTimeoutMs', () => {
  it('is null when the screensaver is off, so no idle detection runs', () => {
    expect(idleTimeoutMs({ ...SCREENSAVER_DEFAULTS, enabled: false })).toBeNull()
  })

  it('is the idle minutes in ms when on', () => {
    expect(idleTimeoutMs({ ...SCREENSAVER_DEFAULTS, enabled: true, idleMinutes: 2 })).toBe(120_000)
    expect(idleTimeoutMs({ ...SCREENSAVER_DEFAULTS, enabled: true, idleMinutes: 30 })).toBe(1_800_000)
  })
})

describe('KEEP_AWAKE_HINT', () => {
  it('tells people about Guided Access', () => {
    expect(KEEP_AWAKE_HINT).toBe(
      'Keeps the screen on while OpenSlate is open and the screensaver is on. If you use Guided Access, set its Display Auto-Lock to Never, or to a time if you use Sleep mode.'
    )
  })
})

describe('hour <-> picker value', () => {
  it('round-trips every hour', () => {
    for (let h = 0; h < 24; h++) expect(hhmmToHour(hourToHHmm(h))).toBe(h)
  })

  it('formats whole hours as HH:00', () => {
    expect(hourToHHmm(0)).toBe('00:00')
    expect(hourToHHmm(6)).toBe('06:00')
    expect(hourToHHmm(23)).toBe('23:00')
  })

  it('drops minutes, and returns null (not midnight) on bad input', () => {
    expect(hhmmToHour('22:35')).toBe(22)
    expect(hhmmToHour('zz')).toBeNull()
    expect(hhmmToHour('')).toBeNull()
    expect(hhmmToHour('1a:00')).toBeNull()
    expect(hhmmToHour('123:00')).toBeNull()
    expect(hhmmToHour('24:00')).toBeNull()
  })
})

describe('stored format is unchanged (whole hours, overnight window)', () => {
  const stored = JSON.stringify({ hoursMode: 'custom', fromHour: 22, toHour: 6 })

  it('loads a saved overnight window', () => {
    const s = parseSettings(stored)
    expect(s.fromHour).toBe(22)
    expect(s.toHour).toBe(6)
  })

  it('re-saves an unchanged window with identical hours', () => {
    const s = parseSettings(stored)
    const back = JSON.parse(serializeSettings(applyPatch(s, {})))
    expect(back.fromHour).toBe(22)
    expect(back.toHour).toBe(6)
    expect(back.hoursMode).toBe('custom')
  })

  it('changing the start through the picker keeps the end', () => {
    const s = parseSettings(stored)
    const back = JSON.parse(serializeSettings(applyPatch(s, { fromHour: hhmmToHour('23:00') as number })))
    expect(back.fromHour).toBe(23)
    expect(back.toHour).toBe(6)
  })

  it('equal hours reset both to the defaults (the picker blocks this)', () => {
    const s = parseSettings(stored)
    const back = applyPatch(s, { fromHour: 6 })
    expect(back.fromHour).toBe(21)
    expect(back.toHour).toBe(6)
  })
})
