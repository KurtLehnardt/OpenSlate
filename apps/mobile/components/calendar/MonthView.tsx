import React, { memo, useEffect, useMemo, useCallback, useRef, useState } from 'react'
import {
  View,
  TouchableOpacity,
  StyleSheet,
  Animated,
  ScrollView,
  useWindowDimensions,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useAppTheme, readableOnLoose, type Palette } from '../../theme'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useReduceMotion } from '../../hooks/useReduceMotion'
import { usePeriodSwipe } from '../../hooks/usePeriodSwipe'
import { PERIOD_ACTIONS } from '../../lib/calendar-swipe'
import { usePaneWidth } from '../layout/PaneWidthContext'
import { useTextSize } from '../ui/Text'
import {
  calendarFontSize,
  CHIP_CELL_FOOTER_HEIGHT,
  CHIP_CELL_HEADER_HEIGHT,
  CHIP_HEIGHT,
  DAY_NUMBER_LINE,
  dayColumnWidth,
  FLOATING_BUTTON_CLEARANCE,
  MAX_CELL_EVENTS,
  monthCellEvents,
  monthCellMode,
  monthFitRows,
  monthRowHeight,
  monthRowMinHeight,
  toHouseholdDate as toHouseholdDateIn,
} from '../../lib/calendar-layout'
import { resolveEventColor } from '../../lib/event-colors'
import { CALENDAR_WEEK_START, isWeekend, orderedWeekdays, weekColumn, type WeekStartDay } from '../../lib/calendar-display'
import { usePastEvents } from '../../hooks/usePastEvents'
import { useTodayKey } from '../../hooks/useTodayKey'
import { dimmedColors } from '../../theme/dim'
import { calTrace, monthToken, watchJsStalls } from '../../lib/calendar-trace'

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** Horizontal padding of the grid (8pt each side). */
const GRID_PADDING = 16

/**
 * Multi-day bar geometry. Bars stack in lanes so they never overlap. Bars are
 * taller at medium and expanded so their 11pt titles fit.
 */
const BAR_HEIGHT = 14
const BAR_HEIGHT_LARGE = 16
const BAR_GAP = 2
const BAR_TOP_OFFSET = 22
const MAX_BAR_LANES = 2
const DOT_SIZE = 5
/** Room to scroll the last row clear of the floating Today and + buttons. */
const GRID_SCROLL_CONTENT = { paddingBottom: FLOATING_BUTTON_CLEARANCE }

/** A second tap on the same day within this opens it (#480). */
export const DOUBLE_TAP_MS = 350
/** VoiceOver's way to open a day: its own double tap is the plain tap, which selects. */
const DAY_ACTIONS = [{ name: 'openDay', label: 'Open day' }]

interface CalendarEvent {
  id: string
  title: string
  start_time: string
  end_time?: string
  all_day?: boolean
  color_override?: string
  members?: { name: string; color: string } | null
  isSynced?: boolean
  /** The device calendar an external event comes from, named in its VoiceOver label. */
  sourceName?: string
  /** A repeating meal's category swatch key, resolved with the theme (getEventColor). */
  swatch?: string | null
}

interface MonthViewProps {
  events: CalendarEvent[]
  selectedDate: Date
  onSelectDate: (date: Date) => void
  /** A day tapped twice, or VoiceOver's "Open day". */
  onOpenDay?: (date: Date) => void
  onQuickCreate: (date: Date) => void
  onSelectEvent?: (event: CalendarEvent) => void
  householdTimezone?: string
  currentMonth: Date
  onMonthChange: (date: Date) => void
  /** The first column of the grid. */
  weekStart?: WeekStartDay
  /** Draw events that have ended fainter. */
  dimPast?: boolean
  shadeWeekends?: boolean
}

interface Cell {
  day: number | null
  date: Date | null
}

/** A multi-day event clipped to one week row, placed in a non-overlapping lane. */
interface RowBar {
  event: CalendarEvent
  startCol: number
  span: number
  lane: number
  continuesBefore: boolean
  continuesAfter: boolean
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function formatMonthYear(date: Date): string {
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]
  return `${months[date.getMonth()]} ${date.getFullYear()}`
}

