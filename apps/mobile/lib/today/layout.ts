/**
 * The layout of the Today screen as numbers (docs/specs/today-screen.md 3.2, 3.3, 3.6): which form is used, how large
 * everything is, and how much of the agenda fits. Pure. The styles (components/today/styles.ts) and the heights the
 * plan starts from use the same numbers, so what is guessed before the first measurement is what is then measured.
 */
import { MIN_TAP_TARGET } from '../../theme/spacing'
import { MAX_TOTAL_TEXT_SCALE, roomySheet, type Spacing } from '../text-size'
import { fitRows } from './agenda'
import { textLines, textWidth } from './text-width'
import { UNREAD_WORDS } from './words'

/** Wide: the agenda beside the tiles. Medium: above them. Narrow: one page that scrolls, in smaller type. */
export type TodayForm = 'wide' | 'medium' | 'narrow'

/** `width` and `height` are the screen's content (beside the rail, above the tab bar); `factor` is the text's total. */
export function todayForm({ width, height, factor }: { width: number; height: number; factor: number }): TodayForm {
  if (width >= 880 && height >= 600 && factor <= 1.25) return 'wide'
  return width >= 600 && factor <= 1.5 ? 'medium' : 'narrow'
}

/** The text size setting and Dynamic Type together, never past the app's limit. */
export function totalTextFactor(appFactor: number, osScale: number): number {
  return Math.min(MAX_TOTAL_TEXT_SCALE, appFactor * Math.min(osScale, MAX_TOTAL_TEXT_SCALE))
}

/** From here on the clock and the date stop growing: they are large as they are. */
const MAX_CLOCK_FACTOR = 1.25
const MAX_DATE_FACTOR = 1.5
const MAX_AVATAR_FACTOR = 1.5
/** Narrower than this, in points of unscaled text, the time stands above the title instead of beside it. */
const STACK_BELOW = 330
/** Narrower than this no line limit applies either. */
const UNCUT_BELOW = 300
/** The medium form scrolls when the agenda would get less than this. */
export const MIN_AGENDA_HEIGHT = 420
export const MAX_RUNNING = 2
export const MAX_CHIPS = 2
export const MAX_AVATARS = 3
/** Where the page scrolls: at most so many later events, so that the tiles below stay near. */
export const SCROLL_LATER = 3
/** Where the page scrolls: later events and next days together, with tiles below and without. */
export const SCROLL_ROWS = { withTiles: 3, alone: 8 } as const

const WALL = {
  date: 40, clock: 56, chip: 22, chipDetail: 20, label: 24, detail: 24, cardTitle: 40, cardAvatar: 48,
  // The header's forecast, and the countdown tile's title and days.
  weather: 26, weatherIcon: 32, countdownTitle: 22, countdownDays: 24,
  time: 24, title: 28, second: 22, avatar: 36, heading: 22, footer: 22,
  // The tiles: their heading, the dish and its side dishes, the number to buy, a quiet line, a button's word.
  tileLabel: 20, dish: 30, sides: 22, count: 30, message: 24, action: 22,
  // The chore tile: a row's name and count, alone and in two columns.
  choreName: 24, choreCount: 24, chorePair: 18, chorePairCount: 22,
}
const NEAR: typeof WALL = {
  date: 28, clock: 0, chip: 17, chipDetail: 15, label: 17, detail: 17, cardTitle: 28, cardAvatar: 36,
  weather: 17, weatherIcon: 22, countdownTitle: 17, countdownDays: 19,
  time: 17, title: 20, second: 17, avatar: 28, heading: 17, footer: 17,
  tileLabel: 15, dish: 22, sides: 17, count: 22, message: 17, action: 17,
  choreName: 18, choreCount: 18, chorePair: 15, chorePairCount: 18,
}

/** The line height of a font size, both before text scaling. */
export const lineHeight = (fontSize: number): number => Math.round(fontSize * 1.2)

