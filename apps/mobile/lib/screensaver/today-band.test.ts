/** Today on the screensaver (docs/specs/today-screen.md 8): its words, and that nothing ever stands on the band. */
import { describe, expect, it } from 'vitest'
import { THEME_LIST } from '../../theme/themes'
import { compositeOver, contrastRatio, hexToRgba, rgbaToHex } from '../../theme/color-math'
import { buildAgenda, type AgendaEvent } from '../today/agenda'
import { WITHOUT_TODAY } from '../today/settings'
import { parseWallClock } from '../wallclock'
import { BURN_IN_POSITIONS } from './burnin'
import { clockLook, NO_INSETS, PIN_DRIFT, pinnedMargins, pinnedPlace, placeClock, withPanelPadding, type Insets } from './clock-look'
import { BAND_LABEL_OPACITY, CLOCK_SCRIM_OPACITY } from './legibility'
import { applyPatch, CLOCK_POSITIONS, parseSettings, SCREENSAVER_DEFAULTS, serializeSettings, TODAY_BANDS } from './settings'
import { bandChoice, bandDefault, bandPlace, bandSides, dinnerPart, eventPart, partWidths, type BandInput } from './today-band'

describe('whether there is a band', () => {
  it('a shared iPad shows times and titles, a personal one and every iPhone nothing, until somebody chooses', () => {
    const device = (isPad: boolean, mode: 'shared' | 'personal') => bandDefault({ ...WITHOUT_TODAY, isPad, mode })
    expect([device(true, 'shared'), device(true, 'personal'), device(false, 'shared'), device(false, 'personal')]).toEqual(['titles', 'off', 'off', 'off'])
    expect(bandDefault(WITHOUT_TODAY)).toBe('off')
    for (const chosen of TODAY_BANDS) for (const byDefault of TODAY_BANDS) expect(bandChoice(chosen, byDefault)).toBe(chosen)
    expect(bandChoice(undefined, 'titles')).toBe('titles')
  })

  it('the choice is kept with the settings, and one that was never made or is broken is missing', () => {
    expect('today' in parseSettings(null)).toBe(false)
    expect('today' in parseSettings('{"enabled":true}')).toBe(false)
    for (const broken of ['"on"', 'true', 'null', '1', '["times"]']) expect('today' in parseSettings(`{"today":${broken}}`)).toBe(false)
    for (const today of TODAY_BANDS) {
      const saved = parseSettings(serializeSettings(applyPatch({ ...SCREENSAVER_DEFAULTS }, { today })))
      expect(saved).toEqual({ ...SCREENSAVER_DEFAULTS, today })
      // Another setting changes and the choice stays.
      expect(applyPatch(saved, { shuffle: false }).today).toBe(today)
    }
  })
})

