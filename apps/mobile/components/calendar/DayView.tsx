import React, { useMemo, useCallback, useRef, useEffect, useState } from 'react'
import {
  View,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useAppTheme, readableOnLoose, withAlpha, type Palette } from '../../theme'
import { useTextSize } from '../ui/Text'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useLayoutWidth } from '../../hooks/useLayoutWidth'
import { calendarFontSize, dayColumnWidth } from '../../lib/calendar-layout'
import { useTimeFormat } from '../../hooks/useTimeFormat'
import { usePeriodSwipe } from '../../hooks/usePeriodSwipe'
import { PERIOD_ACTIONS } from '../../lib/calendar-swipe'
import { resolveEventColor } from '../../lib/event-colors'
import { isWeekend } from '../../lib/calendar-display'
import { usePastEvents } from '../../hooks/usePastEvents'
import { dimmedColors } from '../../theme/dim'
import { shadedLine } from '../../theme/weekend'

const HOUR_HEIGHT = 60
const TIME_GUTTER_WIDTH = 56
const MINUTES_PER_DAY = 24 * 60
const MIN_BLOCK_HEIGHT = 24
const CHIP_HIT_SLOP = { top: 10, bottom: 10, left: 6, right: 6 }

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

interface DayViewProps {
  events: CalendarEvent[]
  selectedDate: Date
  onSelectEvent: (event: CalendarEvent) => void
  onCreateAtTime: (date: Date, hour: number, minute: number) => void
  onDayChange: (date: Date) => void
  /** Draw events that have ended fainter. */
  dimPast?: boolean
  shadeWeekends?: boolean
  householdTimezone?: string
}

/** An event clipped to the rendered day. See WeekView for the same shape. */
interface DaySegment {
  event: CalendarEvent
  top: number
  height: number
  continuesBefore: boolean
  continuesAfter: boolean
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/** The event's colour; a repeating meal's swatch key is resolved in the current theme's `palette`. */
function getEventColor(event: CalendarEvent, fallback: string, palette: Palette): string {
  return resolveEventColor(event, fallback, palette)
}

function formatDayHeader(date: Date): string {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]
  return `${days[date.getDay()]}, ${months[date.getMonth()]} ${date.getDate()}`
}

/** Resolve an event's end. Falls back to +1h, and never lets end precede start. */
function resolveEnd(event: CalendarEvent, start: Date): Date {
  const end = event.end_time ? new Date(event.end_time) : new Date(start.getTime() + 3600000)
  if (Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
    return new Date(start.getTime() + 3600000)
  }
  return end
}

function computeOverlapLayout(
  items: DaySegment[]
): Array<DaySegment & { col: number; totalCols: number }> {
  if (items.length === 0) return []
  const sorted = [...items].sort((a, b) => a.top - b.top)
  const result: Array<DaySegment & { col: number; totalCols: number }> = []

  const groups: Array<typeof sorted> = []
  let currentGroup = [sorted[0]]

  for (let i = 1; i < sorted.length; i++) {
    const last = currentGroup[currentGroup.length - 1]
    if (sorted[i].top < last.top + last.height) {
      currentGroup.push(sorted[i])
    } else {
      groups.push(currentGroup)
      currentGroup = [sorted[i]]
    }
  }
  groups.push(currentGroup)

  for (const group of groups) {
    const totalCols = group.length
    group.forEach((item, col) => {
      result.push({ ...item, col, totalCols })
    })
  }
  return result
}

