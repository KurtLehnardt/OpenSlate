/**
 * Today on the screensaver (docs/specs/today-screen.md 8): what the band at the bottom says, and where it stands. Pure,
 * so that every combination of screen, clock, caption and text size is tested. components/display/TodayBand.tsx draws it.
 */
import { textWidth } from '../today/text-width'
import { addDaysTo, type Agenda, type AgendaEvent } from '../today/agenda'
import type { TodayDevice } from '../today/settings'
import { rowTime, untilText, type FormatHHmm } from '../today/words'
import { BURN_IN_MARGIN } from './burnin'
import { PIN_DRIFT, type Insets } from './clock-look'
import { CLOCK_SCRIM_PADDING } from './legibility'
import type { TodayBand } from './settings'

// --- whether --------------------------------------------------------------------------------------------------------

/** What the band shows until somebody chooses: everything on a shared iPad, nothing on a personal device or an iPhone. */
export const bandDefault = ({ isPad, mode }: TodayDevice): TodayBand => (isPad && mode === 'shared' ? 'titles' : 'off')

/** What the band shows: what was chosen, else what the device does by itself. */
export const bandChoice = (chosen: TodayBand | undefined, byDefault: TodayBand): TodayBand => chosen ?? byDefault

// --- what -----------------------------------------------------------------------------------------------------------

/** One of the two parts: a small line over a large one, and the same for VoiceOver. */
export interface BandPart {
  label: string
  title: string
  spoken: string
}

interface EventWords {
  titles: boolean
  /** Some events could not be read, so nothing may be said that means "nothing more today". */
  unread: boolean
  format: FormatHHmm
}

/**
 * The next event as Today has it: the one that starts next, the one that is on when nothing more starts, and after the
 * last one tomorrow's first with a time (an all-day one when there is no other). Null when there is none.
 */
export function eventPart(agenda: Agenda<AgendaEvent>, { titles, unread, format }: EventWords): BandPart | null {
  const { card, today, days } = agenda
  const part = (word: string, time: string, event: AgendaEvent): BandPart =>
    titles
      ? { label: `${word}, ${time}`, title: event.title, spoken: `${word}: ${event.title}, ${time}` }
      : { label: word, title: time.charAt(0).toUpperCase() + time.slice(1), spoken: `${word}: ${time}` }
  if (card.kind === 'next') return part('Next', rowTime(card.event, false, format), card.event)
  if (card.kind === 'now') return part('Now', untilText(card.event, today, format), card.event)
  const tomorrow = days[0]
  if (unread || tomorrow?.key !== addDaysTo(today, 1)) return null
  const first = tomorrow.events.find((e) => !e.allDay) ?? tomorrow.events[0]!
  return part('Tomorrow', first.allDay ? 'all day' : rowTime(first.event, false, format), first.event)
}

/** Dinner: the category's name over the first dish. */
export const dinnerPart = (category: string, dish: string): BandPart => ({ label: category, title: dish, spoken: `${category}: ${dish}` })

// --- where ----------------------------------------------------------------------------------------------------------

/** Between the band and what stands above it. */
export const BAND_GAP = 16
/** Narrower than this, in points of unscaled text, the parts stand one above the other. */
const STACK_BELOW = 600
/** What the band has to leave for the clock with its margins; below it the band takes smaller text, and then goes. */
export const MIN_CLOCK_AREA = 140
/** The steps by which larger text is taken back on a screen without the room for it. */
const FACTORS = [2, 1.5, 1.25, 1]

/** Font sizes and line heights at text factor 1: read from across the room, and from close by. */
const WALL = { label: 22, labelLine: 27, title: 30, titleLine: 37 }
const NEAR = { label: 17, labelLine: 21, title: 22, titleLine: 27 }
const PARTS_GAP = { beside: 40, stacked: 10 }

export interface BandInput {
  /** The screen, from edge to edge. */
  area: { width: number; height: number }
  insets: Insets
  isPad: boolean
  /** The text size setting and Dynamic Type together (totalTextFactor). */
  factor: number
  /** The height kept clear for a photo's caption; 0 without one. */
  captionReserve: number
  /**
   * The corner of the mute button, which stays where it is beside the band: `room` is what the band leaves free from
   * that edge. Null where no video can play with sound.
   */
  corner?: { side: 'left' | 'right'; room: number } | null
  /** How many parts there are to show; both, until they are read. */
  parts: number
}