function formatDateLabel(date: Date, eventCount: number): string {
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]
  const suffix = eventCount === 1 ? 'event' : 'events'
  return `${months[date.getMonth()]} ${date.getDate()}, ${eventCount} ${suffix}`
}

/** The event's colour; a repeating meal's swatch key is resolved in the current theme's `palette`. */
function getEventColor(event: CalendarEvent, fallback: string, palette: Palette): string {
  return resolveEventColor(event, fallback, palette)
}

function MonthView({
  events,
  selectedDate,
  onSelectDate,
  onOpenDay,
  onQuickCreate,
  onSelectEvent,
  householdTimezone,
  currentMonth,
  onMonthChange,
  weekStart = CALENDAR_WEEK_START,
  dimPast = false,
  shadeWeekends = false,
}: MonthViewProps) {
  // Measured container width, so the grid stays correct inside a pane. Until
  // the first layout, seed from the pane width (or the window outside a pane).
  const paneWidth = usePaneWidth()
  const { width: windowWidth } = useWindowDimensions()
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null)
  const onContainerLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width
    setMeasuredWidth((prev) => (prev === w ? prev : w))
  }, [])
  const containerWidth = measuredWidth ?? paneWidth ?? windowWidth
  const { breakpoint: bp } = useBreakpoint()
  const isLarge = bp !== 'compact'
  const [gridHeight, setGridHeight] = useState(0)
  const onGridLayout = useCallback((e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height
    setGridHeight((prev) => (prev === h ? prev : h))
  }, [])
  const { accent, colors } = useAppTheme()
  const styles = useMemo(() => makeStyles(colors), [colors])
  const isPast = usePastEvents(events, householdTimezone, dimPast)
  const weekdays = orderedWeekdays(weekStart)

  /** An event's fill and the text on it, fainter once it is past. */
  const eventColors = (event: CalendarEvent) => {
    const color = getEventColor(event, accent, colors)
    return isPast(event) ? dimmedColors(color, colors) : { fill: color, text: readableOnLoose(color) }
  }

  const year = currentMonth.getFullYear()
  const month = currentMonth.getMonth()

  /**
   * Re-express a UTC instant as wall-clock time in the household's timezone.
   *
   * Without this, two members in different zones disagree about which calendar
   * day an event lands on: an 8 PM Pacific event is already "tomorrow" for a
   * member whose device is in London. The returned Date carries the household's
   * wall-clock fields in local slots, so it can be compared against the
   * device-local midnights used to build the grid.
   */
  const toHouseholdDate = useCallback(
    (iso: string): Date => toHouseholdDateIn(iso, householdTimezone),
    [householdTimezone]
  )

  // Read again after each household midnight: the grid stays open on a wall for days.
  const todayKey = useTodayKey(householdTimezone)
  const today = useMemo(
    () => toHouseholdDate(new Date().toISOString()),
    [toHouseholdDate, todayKey]
  )

  const reduceMotion = useReduceMotion()
  const monthKey = `${year}-${month}`
  /**
   * The grid's slide: a native-driven translateX. Every slide that finishes gets a new value and a new
   * Animated.View (keyed by `gen` below), and nothing ever resets a value that slid. React Native copies the
   * native position back into the JS value after an animation ends: after the start() callback for a slide
   * that finishes (Animation.js __startAnimationIfNative), and as a later task for one stopped part-way by the
   * next tap or swipe. A grid reset with setValue(0) lost to that copy, and the next render put it one width
   * (or part of one) off screen, blank until a view switch remounted it. Those copies now land in a value that
   * nothing renders any more.
   */
  const [slide, setSlide] = useState(() => ({ gen: 0, value: new Animated.Value(0) }))
  /** The month the last tap or swipe asked for, until it is on screen, so quick taps add up (two taps, two months). */
  const target = useRef<Date | null>(null)
  /** Slides started and not ended yet. */
  const sliding = useRef(0)
  /** A finished slide asked for its month, which is not on screen yet (the grid is about to be replaced). */
  const changing = useRef(false)
  useEffect(() => {
    changing.current = false
    if (sliding.current === 0) target.current = null
  }, [monthKey, slide.gen])
  /** The day last tapped once, and when. */
  const lastTap = useRef<{ day: number; at: number } | null>(null)
  /** One tap selects at once; a second on the same day, soon after, also opens it. */
  const pressDay = (date: Date, event?: GestureResponderEvent) => {
    // The touch's own time, so a busy app does not turn a double tap into two slow ones.
    const at = event?.nativeEvent?.timestamp ?? performance.now()
    const last = lastTap.current
    const again = last?.day === date.getTime() && at - last.at <= DOUBLE_TAP_MS
    lastTap.current = again ? null : { day: date.getTime(), at }
    onSelectDate(date)
    if (again) onOpenDay?.(date)
  }
  /** When the last month change was asked for (calendar trace). */
  const tapAt = useRef(0)
  const navigateMonth = useCallback(
    (delta: number) => {
      lastTap.current = null
      const from = target.current ?? new Date(year, month, 1)
      const next = new Date(from.getFullYear(), from.getMonth() + delta, 1)
      target.current = next
      tapAt.current = calTrace('month.tap', { from: monthToken(from.getFullYear(), from.getMonth()), delta, slide: !reduceMotion })
      watchJsStalls()
      // Reduce Motion: change the month at once instead of sliding the grid. Likewise while a finished slide's
      // month is still on its way to the screen: that grid is about to be replaced, so there is nothing to slide.
      if (reduceMotion || changing.current) {
        onMonthChange(next)
        return
      }
      const direction = delta > 0 ? -containerWidth : containerWidth
      sliding.current += 1
      Animated.timing(slide.value, {
        toValue: direction,
        duration: 200,
        useNativeDriver: true,
      }).start(({ finished }) => {
        sliding.current -= 1
        calTrace('month.slide-end', { finished, sinceTapMs: Date.now() - tapAt.current })
        // Stopped part-way: by the next tap or swipe, whose slide goes on to the month after this one, or by the
        // month view going away (the value is detached). Either way the month does not change here.
        if (!finished) return
        changing.current = true
        setSlide((s) => ({ gen: s.gen + 1, value: new Animated.Value(0) }))
        onMonthChange(next)
      })
    },
    [year, month, onMonthChange, slide.value, containerWidth, reduceMotion]
  )

  const swipe = usePeriodSwipe(navigateMonth)

  // The layout passes below, timed for the calendar trace (a memo that did not re-run costs nothing).
  const layoutStart = Date.now()

  /** Events with household-local start/end resolved once. */
  const resolved = useMemo(
    () =>
      events.map((event) => {
        const start = toHouseholdDate(event.start_time)
        const end = event.end_time ? toHouseholdDate(event.end_time) : start
        return {
          event,
          start,
          end: end < start ? start : end,
          isMultiDay: !!event.end_time && !isSameDay(start, end),
        }
      }),
    [events, toHouseholdDate]
  )

  // Build events-by-date lookup
  const eventsByDate = useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {}
    const daysInMonth = getDaysInMonth(year, month)
    for (let d = 1; d <= daysInMonth; d++) {
      const dayStart = new Date(year, month, d)
      const dayEnd = new Date(year, month, d, 23, 59, 59)
      map[`${year}-${month}-${d}`] = resolved
        .filter((r) => r.start <= dayEnd && r.end >= dayStart)
        .map((r) => r.event)
    }
    return map
  }, [resolved, year, month])

  const singleDayByDate = useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {}
    const daysInMonth = getDaysInMonth(year, month)
    for (let d = 1; d <= daysInMonth; d++) {
      const dayStart = new Date(year, month, d)
      const dayEnd = new Date(year, month, d, 23, 59, 59)
      map[`${year}-${month}-${d}`] = resolved
        .filter((r) => !r.isMultiDay && r.start <= dayEnd && r.end >= dayStart)
        .map((r) => r.event)
    }
    return map
  }, [resolved, year, month])

  // Build grid rows
  const rows = useMemo(() => {
    const daysInMonth = getDaysInMonth(year, month)
    const firstDay = weekColumn(new Date(year, month, 1).getDay(), weekStart)
    const cells: Cell[] = []

    // Leading blanks
    for (let i = 0; i < firstDay; i++) {
      cells.push({ day: null, date: null })
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d, date: new Date(year, month, d) })
    }
    // Trailing blanks
    while (cells.length % 7 !== 0) {
      cells.push({ day: null, date: null })
    }

    const result: Cell[][] = []
    for (let i = 0; i < cells.length; i += 7) {
      result.push(cells.slice(i, i + 7))
    }
    return result
  }, [year, month, weekStart])

  /**
   * Lay out multi-day bars per week row.
   *
   * Two things the old version got wrong: every bar was absolutely positioned
   * with no `top`, so overlapping bars rendered exactly on top of one another;
   * and a bar was only emitted on the event's true start day, so an event
   * crossing a week boundary vanished from the second week. Here each row gets
   * its own clipped segment, and segments are packed into lanes so they stack.
   */
  const barsByRow = useMemo(() => {
    const multiDay = resolved.filter((r) => r.isMultiDay)

    return rows.map((row) => {
      const firstCell = row.find((c) => c.date)
      const lastCell = [...row].reverse().find((c) => c.date)
      if (!firstCell?.date || !lastCell?.date) return [] as RowBar[]

      const rowStart = new Date(
        firstCell.date.getFullYear(),
        firstCell.date.getMonth(),
        firstCell.date.getDate()
      )
      const rowEnd = new Date(
        lastCell.date.getFullYear(),
        lastCell.date.getMonth(),
        lastCell.date.getDate(),
        23, 59, 59
      )

      const segments: Omit<RowBar, 'lane'>[] = []

      for (const { event, start, end } of multiDay) {
        if (start > rowEnd || end < rowStart) continue

        // Clip the event to this row, then translate to column indices.
        let startCol = -1
        let endCol = -1
        row.forEach((cell, col) => {
          if (!cell.date) return
          const cellStart = new Date(
            cell.date.getFullYear(),
            cell.date.getMonth(),
            cell.date.getDate()
          )
          const cellEnd = new Date(
            cell.date.getFullYear(),
            cell.date.getMonth(),
            cell.date.getDate(),
            23, 59, 59
          )
          if (start <= cellEnd && end >= cellStart) {
            if (startCol === -1) startCol = col
            endCol = col
          }
        })
        if (startCol === -1) continue

        segments.push({
          event,
          startCol,
          span: endCol - startCol + 1,
          continuesBefore: start < rowStart,
          continuesAfter: end > rowEnd,
        })
      }

      // Longest-first within a start column keeps the layout stable.
      segments.sort((a, b) => a.startCol - b.startCol || b.span - a.span)

      const laneFreeFrom: number[] = []
      const placed: RowBar[] = []
      for (const seg of segments) {
        let lane = 0
        while (lane < laneFreeFrom.length && laneFreeFrom[lane] > seg.startCol) lane++
        if (lane >= MAX_BAR_LANES) continue // overflow is surfaced by the "+N" dot count
        laneFreeFrom[lane] = seg.startCol + seg.span
        placed.push({ ...seg, lane })
      }
      return placed
    })
  }, [resolved, rows])

  /** Tallest lane stack in the month — drives how much headroom cells reserve. */
  const laneCount = useMemo(() => {
    let max = 0
    for (const bars of barsByRow) {
      for (const bar of bars) max = Math.max(max, bar.lane + 1)
    }
    return max
  }, [barsByRow])
  const layoutMs = Date.now() - layoutStart

  // After each commit of the grid (it is memoized, so only when what it draws changed): what it drew and how long the layout took.
  useEffect(() => {
    calTrace('month.commit', {
      month: monthToken(year, month),
      events: events.length,
      layoutMs,
      sinceTapMs: tapAt.current ? Date.now() - tapAt.current : undefined,
    })
  })

  // A larger text size (#255): cells keep their share of the screen, so fewer events fit in each.
  const { box, boxScale } = useTextSize()
  const larger = boxScale > 1
  const barHeight = box(isLarge ? BAR_HEIGHT_LARGE : BAR_HEIGHT)
  const barLaneHeight = barHeight + BAR_GAP
  const cellWidth = dayColumnWidth(containerWidth, GRID_PADDING)
  const cellMode = monthCellMode(cellWidth)
  // The grid ends above the floating Today and + buttons at every width. At
  // medium and expanded the rows share that height; phones keep the compact
  // fixed height while their weeks fit in it.
  const gridBottomInset = FLOATING_BUTTON_CLEARANCE
  const roomForRows = gridHeight - gridBottomInset
  const fixedRowHeight = monthRowMinHeight(cellMode, laneCount * barLaneHeight)
  // A phone whose weeks would reach under the buttons shares the room instead, so fewer events fit in a cell.
  // Where even that is too little (a small phone), the grid scrolls.
  const squeezed = !isLarge && gridHeight > 0 && rows.length * fixedRowHeight > roomForRows
  const fitted = larger || squeezed
  const parts = {
    header: box(CHIP_CELL_HEADER_HEIGHT),
    lane: barLaneHeight,
    item: cellMode === 'chips' ? box(CHIP_HEIGHT) + BAR_GAP : box(DOT_SIZE) + BAR_GAP,
    footer: box(CHIP_CELL_FOOTER_HEIGHT),
  }
  const fit = fitted
    ? monthFitRows(roomForRows, rows.length, parts, laneCount, cellMode === 'chips', isLarge || !larger)
    : { rowHeight: monthRowHeight(roomForRows, rows.length, fixedRowHeight, isLarge), lanes: laneCount }
  const { rowHeight } = fit
  const barAreaHeight = fit.lanes * barLaneHeight
  const smallFont = calendarFontSize(9, bp)
  // The bars start under the day number, which is taller with larger text.
  const barTop = larger ? box(DAY_NUMBER_LINE) + 5 : BAR_TOP_OFFSET

  return (
    <View style={styles.container} onLayout={onContainerLayout}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigateMonth(-1)}
          style={styles.navButton}
          accessibilityLabel="Previous month"
          accessibilityRole="button"
        >
          <Ionicons name="chevron-back" size={22} color={accent} />
        </TouchableOpacity>
        <Text
          style={[styles.monthTitle, larger && styles.shrink]}
          accessible
          accessibilityRole="header"
          accessibilityActions={PERIOD_ACTIONS.map((a) => ({ ...a }))}
          onAccessibilityAction={swipe.accessibilityAction}
        >
          {formatMonthYear(currentMonth)}
        </Text>
        <TouchableOpacity
          onPress={() => navigateMonth(1)}
          style={styles.navButton}
          accessibilityLabel="Next month"
          accessibilityRole="button"
        >
          <Ionicons name="chevron-forward" size={22} color={accent} />
        </TouchableOpacity>
      </View>

      {/* Day headers */}
      <View style={styles.dayHeaders}>
        {weekdays.map((weekday) => (
          <View key={weekday} style={[styles.dayHeaderCell, shadeWeekends && isWeekend(weekday) && styles.weekend]}>
            <Text style={styles.dayHeaderText}>{DAY_NAMES[weekday]}</Text>
          </View>
        ))}
      </View>

      {/* Calendar grid */}
      <View
        style={[styles.gridArea, isLarge && !fitted && { paddingBottom: gridBottomInset }]}
        onLayout={onGridLayout}
      >
      <GridScroll always={!isLarge} scrolls={fitted}>
      <Animated.View
        key={slide.gen}
        {...swipe.panHandlers}
        style={{ transform: [{ translateX: slide.value }] }}
      >
        {rows.map((row, rowIndex) => {
          // Where the rows are fitted, a week keeps room for its own bars only, so a week without any shows more events.
          const rowBarArea = fitted
            ? Math.min(fit.lanes, barsByRow[rowIndex].reduce((n, bar) => Math.max(n, bar.lane + 1), 0)) * barLaneHeight
            : barAreaHeight
          return (
          <View key={rowIndex} style={styles.weekRow}>
            {/* Multi-day bars, one lane per overlapping event */}
            {rowBarArea > 0 && (
              <View
                style={[styles.multiDayBarContainer, { top: barTop, height: rowBarArea }]}
                pointerEvents="box-none"
              >
                {barsByRow[rowIndex].filter((bar) => bar.lane < fit.lanes).map((bar) => (
                  <TouchableOpacity
                    key={`bar-${bar.event.id}-${rowIndex}-${bar.startCol}`}
                    style={[
                      styles.multiDayBar,
                      {
                        top: bar.lane * barLaneHeight,
                        height: barHeight,
                        left: bar.startCol * cellWidth + 2,
                        width: Math.max(0, bar.span * cellWidth - 4),
                        backgroundColor: eventColors(bar.event).fill,
                      },
                      bar.continuesBefore && styles.barContinuesBefore,
                      bar.continuesAfter && styles.barContinuesAfter,
                    ]}
                    onPress={() => {
                      lastTap.current = null
                      onSelectEvent?.(bar.event)
                    }}
                    disabled={!onSelectEvent}
                    accessibilityRole="button"
                    accessibilityLabel={`${bar.event.title}, multi-day event${bar.event.sourceName ? `, ${bar.event.sourceName}` : ''}${
                      bar.continuesBefore ? ', continued from previous week' : ''
                    }${bar.continuesAfter ? ', continues next week' : ''}`}
                  >
                    <Text
                      style={[
                        styles.multiDayBarText,
                        { fontSize: smallFont, color: eventColors(bar.event).text },
                      ]}
                      numberOfLines={1}
                    >
                      {bar.continuesBefore ? `… ${bar.event.title}` : bar.event.title}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {row.map((cell, colIndex) => {
              const shaded = shadeWeekends && isWeekend(weekdays[colIndex])
              if (!cell.date || cell.day === null) {
                return (
                  <View
                    key={colIndex}
                    style={[styles.dayCell, { minHeight: rowHeight }, shaded && styles.weekend]}
                  />
                )
              }

              const key = `${year}-${month}-${cell.day}`
              const dayEvents = eventsByDate[key] || []
              const singleDayEvents = singleDayByDate[key] || []
              const isToday = isSameDay(cell.date, today)
              const isSelected = isSameDay(cell.date, selectedDate)
              const eventCount = dayEvents.length
              let shownEvents = singleDayEvents.slice(0, MAX_CELL_EVENTS)
              let moreCount = Math.max(0, eventCount - MAX_CELL_EVENTS)
              if (fitted) {
                const bars = barsByRow[rowIndex].filter(
                  (bar) => bar.lane < fit.lanes && colIndex >= bar.startCol && colIndex < bar.startCol + bar.span
                ).length
                const cellEvents = monthCellEvents(
                  rowHeight - parts.header - rowBarArea,
                  parts,
                  cellMode === 'chips',
                  singleDayEvents.length,
                  eventCount - singleDayEvents.length - bars
                )
                shownEvents = singleDayEvents.slice(0, cellEvents.shown)
                moreCount = cellEvents.more
              }

              return (
                <TouchableOpacity
                  key={colIndex}
                  style={[
                    styles.dayCell,
                    { minHeight: rowHeight },
                    shaded && styles.weekend,
                    isToday && [styles.roundedCell, { backgroundColor: colors.primaryLight }],
                    isSelected && [styles.roundedCell, { backgroundColor: colors.primarySelected }],
                    // The selected fill is close to the weekend shade in some themes, so with it that day has a ring too.
                    isSelected && shadeWeekends && styles.selectedRing,
                    // The weekend shade is today's own fill in some themes, so with it today also has a ring.
                    isToday && shadeWeekends && styles.todayRing,
                  ]}
                  onPress={(e) => pressDay(cell.date!, e)}
                  onLongPress={() => {
                    lastTap.current = null
                    onQuickCreate(cell.date!)
                  }}
                  accessibilityActions={DAY_ACTIONS}
                  onAccessibilityAction={(e) => {
                    if (e.nativeEvent.actionName === 'openDay') onOpenDay?.(cell.date!)
                  }}
                  accessibilityLabel={formatDateLabel(cell.date, eventCount)}
                  accessibilityRole="button"
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.dayNumber,
                      larger && { lineHeight: DAY_NUMBER_LINE },
                      isToday && { color: accent, fontWeight: '700' },
                      isSelected && { color: accent, fontWeight: '700' },
                    ]}
                  >
                    {cell.day}
                  </Text>
                  {/* Push dots / chips clear of the bar lanes above them */}
                  {cellMode === 'chips' ? (
                    <View style={[styles.chipContainer, { marginTop: 2 + rowBarArea }]}>
                      {shownEvents.map((event) => {
                        const { fill, text } = eventColors(event)
                        return (
                          <View key={event.id} style={[styles.titleChip, { height: box(CHIP_HEIGHT), backgroundColor: fill }]}>
                            <Text style={[styles.titleChipText, { color: text }]} numberOfLines={1}>
                              {event.title}
                            </Text>
                          </View>
                        )
                      })}
                    </View>
                  ) : (
                    <View style={[styles.dotContainer, { marginTop: 2 + rowBarArea }]}>
                      {shownEvents.map((event) => (
                        <View
                          key={event.id}
                          // A past event's dot is a ring: faded, so small a mark would vanish on a filled cell.
                          style={[
                            styles.eventDot,
                            larger && { width: box(DOT_SIZE), height: box(DOT_SIZE), borderRadius: box(DOT_SIZE) / 2 },
                            isPast(event)
                              ? [styles.pastDot, { borderColor: getEventColor(event, accent, colors) }]
                              : { backgroundColor: getEventColor(event, accent, colors) },
                          ]}
                        />
                      ))}
                    </View>
                  )}
                  {moreCount > 0 && (
                    <Text style={[styles.moreText, { fontSize: smallFont }, shaded && styles.moreTextShaded]}>
                      +{moreCount}
                    </Text>
                  )}
                </TouchableOpacity>
              )
            })}
          </View>
          )
        })}
      </Animated.View>
      </GridScroll>
      </View>
    </View>
  )
}

/**
 * With larger text, or on a small phone, a month may be taller than the room
 * above the floating buttons (six rows with bars): it then scrolls, clear of the
 * buttons, instead of being cut.
 *
 * A phone (`always`) has the ScrollView at all times and only switches its scrolling: events that arrive can change
 * what fits, and a wrapper that came or went then would draw the grid anew and drop a swipe under way. Wider screens
 * have it only while they scroll.
 */
function GridScroll({ always, scrolls, children }: { always: boolean; scrolls: boolean; children: React.ReactNode }) {
  if (!always && !scrolls) return <>{children}</>
  return (
    <ScrollView contentContainerStyle={GRID_SCROLL_CONTENT} scrollEnabled={scrolls} alwaysBounceVertical={false}>
      {children}
    </ScrollView>
  )
}

/**
 * Memoized: the Calendar screen re-renders for things the grid does not show
 * (weather, layout, the pull spinner, each query's fetch state), and every prop
 * here is a memoized value or a stable callback, so the grid re-renders only
 * when what it draws changes.
 */
export default memo(MonthView)

const makeStyles = (colors: Palette) => StyleSheet.create({
  // A long title wraps rather than pushing the next arrow off the screen.
  shrink: {
    flexShrink: 1,
    textAlign: 'center',
  },
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  navButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  dayHeaders: {
    flexDirection: 'row',
    paddingHorizontal: 8,
  },
  dayHeaderCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 4,
  },
  dayHeaderText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  gridArea: {
    flex: 1,
  },
  weekRow: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    position: 'relative',
  },
  multiDayBarContainer: {
    position: 'absolute',
    left: 8,
    right: 8,
    zIndex: 1,
  },
  multiDayBar: {
    position: 'absolute',
    borderRadius: 3,
    paddingHorizontal: 4,
    justifyContent: 'center',
  },
  barContinuesBefore: {
    borderTopLeftRadius: 0,
    borderBottomLeftRadius: 0,
  },
  barContinuesAfter: {
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
  },
  multiDayBarText: {
    fontSize: 9,
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    paddingTop: 4,
    paddingBottom: 2,
  },
  roundedCell: {
    borderRadius: 8,
  },
  weekend: {
    backgroundColor: colors.surfaceSecondary,
  },
  pastDot: {
    borderWidth: 1,
  },
  selectedRing: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.textTertiary,
    paddingTop: 3,
    paddingBottom: 1,
  },
  // The border takes the cell's own padding, so the day number does not move.
  todayRing: {
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.primary,
    paddingTop: 2,
    paddingBottom: 0,
  },
  // Tertiary text is under 4.5:1 on the muted surface.
  moreTextShaded: {
    color: colors.textSecondary,
  },
  dayNumber: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.textPrimary,
  },
  dotContainer: {
    flexDirection: 'row',
    gap: 2,
  },
  chipContainer: {
    alignSelf: 'stretch',
    paddingHorizontal: 3,
    gap: 2,
  },
  titleChip: {
    borderRadius: 3,
    paddingHorizontal: 4,
    justifyContent: 'center',
  },
  titleChipText: {
    fontSize: 11,
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  eventDot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: 2.5,
  },
  moreText: {
    fontSize: 9,
    color: colors.textTertiary,
    marginTop: 1,
  },
})