export interface TodayMetrics {
  form: TodayForm
  /** Font sizes before text scaling. */
  size: Omit<typeof WALL, 'avatar' | 'cardAvatar'>
  /** Diameters. They grow with the text, up to MAX_AVATAR_FACTOR, and leave the rest of the row to the title. */
  avatar: number
  cardAvatar: number
  /** What text is multiplied by in the end. */
  factor: number
  /** Font sizes of the header, with their limits already applied. */
  dateSize: number
  /** 0: no clock. */
  clockSize: number
  /** Time above title, and one chip per line. */
  stacked: boolean
  /** No line limits: the page scrolls and the text is as large as it gets. */
  uncut: boolean
  side: number
  top: number
  bottom: number
  headerHeight: number
  /** Between header, chips, cards and list. */
  gap: number
  /** Width of the column with the times. */
  timeColumn: number
  chip: { minHeight: number; paddingVertical: number; paddingHorizontal: number }
  row: { minHeight: number; paddingVertical: number }
  now: { minHeight: number; paddingVertical: number; paddingHorizontal: number }
  card: { paddingTop: number; paddingBottom: number; paddingHorizontal: number }
  calm: { padding: number; gap: number; icon: number }
  day: { marginTop: number; marginBottom: number }
  footerHeight: number
  /**
   * A countdown in its tile: it opens its event, so it is high enough to tap. "Roomy" does not raise it: the tiles'
   * column has no height to spare for that on a 1024 x 768 wall.
   */
  countdownRow: number
  /** Between the agenda and the tiles, and the width of the tiles' column in the wide form. */
  columnGap: number
  tileGap: number
  tileColumn: number
  /** A tile's padding, the space below its heading and the height of its button. */
  tile: { paddingVertical: number; paddingHorizontal: number; gap: number; button: number }
  /** The chore tile: the height of a row, alone and in two columns, and of a bar. */
  chore: { row: number; pairRow: number; bar: number }
}

/** Between the parts of a row: time, bar, title, avatars. Never wider with "roomy", which would cut the title. */
export const ROW_GAP = 12
export const BAR_WIDTH = 6
export const NOW_BORDER = 1
export const CARD_TITLE_GAP = 2
export const CARD_DETAIL_GAP = 4
export const BUTTON_PADDING = 8

export interface MetricsInput {
  width: number
  height: number
  factor: number
  spacing: Spacing
  /** A phone is read from close by in every form. */
  isPad: boolean
  /** Sample times in the chosen format, the widest ones. */
  times: readonly string[]
}

export function todayMetrics({ width, height, factor, spacing, isPad, times }: MetricsInput): TodayMetrics {
  const form = todayForm({ width, height, factor })
  const narrow = form === 'narrow'
  const near = narrow || !isPad
  const size = near ? NEAR : WALL
  // Smaller text (Dynamic Type) makes nothing smaller that is tapped.
  const grow = (points: number) => Math.round(points * Math.max(1, factor))
  const stacked = narrow && width / factor < STACK_BELOW
  const air = roomySheet(
    {
      page: { gap: narrow ? 12 : 8 },
      chip: { minHeight: 44, paddingVertical: 6 },
      row: { minHeight: near ? 52 : 60, paddingVertical: 6 },
      now: { minHeight: near ? 52 : 60, paddingVertical: 6 },
      card: near ? { paddingTop: 12, paddingBottom: 14 } : { paddingTop: 14, paddingBottom: 16 },
      calm: { padding: near ? 16 : 24, gap: 8 },
      day: { marginTop: 6, marginBottom: 2 },
      // Beside the agenda the tiles have the screen's height only, so their padding is smaller there: with four of them,
      // four people and a long dinner the column has to fit a 1024 x 768 wall.
      tile: near
        ? { paddingVertical: 12, paddingHorizontal: 14, gap: 4 }
        : { paddingVertical: form === 'wide' ? 12 : 14, paddingHorizontal: 16, gap: 6 },
      chore: { minHeight: near ? 44 : 48 },
      chorePair: { minHeight: near ? 44 : 52 },
    },
    spacing,
    ['page', 'chip', 'row', 'now', 'card', 'calm', 'day', 'tile', 'chore', 'chorePair']
  )
  const dateSize = size.date * Math.min(factor, MAX_DATE_FACTOR)
  const clockSize = near ? 0 : size.clock * Math.min(factor, MAX_CLOCK_FACTOR)
  return {
    form,
    size,
    avatar: Math.round(size.avatar * Math.min(factor, MAX_AVATAR_FACTOR)),
    cardAvatar: Math.round(size.cardAvatar * Math.min(factor, MAX_AVATAR_FACTOR)),
    factor,
    dateSize,
    clockSize,
    stacked,
    uncut: narrow && (width / factor < UNCUT_BELOW || factor > 1.5),
    side: narrow ? 16 : 24,
    top: 4,
    bottom: 16,
    headerHeight: near ? 44 : Math.max(72, lineHeight(clockSize)),
    gap: air.page.gap,
    timeColumn: Math.ceil(Math.max(...[...times, 'All day'].map((t) => textWidth(t, size.time))) * factor) + 1,
    chip: { minHeight: grow(air.chip.minHeight), paddingVertical: air.chip.paddingVertical, paddingHorizontal: 14 },
    row: { minHeight: grow(air.row.minHeight), paddingVertical: air.row.paddingVertical },
    now: { minHeight: grow(air.now.minHeight), paddingVertical: air.now.paddingVertical, paddingHorizontal: near ? 13 : 14 },
    card: { ...air.card, paddingHorizontal: near ? 16 : 18 },
    calm: { ...air.calm, icon: grow(near ? 32 : 48) },
    day: air.day,
    footerHeight: grow(near ? 44 : 46),
    countdownRow: grow(near ? 44 : 48),
    columnGap: 20,
    tileGap: 12,
    tileColumn: width >= 1200 ? 400 : 332,
    tile: { ...air.tile, button: grow(near ? 44 : 52) },
    chore: { row: grow(air.chore.minHeight), pairRow: grow(air.chorePair.minHeight), bar: near ? 10 : 12 },
  }
}