export interface BandPlace {
  label: { fontSize: number; lineHeight: number }
  title: { fontSize: number; lineHeight: number }
  stacked: boolean
  gap: number
  height: number
  /** From the lower edge of the screen, without the hop. */
  bottom: number
  /** The least the band leaves free at each side of the screen. */
  sides: { left: number; right: number }
  maxWidth: number
  /** By how much the clock's area and the caption move up: the band, what is below it and the gap. */
  lift: number
}

/**
 * Where the band stands, or null where it has no room: a low screen with a caption and very large text. The clock and
 * the caption stay above `lift`, so they cannot meet the band, whatever its width. The mute button stands beside it, so
 * it cannot meet the clock either.
 */
export function bandPlace({ area, insets, isPad, factor, captionReserve, corner, parts }: BandInput): BandPlace | null {
  if (parts === 0 || area.width <= 0 || area.height <= 0) return null
  const side = Math.max(BURN_IN_MARGIN, insets.left + PIN_DRIFT, insets.right + PIN_DRIFT)
  const sides = { left: side, right: side }
  if (corner) sides[corner.side] = Math.max(side, corner.room)
  const maxWidth = area.width - sides.left - sides.right
  const bottom = Math.max(BURN_IN_MARGIN, insets.bottom + PIN_DRIFT)
  const base = isPad && area.width >= STACK_BELOW ? WALL : NEAR
  for (const f of [factor, ...FACTORS.filter((step) => step < factor)]) {
    // A phone on its side is too low for two rows, whatever the text size.
    const low = base === NEAR && area.width > area.height
    const stackedFirst = !low && (maxWidth + 2 * side) / f < STACK_BELOW
    for (const stacked of stackedFirst && base === WALL ? [true, false] : [stackedFirst]) {
      const rows = stacked ? parts : 1
      const label = { fontSize: base.label * f, lineHeight: base.labelLine * f }
      const title = { fontSize: base.title * f, lineHeight: base.titleLine * f }
      const height = rows * (label.lineHeight + title.lineHeight) + (rows - 1) * PARTS_GAP.stacked + 2 * CLOCK_SCRIM_PADDING.vertical
      const lift = bottom + height + BAND_GAP
      if (area.height - captionReserve - lift < MIN_CLOCK_AREA) continue
      return { label, title, stacked, gap: stacked ? PARTS_GAP.stacked : PARTS_GAP.beside, height, bottom, sides, maxWidth, lift }
    }
  }
  return null
}

/**
 * The estimate (textWidth) is for semibold text and may be a little short. With Bold Text in the iOS settings the system
 * font is up to 9 percent wider than it.
 */
const ROOM = { factor: 1.1, points: 4 }

/** The room each part's longer line needs. */
const needs = (parts: readonly Pick<BandPart, 'label' | 'title'>[], place: BandPlace): number[] =>
  parts.map(({ label, title }) => Math.ceil(Math.max(textWidth(label, place.label.fontSize), textWidth(title, place.title.fontSize)) * ROOM.factor) + ROOM.points)

/**
 * The band's distance from the left and right edge: the same on both sides, so that it stands in the middle, unless it
 * is so wide that it would then reach the mute button's corner.
 */
export function bandSides(parts: readonly Pick<BandPart, 'label' | 'title'>[], place: BandPlace): { left: number; right: number } {
  const { left, right } = place.sides
  const even = Math.max(left, right)
  const widths = needs(parts, place)
  const content = place.stacked ? Math.max(...widths) : widths.reduce((sum, w) => sum + w, (parts.length - 1) * place.gap)
  const room = place.maxWidth + left + right - 2 * even - 2 * CLOCK_SCRIM_PADDING.horizontal
  return content <= room ? { left: even, right: even } : { left, right }
}

/**
 * The most each part may take of the band's line. Side by side, a part that needs less than half leaves the rest to the
 * other, and two long ones share it: a long event never pushes dinner out. Where both fit, neither is held to the
 * estimate: each may take all that the other does not need.
 */
export function partWidths(parts: readonly Pick<BandPart, 'label' | 'title'>[], place: BandPlace): number[] {
  const inside = place.maxWidth - 2 * CLOCK_SCRIM_PADDING.horizontal
  if (place.stacked || parts.length < 2) return parts.map(() => inside)
  const room = inside - place.gap
  const [a, b] = needs(parts, place)
  if (a! + b! <= room) return [room - b!, room - a!]
  const half = room / 2
  if (a! <= half) return [a!, room - a!]
  return b! <= half ? [room - b!, b!] : [half, half]
}