describe('eventPart', () => {
  const ZONE = 'America/New_York'
  const timed = (title: string, start: string, end?: string): AgendaEvent => ({ id: title, title, start_time: `${start}:00`, end_time: end && `${end}:00`, all_day: false })
  const wholeDay = (title: string, day: string): AgendaEvent => ({ id: title, title, start_time: `${day}T00:00:00`, end_time: `${day}T23:59:59`, all_day: true })
  const EVENTS = [
    wholeDay('Library books', '2027-05-13'),
    timed('Piano', '2027-05-13T15:00', '2027-05-13T15:30'),
    timed('Soccer practice', '2027-05-13T16:00', '2027-05-13T17:30'),
    wholeDay('School is closed', '2027-05-14'),
    timed('Vet', '2027-05-14T08:00', '2027-05-14T09:00'),
  ]
  const format = (value: string) => `<${value}>`
  const part = (events: AgendaEvent[], now: string, options: { titles?: boolean; unread?: boolean } = {}) =>
    eventPart(buildAgenda(events, parseWallClock(`2027-05-${now}:00`, ZONE).getTime(), ZONE), { titles: true, unread: false, format, ...options })

  it('says what comes next, while another one is still on', () => {
    expect(part(EVENTS, '13T15:10')).toEqual({ label: 'Next, <16:00>', title: 'Soccer practice', spoken: 'Next: Soccer practice, <16:00>' })
  })

  it('says what is on when nothing more starts today', () => {
    expect(part(EVENTS, '13T16:00')).toEqual({ label: 'Now, until <17:30>', title: 'Soccer practice', spoken: 'Now: Soccer practice, until <17:30>' })
  })

  it("after the last one says tomorrow's first with a time, else one that takes the whole day", () => {
    expect(part(EVENTS, '13T17:30')).toEqual({ label: 'Tomorrow, <08:00>', title: 'Vet', spoken: 'Tomorrow: Vet, <08:00>' })
    expect(part(EVENTS.slice(0, 4), '13T17:30')).toEqual({ label: 'Tomorrow, all day', title: 'School is closed', spoken: 'Tomorrow: School is closed, all day' })
  })

  it('says nothing about a later day, about an all-day event of today, or when tomorrow may not be next', () => {
    expect(part([timed('Fair', '2027-05-15T13:00')], '13T12:00')).toBeNull()
    expect(part([EVENTS[0]!], '13T12:00')).toBeNull()
    expect(part([], '13T12:00')).toBeNull()
    expect(part(EVENTS, '13T17:30', { unread: true })).toBeNull()
    // What is known of today is still said.
    expect(part(EVENTS, '13T15:10', { unread: true })?.title).toBe('Soccer practice')
  })

  it('"Times only" never holds a title, in what is drawn or spoken', () => {
    const times = (now: string, events = EVENTS) => part(events, now, { titles: false })
    expect(times('13T15:10')).toEqual({ label: 'Next', title: '<16:00>', spoken: 'Next: <16:00>' })
    expect(times('13T16:30')).toEqual({ label: 'Now', title: 'Until <17:30>', spoken: 'Now: until <17:30>' })
    expect(times('13T18:00')).toEqual({ label: 'Tomorrow', title: '<08:00>', spoken: 'Tomorrow: <08:00>' })
    expect(times('13T18:00', EVENTS.slice(0, 4))).toEqual({ label: 'Tomorrow', title: 'All day', spoken: 'Tomorrow: all day' })
  })

  it('dinner has the name of its category', () => {
    expect(dinnerPart('Supper', 'Vegetable lasagna')).toEqual({ label: 'Supper', title: 'Vegetable lasagna', spoken: 'Supper: Vegetable lasagna' })
  })
})

const INSETS: Record<string, Insets> = {
  none: { ...NO_INSETS },
  portrait: { left: 0, top: 59, right: 0, bottom: 34 },
  landscape: { left: 59, top: 0, right: 59, bottom: 21 },
  pad: { left: 0, top: 24, right: 0, bottom: 20 },
}
/** Every kind of screen: the wall iPad (9.7 inch) both ways, a new and a large iPad, Split View, and iPhones from the smallest. */
const SCREENS: { name: string; isPad: boolean; width: number; height: number; insets: Insets }[] = [
  { name: 'iPad 9.7 landscape', isPad: true, width: 1024, height: 768, insets: INSETS.none! },
  { name: 'iPad 9.7 portrait', isPad: true, width: 768, height: 1024, insets: INSETS.none! },
  { name: 'iPad 12.9 landscape', isPad: true, width: 1366, height: 1024, insets: INSETS.pad! },
  { name: 'iPad mini portrait', isPad: true, width: 744, height: 1133, insets: INSETS.pad! },
  { name: 'iPad Split View', isPad: true, width: 320, height: 768, insets: INSETS.none! },
  { name: 'iPhone SE portrait', isPad: false, width: 375, height: 667, insets: INSETS.none! },
  { name: 'iPhone SE landscape', isPad: false, width: 667, height: 375, insets: INSETS.none! },
  { name: 'iPhone portrait', isPad: false, width: 393, height: 852, insets: INSETS.portrait! },
  { name: 'iPhone landscape', isPad: false, width: 852, height: 393, insets: INSETS.landscape! },
]
const FACTORS = [1, 1.25, 1.5, 2]
const SIZES = [50, 70, 100, 150, 200]