export default function DayView({
  events,
  selectedDate,
  onSelectEvent,
  onCreateAtTime,
  onDayChange,
  dimPast = false,
  shadeWeekends = false,
  householdTimezone,
}: DayViewProps) {
  // Measured container width, so blocks stay correct inside a pane.
  const [containerWidth, onContainerLayout] = useLayoutWidth()
  const { breakpoint: bp } = useBreakpoint()
  const { accent, colors } = useAppTheme()
  const timeFmt = useTimeFormat()
  // A larger text size (#255) makes the hours taller and the gutter wider, so a block still holds its lines.
  const { box, boxScale, roomy } = useTextSize()
  const hourHeight = box(HOUR_HEIGHT)
  const gutterWidth = box(TIME_GUTTER_WIDTH)
  const totalHeight = hourHeight * 24
  const minBlockHeight = box(MIN_BLOCK_HEIGHT)
  const styles = useMemo(() => roomy(makeStyles(colors, box), ['allDayChip', 'allDaySection']), [colors, box, roomy])
  const isPast = usePastEvents(events, householdTimezone, dimPast)
  const shaded = shadeWeekends && isWeekend(selectedDate.getDay())

  /** An event's fill and the text on it, fainter once it is past. */
  const eventColors = (event: CalendarEvent) => {
    const color = getEventColor(event, accent, colors)
    return isPast(event)
      ? { ...dimmedColors(color, colors), past: true }
      : { fill: color, text: readableOnLoose(color), past: false }
  }
  const eventAreaWidth = useMemo(
    () => dayColumnWidth(containerWidth, gutterWidth + 16, 1),
    [containerWidth, gutterWidth]
  )
  const memberFont = calendarFontSize(10, bp)
  const scrollRef = useRef<ScrollView>(null)
  const [currentTime, setCurrentTime] = useState(new Date())

  useEffect(() => {
    const now = new Date()
    const scrollY = Math.max(0, now.getHours() * hourHeight - 100)
    const timer = setTimeout(() => {
      // Gone after unmount, and a test renderer's stand-in may not implement scrollTo.
      const view = scrollRef.current
      if (typeof view?.scrollTo === 'function') view.scrollTo({ y: scrollY, animated: false })
    }, 100)
    return () => clearTimeout(timer)
  }, [hourHeight])

  useEffect(() => {
    const interval = setInterval(() => setCurrentTime(new Date()), 60000)
    return () => clearInterval(interval)
  }, [])

  const navigateDay = useCallback(
    (delta: number) => {
      const newDate = new Date(selectedDate)
      newDate.setDate(newDate.getDate() + delta)
      onDayChange(newDate)
    },
    [selectedDate, onDayChange]
  )

  const swipe = usePeriodSwipe(navigateDay)

  /**
   * Split events into all-day chips and timed segments clipped to this day.
   *
   * Clipping before measuring is what keeps an overnight event honest: a
   * 23:00 -> 01:00 event measured from its own start hour would yield
   * `endMinutes - startMinutes = 60 - 1380 = -1320`, which the old
   * `Math.max(..., 24)` silently turned into a 24px sliver. Measured from the
   * rendered day's midnight it is a real 23:00-24:00 block on the start day and
   * a real 00:00-01:00 block on the next.
   */
  const { allDayEvents, layoutEvents } = useMemo(() => {
    const dayStart = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate()
    )
    // Exclusive: an event ending exactly at midnight belongs to the day ending.
    const dayEnd = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate() + 1
    )

    const allDay: CalendarEvent[] = []
    const segments: DaySegment[] = []

    for (const event of events) {
      const start = new Date(event.start_time)
      if (Number.isNaN(start.getTime())) continue

      if (event.all_day) {
        const allDayEnd = event.end_time ? new Date(event.end_time) : start
        if (start < dayEnd && allDayEnd >= dayStart) allDay.push(event)
        continue
      }

      const end = resolveEnd(event, start)
      if (!(start < dayEnd && end > dayStart)) continue

      const segStart = start > dayStart ? start : dayStart
      const segEnd = end < dayEnd ? end : dayEnd

      // Wall-clock offsets, not elapsed milliseconds: the grid is a fixed
      // 24x{HOUR_HEIGHT}px of wall-clock hours, so a DST day (23 or 25 real hours)
      // would shift every block by an hour if we subtracted timestamps. A
      // wall-clock 23:00 event on a fall-back day computed top === TOTAL_HEIGHT
      // and rendered off the bottom of the grid. This also matches how
      // currentTimeTop is computed below.
      const startMinutes = Math.min(
        MINUTES_PER_DAY,
        Math.max(
          0,
          segStart <= dayStart ? 0 : segStart.getHours() * 60 + segStart.getMinutes()
        )
      )
      const endMinutes = Math.min(
        MINUTES_PER_DAY,
        Math.max(
          startMinutes,
          segEnd >= dayEnd ? MINUTES_PER_DAY : segEnd.getHours() * 60 + segEnd.getMinutes()
        )
      )

      segments.push({
        event,
        top: (startMinutes / 60) * hourHeight,
        height: Math.max(((endMinutes - startMinutes) / 60) * hourHeight, minBlockHeight),
        continuesBefore: start < dayStart,
        continuesAfter: end > dayEnd,
      })
    }

    return { allDayEvents: allDay, layoutEvents: computeOverlapLayout(segments) }
  }, [events, selectedDate, hourHeight, minBlockHeight])

  const isToday = isSameDay(selectedDate, new Date())
  const currentTimeTop = useMemo(() => {
    return currentTime.getHours() * hourHeight + (currentTime.getMinutes() / 60) * hourHeight
  }, [currentTime, hourHeight])

  return (
    <View style={styles.container} onLayout={onContainerLayout} {...swipe.panHandlers}>
      {/* Day header */}
      <View style={[styles.header, shaded && styles.weekend]}>
        <TouchableOpacity
          onPress={() => navigateDay(-1)}
          style={styles.navButton}
          accessibilityLabel="Previous day"
          accessibilityRole="button"
        >
          <Ionicons name="chevron-back" size={22} color={accent} />
        </TouchableOpacity>
        <Text
          style={[styles.headerText, boxScale > 1 && styles.shrink, isToday && { color: accent }]}
          accessible
          accessibilityRole="header"
          accessibilityActions={PERIOD_ACTIONS.map((a) => ({ ...a }))}
          onAccessibilityAction={swipe.accessibilityAction}
        >
          {formatDayHeader(selectedDate)}
        </Text>
        <TouchableOpacity
          onPress={() => navigateDay(1)}
          style={styles.navButton}
          accessibilityLabel="Next day"
          accessibilityRole="button"
        >
          <Ionicons name="chevron-forward" size={22} color={accent} />
        </TouchableOpacity>
      </View>

      {/* All-day section */}
      {allDayEvents.length > 0 && (
        <View style={[styles.allDaySection, shaded && styles.weekend]}>
          <Text style={[styles.allDayLabel, shaded && styles.allDayLabelShaded]}>All Day</Text>
          {allDayEvents.map((event) => {
            const { fill, text } = eventColors(event)
            return (
              <TouchableOpacity
                key={event.id}
                style={[styles.allDayChip, { backgroundColor: fill }]}
                onPress={() => onSelectEvent(event)}
                hitSlop={CHIP_HIT_SLOP}
                accessibilityLabel={`${event.title}, all day${event.sourceName ? `, ${event.sourceName}` : ''}`}
                accessibilityRole="button"
              >
                <Text style={[styles.allDayChipText, { color: text }]} numberOfLines={1}>
                  {event.title}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>
      )}

      {/* Time grid */}
      <ScrollView ref={scrollRef} style={styles.scrollArea} showsVerticalScrollIndicator={false}>
        <View style={[styles.gridContainer, { height: totalHeight }]}>
          {/* Hour lines */}
          {Array.from({ length: 24 }, (_, hour) => (
            <TouchableOpacity
              key={hour}
              style={[styles.hourRow, { top: hour * hourHeight }]}
              onPress={() => onCreateAtTime(selectedDate, hour, 0)}
              accessibilityLabel={`Create event at ${timeFmt.formatHour(hour)}`}
              accessibilityRole="button"
            >
              <View style={styles.timeGutter}>
                <Text style={styles.hourLabel}>{timeFmt.formatHour(hour)}</Text>
              </View>
              <View style={styles.hourLine} />
            </TouchableOpacity>
          ))}

          {/* Weekend shade, over the hour lines and with its own, stronger ones: the usual line barely shows on it */}
          {shaded && (
            <View testID="weekend-shade" style={[styles.weekendGrid, styles.weekend]} pointerEvents="none">
              {Array.from({ length: 24 }, (_, hour) => (
                <View key={hour} style={[styles.weekendLine, { top: hour * hourHeight, borderTopColor: shadedLine(colors) }]} />
              ))}
            </View>
          )}

          {/* Event blocks */}
          {layoutEvents.map(({ event, top, height, col, totalCols, continuesBefore, continuesAfter }) => {
            const colWidth = eventAreaWidth / totalCols
            const left = gutterWidth + col * colWidth
            const start = new Date(event.start_time)
            const end = event.end_time ? new Date(event.end_time) : null
            const memberName = event.members?.name || ''
            const continuation = continuesBefore
              ? ', continued from previous day'
              : continuesAfter
              ? ', continues next day'
              : ''

            const { fill: blockColor, text: onBlock, past } = eventColors(event)
            // A past event's text is already soft: any alpha would take it under 4.5:1.
            const soft = (alpha: number) => (past ? onBlock : withAlpha(onBlock, alpha))

            return (
              <TouchableOpacity
                key={event.id}
                style={[
                  styles.eventBlock,
                  {
                    top,
                    left,
                    width: colWidth - 4,
                    height,
                    backgroundColor: blockColor,
                  },
                  continuesBefore && styles.continuesBefore,
                  continuesAfter && styles.continuesAfter,
                ]}
                onPress={() => onSelectEvent(event)}
                accessibilityLabel={`${event.title}, ${timeFmt.formatTimeRange(start, end)}${memberName ? `, ${memberName}` : ''}${event.sourceName ? `, ${event.sourceName}` : ''}${continuation}`}
                accessibilityRole="button"
              >
                <Text style={[styles.eventTitle, { color: onBlock }]} numberOfLines={1}>
                  {continuesBefore ? `… ${event.title}` : event.title}
                </Text>
                {height > box(36) && (
                  <Text style={[styles.eventTime, { color: soft(0.85) }]} numberOfLines={1}>
                    {timeFmt.formatTimeRange(start, end)}
                  </Text>
                )}
                {height > box(52) && event.members?.name && (
                  <Text
                    style={[styles.eventMember, { fontSize: memberFont, color: soft(0.75) }]}
                    numberOfLines={1}
                  >
                    {event.members.name}
                  </Text>
                )}
              </TouchableOpacity>
            )
          })}

          {/* Current time indicator */}
          {isToday && (
            <View
              style={[styles.currentTimeLine, { top: currentTimeTop }]}
              pointerEvents="none"
            >
              <View style={[styles.currentTimeDot, { backgroundColor: colors.currentTime }]} />
              <View style={[styles.currentTimeBar, { backgroundColor: colors.currentTime }]} />
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  )
}

const makeStyles = (colors: Palette, box: (points: number) => number) => StyleSheet.create({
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
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  navButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekend: {
    backgroundColor: colors.surfaceSecondary,
  },
  weekendGrid: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: box(TIME_GUTTER_WIDTH),
    right: 0,
  },
  weekendLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  headerText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  allDaySection: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexWrap: 'wrap',
    gap: 4,
  },
  allDayLabel: {
    fontSize: 11,
    color: colors.textTertiary,
    marginRight: 8,
  },
  // Tertiary text is under 4.5:1 on the muted surface.
  allDayLabelShaded: {
    color: colors.textSecondary,
  },
  allDayChip: {
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    minHeight: 24,
    justifyContent: 'center',
  },
  allDayChipText: {
    fontSize: 12,
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  scrollArea: {
    flex: 1,
  },
  gridContainer: {
    position: 'relative',
  },
  hourRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: box(HOUR_HEIGHT),
    flexDirection: 'row',
  },
  timeGutter: {
    width: box(TIME_GUTTER_WIDTH),
    alignItems: 'flex-end',
    paddingRight: 8,
  },
  hourLabel: {
    fontSize: 11,
    color: colors.textTertiary,
    marginTop: -box(7),
  },
  hourLine: {
    flex: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  eventBlock: {
    position: 'absolute',
    borderRadius: 6,
    padding: 6,
    overflow: 'hidden',
    borderLeftWidth: 4,
    borderLeftColor: withAlpha(colors.black, 0.15),
  },
  continuesBefore: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
  },
  continuesAfter: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  eventTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textOnAccent,
  },
  eventTime: {
    fontSize: 11,
    color: withAlpha(colors.textOnAccent, 0.85),
    marginTop: 2,
  },
  eventMember: {
    fontSize: 10,
    color: withAlpha(colors.textOnAccent, 0.75),
    marginTop: 1,
  },
  currentTimeLine: {
    position: 'absolute',
    left: box(TIME_GUTTER_WIDTH) - 4,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
  },
  currentTimeDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  currentTimeBar: {
    flex: 1,
    height: 2,
  },
})