/** What a unit of the agenda says, as far as its height depends on it. */
export interface EventText {
  title: string
  avatars: number
}

const avatarsWidth = (n: number, size: number) => (n === 0 ? 0 : ROW_GAP + size + (Math.min(n, MAX_AVATARS) - 1) * Math.round((size * 2) / 3))

/** The heights of the agenda's units before they are measured. `width` is the agenda's. */
export function unitHeights(m: TodayMetrics, width: number) {
  const line = (fontSize: number) => lineHeight(fontSize) * m.factor
  const titleWidth = (text: EventText, inset: number) =>
    width - inset - m.timeColumn - ROW_GAP - BAR_WIDTH - ROW_GAP - avatarsWidth(text.avatars, m.avatar)
  const titleLines = (text: EventText, inset: number) => textLines(text.title, m.size.title * m.factor, titleWidth(text, inset), 2)
  const buttonHeight = Math.max(MIN_TAP_TARGET, line(m.size.second) + 2 * BUTTON_PADDING)
  const row = (text: EventText) =>
    Math.max(m.row.minHeight, Math.max(titleLines(text, 0) * line(m.size.title), text.avatars > 0 ? m.avatar : 0) + 2 * m.row.paddingVertical)
  return {
    chips(chips: readonly { title: string; detail: boolean }[]): number {
      const chipWidth = (width - m.gap) / 2 - 2 * m.chip.paddingHorizontal
      const text = chips.slice(0, MAX_CHIPS).map(({ title, detail }) =>
        detail ? line(m.size.chip) + line(m.size.chipDetail) : line(m.size.chip) * textLines(title, m.size.chip * m.factor, chipWidth, 2))
      return Math.max(m.chip.minHeight, Math.max(...text) + 2 * m.chip.paddingVertical)
    },
    running(text: EventText): number {
      const lines = titleLines(text, 0) * line(m.size.title) + line(m.size.second)
      return Math.max(m.now.minHeight, lines + 2 * (m.now.paddingVertical + NOW_BORDER))
    },
    card(text: EventText, detail: boolean): number {
      const inner = width - 2 * m.card.paddingHorizontal
      return (
        m.card.paddingTop + Math.max(line(m.size.label), text.avatars > 0 ? m.cardAvatar : 0) +
        CARD_TITLE_GAP + textLines(text.title, m.size.cardTitle * m.factor, inner, 2) * line(m.size.cardTitle) +
        (detail ? CARD_DETAIL_GAP + line(m.size.detail) : 0) + m.card.paddingBottom
      )
    },
    calm: (): number => 2 * m.calm.padding + m.calm.icon + m.calm.gap + line(m.size.cardTitle),
    /** In place of the large card: that the calendar could not be loaded, and the button below it. */
    unreadCard: (): number =>
      2 * m.calm.padding + textLines(UNREAD_WORDS.all, m.size.title * m.factor, width - 2 * m.calm.padding, 3) * line(m.size.title) +
      m.calm.gap + buttonHeight,
    /** The line that says that some calendars could not be loaded, with its button beside it, or below it when stacked. */
    unreadLine(): number {
      const room = m.stacked ? width : width - ROW_GAP - textWidth('Try again', m.size.second * m.factor)
      const words = textLines(UNREAD_WORDS.some, m.size.second * m.factor, room, 3) * line(m.size.second)
      return m.stacked ? words + buttonHeight : Math.max(words, buttonHeight)
    },
    row,
    /** The first row of a day, with the day's name above it. */
    dayRow: (text: EventText): number => m.day.marginTop + line(m.size.heading) + m.day.marginBottom + row(text),
  }
}

export interface AgendaPlan {
  /** The whole page scrolls. */
  scroll: boolean
  /** Rows of running events shown. */
  running: number
  /** Rows shown of later events and next days together. Where the page scrolls, all of them. */
  rows: number
}