/** The caption's own numbers (Screensaver.tsx): it stands 32 above the edge and 96 are kept for it, more with larger text. */
const CAPTION = { bottom: 32, reserve: 96 }

describe.each(SCREENS)('bandPlace on $name', ({ isPad, width, height, insets }) => {
  const area = { width, height }
  const place = (over: Partial<BandInput> = {}) => bandPlace({ area, insets, isPad, factor: 1, captionReserve: 0, parts: 2, ...over })

  it('is on the screen and outside the safe area, also while it hops', () => {
    for (const factor of FACTORS) {
      for (const parts of [1, 2]) {
        const band = place({ factor, parts })!
        expect(band.bottom - PIN_DRIFT).toBeGreaterThanOrEqual(Math.max(insets.bottom, 32))
        expect((width - band.maxWidth) / 2 - PIN_DRIFT).toBeGreaterThanOrEqual(Math.max(insets.left, insets.right, 32))
        expect(band.bottom + band.height).toBeLessThan(height)
      }
    }
  })

  it('the clock never meets it: every place, size and text size, with and without a photo and its caption', () => {
    let compared = 0
    for (const factor of FACTORS) {
      for (const captionReserve of [0, CAPTION.reserve * factor]) {
        for (const parts of [1, 2]) {
          const band = place({ factor, captionReserve, parts })
          if (!band) continue
          // The highest the band gets: a hop up.
          const top = height - band.bottom - band.height - PIN_DRIFT
          const clockArea = { width, height: height - captionReserve - band.lift }
          for (const clockScalePercent of SIZES) {
            for (const onPhoto of [false, true]) {
              const look = clockLook({ ...SCREENSAVER_DEFAULTS, clockScalePercent }, onPhoto)
              const pad = onPhoto ? { horizontal: look.scrimPaddingHorizontal, vertical: look.scrimPaddingVertical } : { horizontal: 0, vertical: 0 }
              // With a countdown below the date, and the longest time and date.
              const box = {
                width: Math.max(look.timeFontSize * 4.4, look.dateFontSize * 14) * factor,
                height: (look.timeFontSize + 2 * look.dateFontSize) * 1.2 * factor + 2 * look.dateMarginTop,
              }
              for (const position of CLOCK_POSITIONS) {
                const pinned = pinnedPlace(position)
                const margins = pinned ? pinnedMargins(insets, pad) : withPanelPadding({ left: 40, top: 40, right: 40, bottom: 40 }, pad.horizontal, pad.vertical)
                for (const spot of pinned ? [pinned] : BURN_IN_POSITIONS) {
                  const at = placeClock(spot, clockArea, box, margins)
                  const bottom = at.top + (box.height + pad.vertical) * at.fit + (pinned ? PIN_DRIFT : 0)
                  expect(bottom, `${position} ${clockScalePercent}% text ${factor} caption ${captionReserve}`).toBeLessThanOrEqual(top)
                  compared += 1
                }
              }
            }
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(1000)
  })

  it('the caption stands above it', () => {
    for (const factor of FACTORS) {
      const band = place({ factor, captionReserve: CAPTION.reserve })
      if (!band) continue
      const top = band.bottom + band.height + PIN_DRIFT
      expect(CAPTION.bottom + band.lift - top).toBeGreaterThanOrEqual(CAPTION.bottom)
    }
  })

  it('the mute button stands beside it and under the clock, in either corner, whatever the band says', () => {
    for (const factor of FACTORS) {
      for (const side of ['left', 'right'] as const) {
        // As in Screensaver.tsx: 52 wide, 32 from the edge, more inside a safe area; the band hops by PIN_DRIFT.
        const edge = Math.max(32, insets[side] + 16) + 52
        const band = place({ factor, corner: { side, room: edge + PIN_DRIFT + 8 } })!
        for (const title of ['Soup', 'Vegetable lasagna', 'Parents and teachers meet about the summer trip to the lake']) {
          const sides = bandSides([{ label: 'Next, 4:00 PM', title }, { label: 'Dinner', title }], band)
          expect(sides[side] - PIN_DRIFT).toBeGreaterThanOrEqual(edge + 8)
          expect(sides.left + sides.right + (sides.left === sides.right ? 0 : band.maxWidth)).toBeLessThanOrEqual(width)
        }
        // The clock's area ends at the lift.
        expect(Math.max(32, insets.bottom + 16) + 52).toBeLessThan(band.lift)
      }
    }
  })

  it('is there at every text size, and with a caption at the normal one', () => {
    for (const factor of FACTORS) expect(place({ factor })).not.toBeNull()
    expect(place({ captionReserve: CAPTION.reserve })).not.toBeNull()
  })
})

describe('bandPlace', () => {
  const wall: BandInput = { area: { width: 1024, height: 768 }, insets: { ...NO_INSETS }, isPad: true, factor: 1, captionReserve: 0, parts: 2 }
  const phone: BandInput = { ...wall, area: { width: 393, height: 852 }, isPad: false, insets: INSETS.portrait! }

  it('on the wall: 92 high, 40 above the edge, 40 at the sides, 22 over 30, whatever it shows', () => {
    expect(bandPlace(wall)).toMatchObject({ height: 92, bottom: 40, maxWidth: 944, stacked: false, label: { fontSize: 22 }, title: { fontSize: 30 }, lift: 148 })
    expect(bandPlace({ ...wall, parts: 1 })).toMatchObject({ height: 92, lift: 148 })
  })

  it('on an iPhone: 17 over 22, one above the other in portrait and side by side in landscape', () => {
    expect(bandPlace(phone)).toMatchObject({ stacked: true, label: { fontSize: 17 }, title: { fontSize: 22 }, height: 134, bottom: 42 })
    expect(bandPlace({ ...phone, parts: 1 })).toMatchObject({ height: 76 })
    expect(bandPlace({ ...phone, area: { width: 852, height: 393 }, insets: INSETS.landscape! })).toMatchObject({ stacked: false, height: 76, maxWidth: 718 })
  })

  it('an iPhone in landscape has the parts side by side at every text size, and the clock keeps its room', () => {
    for (const area of [{ width: 852, height: 393 }, { width: 667, height: 375 }]) {
      for (const factor of [1, 1.25, 1.5, 2]) expect(bandPlace({ ...phone, area, insets: INSETS.landscape!, factor }), `${area.width} text ${factor}`).toMatchObject({ stacked: false })
    }
    expect(bandPlace({ ...phone, area: { width: 852, height: 393 }, insets: INSETS.landscape!, factor: 1.5 })).toMatchObject({ height: 100, title: { fontSize: 33 } })
  })

  it('stands in the middle, and beside the middle only when it would reach the mute button', () => {
    const corner = { side: 'right', room: 100 } as const
    const short = [{ label: 'Next, 4:00 PM', title: 'Swim class' }, { label: 'Dinner', title: 'Soup' }]
    const long = short.map((part) => ({ ...part, title: 'Parents and teachers meet about the summer trip' }))
    expect(bandPlace({ ...wall, corner })).toMatchObject({ maxWidth: 884, sides: { left: 40, right: 100 }, height: 92, lift: 148 })
    expect(bandSides(short, bandPlace({ ...wall, corner })!)).toEqual({ left: 100, right: 100 })
    expect(bandSides(long, bandPlace({ ...wall, corner })!)).toEqual({ left: 40, right: 100 })
    expect(bandSides(long, bandPlace(wall)!)).toEqual({ left: 40, right: 40 })
  })

  it('grows with the text, and the parts then stand one above the other', () => {
    expect(bandPlace({ ...wall, factor: 1.5 })).toMatchObject({ stacked: false, title: { fontSize: 45 }, height: 124 })
    expect(bandPlace({ ...wall, factor: 2 })).toMatchObject({ stacked: true, title: { fontSize: 60 }, height: 294 })
  })

  it('takes smaller text on a low screen, and is not there where even that has no room', () => {
    const low: BandInput = { ...phone, area: { width: 667, height: 375 }, insets: { ...NO_INSETS }, factor: 2, captionReserve: 96 }
    expect(bandPlace(low)).toMatchObject({ stacked: false, title: { fontSize: 22 } })
    expect(bandPlace({ ...low, captionReserve: 192 })).toBeNull()
  })

  it('is not there with nothing to show or before the screen has a size', () => {
    expect(bandPlace({ ...wall, parts: 0 })).toBeNull()
    expect(bandPlace({ ...wall, area: { width: 0, height: 0 } })).toBeNull()
  })
})

describe('partWidths', () => {
  const place = bandPlace({ area: { width: 1024, height: 768 }, insets: { ...NO_INSETS }, isPad: true, factor: 1, captionReserve: 0, parts: 2 })!
  const inside = place.maxWidth - 48
  const short = { label: 'Dinner', title: 'Soup' }
  const long = { label: 'Next, 4:00 PM', title: 'Parents and teachers meet about the summer trip to the lake and the farm' }

  it('a short part leaves the rest to a long one, on either side', () => {
    const [event, dinner] = partWidths([long, short], place)
    expect(event! + dinner! + place.gap).toBe(inside)
    expect(dinner).toBeLessThan(140)
    expect(partWidths([short, long], place)).toEqual([dinner, event])
  })

  it('two long ones share the line, and neither goes past it', () => {
    expect(partWidths([long, long], place)).toEqual([(inside - place.gap) / 2, (inside - place.gap) / 2])
  })

  it('a part is not cut at the estimate, also with Bold Text', () => {
    // Widths of the system font in heavy, the heaviest that Bold Text gives, per point of size.
    const real = { 'Vegetable lasagna': 9.4, Good: 2.6, WWOW: 3.9 }
    for (const [title, em] of Object.entries(real)) {
      const widths = partWidths([{ label: 'Next, 4:00 PM', title }, short], place)
      expect(widths[0], title).toBeGreaterThan(em * 30)
      // Next to one that takes all it can get.
      expect(partWidths([{ label: 'Dinner', title }, long], place)[0], title).toBeGreaterThan(em * 30)
    }
  })

  it('two short ones, one alone and stacked ones are not cut before the edge', () => {
    // Each may have all that the other does not need.
    const [a, b] = partWidths([short, short], place)
    expect(a).toBe(b)
    expect(a).toBeGreaterThan((inside - place.gap) / 2)
    expect(partWidths([long], place)).toEqual([inside])
    expect(partWidths([long, short], { ...place, stacked: true })).toEqual([inside, inside])
  })
})

describe.each(THEME_LIST.map((t) => [t.name, t.palette] as const))('legibility, %s theme', (_name, palette) => {
  it('label and title reach 4.5:1 on every photo, from black to white', () => {
    for (const v of [0, 64, 128, 192, 255]) {
      const panel = rgbaToHex(compositeOver({ ...hexToRgba(palette.black), a: CLOCK_SCRIM_OPACITY }, { r: v, g: v, b: v, a: 1 }))
      const label = rgbaToHex(compositeOver({ ...hexToRgba(palette.white), a: BAND_LABEL_OPACITY }, hexToRgba(panel)))
      expect(contrastRatio(palette.white, panel)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(label, panel)).toBeGreaterThanOrEqual(4.5)
    }
  })
})