/**
 * How much of the agenda fits in `available` points, above a footer of `footer`. `fixed` is what always shows (chips, the large card and the gaps
 * around them), `running` and `rows` are the heights of the rows, `gap` is what stands above each running row and once
 * above the list. A second running event gives way before the page starts to scroll.
 */
export function planAgenda({ form, available, footer, fixed, running, rows, gap }: {
  form: TodayForm
  available: number
  footer: number
  fixed: number
  running: readonly number[]
  rows: readonly number[]
  gap: number
}): AgendaPlan {
  const upTo = Math.min(MAX_RUNNING, running.length)
  const heightWith = (n: number) => running.slice(0, n).reduce((sum, h) => sum + h + gap, fixed)
  let shown = upTo
  while (shown > 0 && heightWith(shown) > available + 0.5) shown -= 1
  const tooLow = heightWith(shown) > available + 0.5 || (upTo > 0 && shown === 0)
  if (form === 'narrow' || tooLow || (form === 'medium' && available + footer < MIN_AGENDA_HEIGHT)) {
    return { scroll: true, running: upTo, rows: rows.length }
  }
  let bottom = heightWith(shown) + gap
  return { scroll: false, running: shown, rows: fitRows(rows.map((h) => (bottom += h)), available) }
}

/**
 * The room below the header for the tiles beside the agenda, and how much higher they are than it. Then the page
 * scrolls by that, so that no tile is cut.
 */
export function tileColumnRoom(metrics: TodayMetrics, height: number, bottom: number, tilesHeight: number): { room: number; over: number } {
  const room = height - metrics.top - metrics.headerHeight - metrics.gap - bottom
  return { room, over: tilesHeight > room + 0.5 ? tilesHeight - room : 0 }
}

/** The button to More on an iPhone: its word, and its sizes before text scaling. The button is at least 44 high. */
export const MORE_WORD = 'More'
export const MORE_BUTTON = { icon: 22, text: 17, gap: 6, padding: 12 }
/** Between the date and what stands beside it. */
export const HEADER_GAP = 16

/** What the button takes from the date, with the gap before it. */
export const moreButtonRoom = (factor: number): number =>
  HEADER_GAP + 2 * MORE_BUTTON.padding + MORE_BUTTON.gap + (MORE_BUTTON.icon + textWidth(MORE_WORD, MORE_BUTTON.text)) * factor

/** The widest day of the year in the shortest form of the date. */
export const WIDEST_DATE = 'Mon, May 22'

/**
 * Whether the button goes on a line of its own below the date, because beside it not even the shortest form fits. It is
 * decided for the widest day of the year, so that the button does not move from one day to the next.
 */
export const moreBelowDate = ({ factor, dateSize }: Pick<TodayMetrics, 'factor' | 'dateSize'>, width: number): boolean =>
  textWidth(WIDEST_DATE, dateSize) > width - moreButtonRoom(factor)

/** A tile card's edge, a button's side padding and the space beside an icon. */
export const TILE_EDGE = { border: 1, buttonPadding: 20, iconGap: 6 }

/**
 * Whether a button cannot stand beside the lines of its tile, `width` wide, and goes below them. An icon is as wide as
 * its text is high, and stands before it.
 */
export function buttonBelow(
  { factor, size, tile, tileGap }: TodayMetrics,
  width: number,
  lines: readonly { text: string; size: number; icon?: boolean }[],
  button: { text: string; icon?: boolean }
): boolean {
  const widthOf = (text: string, fontSize: number, icon?: boolean) => (textWidth(text, fontSize) + (icon ? fontSize : 0)) * factor + (icon ? TILE_EDGE.iconGap : 0)
  const inner = width - 2 * (tile.paddingHorizontal + TILE_EDGE.border)
  const words = Math.max(...lines.map((l) => widthOf(l.text, l.size, l.icon)))
  return words + tileGap + widthOf(button.text, size.action, button.icon) + 2 * TILE_EDGE.buttonPadding > inner
}

/** Whether buttons cannot stand side by side in their tile, `width` wide, and go one below the other. */
export function buttonsStacked({ factor, size, tile, tileGap }: TodayMetrics, width: number, texts: readonly string[]): boolean {
  const inner = width - 2 * (tile.paddingHorizontal + TILE_EDGE.border)
  const needed = texts.reduce((sum, text) => sum + textWidth(text, size.action) * factor + 2 * TILE_EDGE.buttonPadding, 0)
  return needed + (texts.length - 1) * tileGap > inner
}
