import React, { useMemo, useCallback, useRef, useEffect, useState } from 'react'
import { formatDateForInput } from '@skylite/shared'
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
import { TEXT_SCALE } from '../../lib/text-size'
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
import { WeatherIcon } from '../weather/WeatherIcon'
import { spokenDay } from '../../lib/weather/labels'
import type { ForecastDay } from '../../lib/weather/parse'

const HOUR_HEIGHT = 60
const TIME_GUTTER_WIDTH = 50
const MINUTES_PER_DAY = 24 * 60
const MIN_BLOCK_HEIGHT = 20
/** The widest hour gutter of a phone, at any text size. */
const PHONE_GUTTER_MAX = 62
const CHIP_HIT_SLOP = { top: 12, bottom: 12, left: 6, right: 6 }

interface CalendarEvent {
  id: string
  title: string
  start_time: string
  end_time?: string
  all_day?: boolean
  color_override?: string
  members?: { name: string; color: string } | null
  member_id?: string
  isSynced?: boolean
  /** The device calendar an external event comes from, named in its VoiceOver label. */
  sourceName?: string
  /** A repeating meal's category swatch key, resolved with the theme (getEventColor). */
  swatch?: string | null
}

interface WeekViewProps {
  events: CalendarEvent[]
  onSelectEvent: (event: CalendarEvent) => void
  onCreateAtTime: (date: Date, hour: number, minute: number) => void
  currentWeekStart: Date
  onWeekChange: (date: Date) => void
  /** The saved forecast, when weather is on: each day it covers shows its icon in the day header. */
  forecast?: ForecastDay[]
  /** Draw events that have ended fainter. */
  dimPast?: boolean
  shadeWeekends?: boolean
  householdTimezone?: string
}

/**
 * One event clipped to a single rendered day. A multi-day or overnight event
 * produces one segment per day it covers, each positioned from that day's
 * midnight rather than from the event's original start hour.
 */
interface DaySegment {
  event: CalendarEvent
  /** Offset from the rendered day's midnight, in pixels. */
  top: number
  height: number
  /** True when the event started before this day (render as a continuation). */
  continuesBefore: boolean
  /** True when the event runs past this day's end. */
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

function formatShortDay(date: Date): string {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return `${days[date.getDay()]} ${date.getDate()}`
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Dec 6 - Dec 12, 2026" for the days shown. */
function formatWeekRange(days: Date[]): string {
  const first = days[0]
  const last = days[days.length - 1]
  if (!first || !last) return ''
  const short = (d: Date) => `${MONTH_ABBR[d.getMonth()]} ${d.getDate()}`
  return `${short(first)} - ${short(last)}, ${last.getFullYear()}`
}

/** Resolve an event's end. Falls back to +1h, and never lets end precede start. */
function resolveEnd(event: CalendarEvent, start: Date): Date {
  const end = event.end_time ? new Date(event.end_time) : new Date(start.getTime() + 3600000)
  if (Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
    return new Date(start.getTime() + 3600000)
  }
  return end
}

/** Compute overlap groups for events on a given day */
function computeOverlapLayout(
  dayEvents: DaySegment[]
): Array<DaySegment & { col: number; totalCols: number }> {
  if (dayEvents.length === 0) return []

  const sorted = [...dayEvents].sort((a, b) => a.top - b.top)
  const result: Array<DaySegment & { col: number; totalCols: number }> = []

  // Group overlapping events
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

export default function WeekView({
  events,
  onSelectEvent,
  onCreateAtTime,
  currentWeekStart,
  onWeekChange,
  forecast,
  dimPast = false,
  shadeWeekends = false,
  householdTimezone,
}: WeekViewProps) {
  const forecastByDate = useMemo(() => new Map((forecast ?? []).map((f) => [f.date, f])), [forecast])
  // Measured container width, so columns stay correct inside a pane.
  const [containerWidth, onContainerLayout] = useLayoutWidth()
  const { breakpoint: bp } = useBreakpoint()
  const { accent, colors } = useAppTheme()
  const timeFmt = useTimeFormat()
  // A larger text size (#255) makes the hours taller and the gutter wider, so a block still holds its lines.
  const { box, boxScale, roomy } = useTextSize()
  const hourHeight = box(HOUR_HEIGHT)
  const gutterWidth = bp === 'compact' ? Math.min(box(TIME_GUTTER_WIDTH), PHONE_GUTTER_MAX) : box(TIME_GUTTER_WIDTH)
  const totalHeight = hourHeight * 24
  const minBlockHeight = box(MIN_BLOCK_HEIGHT)
  const styles = useMemo(() => roomy(makeStyles(colors, box, gutterWidth), ['allDayChip', 'allDayRow']), [colors, box, gutterWidth, roomy])
  const isPast = usePastEvents(events, householdTimezone, dimPast)
  const dayColWidth = useMemo(
    () => dayColumnWidth(containerWidth, gutterWidth),
    [containerWidth, gutterWidth]
  )
  const smallFont = calendarFontSize(9, bp)
  const labelFont = calendarFontSize(10, bp)
  // Title plus time line needs a little more height once the time is 11pt.
  const minHeightForTime = bp === 'compact' ? 30 : 34
  const scrollRef = useRef<ScrollView>(null)
  const [currentTime, setCurrentTime] = useState(new Date())

  // Auto-scroll to current hour on mount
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

  // Update current time every minute
  useEffect(() => {
    const interval = setInterval(() => setCurrentTime(new Date()), 60000)
    return () => clearInterval(interval)
  }, [])

  const weekDays = useMemo(() => {
    const days: Date[] = []
    for (let i = 0; i < 7; i++) {
      const d = new Date(currentWeekStart)
      d.setDate(d.getDate() + i)
      days.push(d)
    }
    return days
  }, [currentWeekStart])

  const navigateWeek = useCallback(
    (delta: number) => {
      const newStart = new Date(currentWeekStart)
      newStart.setDate(newStart.getDate() + delta * 7)
      onWeekChange(newStart)
    },
    [currentWeekStart, onWeekChange]
  )

  const swipe = usePeriodSwipe(navigateWeek)

  /**
   * Bucket events per day, clipping each timed event to that day's bounds.
   *
   * A 23:00 -> 01:00 event yields two segments: 23:00-24:00 on the start day
   * and 00:00-01:00 on the next. A 3-day event yields a full-height segment on
   * each interior day. Neither can produce a negative height, because the
   * segment is always measured from the *rendered* day's midnight.
   */
  const { allDayByDay, timedByDay } = useMemo(() => {
    const allDay: Record<number, CalendarEvent[]> = {}
    const timed: Record<number, DaySegment[]> = {}
    for (let i = 0; i < 7; i++) {
      allDay[i] = []
      timed[i] = []
    }

    for (const event of events) {
      const start = new Date(event.start_time)
      if (Number.isNaN(start.getTime())) continue

      for (let i = 0; i < 7; i++) {
        const day = weekDays[i]
        if (!day) continue
        const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate())
        // Exclusive upper bound: an event ending exactly at midnight belongs to
        // the day that is ending, not the one that is starting.
        const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)

        if (event.all_day) {
          const allDayEnd = event.end_time ? new Date(event.end_time) : start
          if (start < dayEnd && allDayEnd >= dayStart) allDay[i].push(event)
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

        timed[i].push({
          event,
          top: (startMinutes / 60) * hourHeight,
          height: Math.max(((endMinutes - startMinutes) / 60) * hourHeight, minBlockHeight),
          continuesBefore: start < dayStart,
          continuesAfter: end > dayEnd,
        })
      }
    }
    return { allDayByDay: allDay, timedByDay: timed }
  }, [events, weekDays, hourHeight, minBlockHeight])

  // Current time line position
  const currentTimeTop = useMemo(() => {
    return (
      currentTime.getHours() * hourHeight +
      (currentTime.getMinutes() / 60) * hourHeight
    )
  }, [currentTime, hourHeight])

  const todayIndex = useMemo(
    () => weekDays.findIndex((d) => isSameDay(d, currentTime)),
    [weekDays, currentTime]
  )

  const handleTimeSlotPress = useCallback(
    (dayIndex: number, hour: number) => {
      const day = weekDays[dayIndex]
      if (day) onCreateAtTime(day, hour, 0)
    },
    [weekDays, onCreateAtTime]
  )

  return (
    <View style={styles.container} onLayout={onContainerLayout} {...swipe.panHandlers}>
      {/* Week navigation: the accessible alternative to swiping */}
      <View style={styles.weekNav}>
        <TouchableOpacity
          onPress={() => navigateWeek(-1)}
          style={styles.navButton}
          accessibilityLabel="Previous week"
          accessibilityRole="button"
        >
          <Ionicons name="chevron-back" size={22} color={accent} />
        </TouchableOpacity>
        <Text
          style={[styles.weekNavText, boxScale > 1 && styles.shrink]}
          accessible
          accessibilityRole="header"
          accessibilityActions={PERIOD_ACTIONS.map((a) => ({ ...a }))}
          onAccessibilityAction={swipe.accessibilityAction}
        >
          {formatWeekRange(weekDays)}
        </Text>
        <TouchableOpacity
          onPress={() => navigateWeek(1)}
          style={styles.navButton}
          accessibilityLabel="Next week"
          accessibilityRole="button"
        >
          <Ionicons name="chevron-forward" size={22} color={accent} />
        </TouchableOpacity>
      </View>

      {/* Day column headers */}
      <View style={styles.headerRow}>
        <View style={styles.timeGutterHeader} />
        {weekDays.map((day, i) => {
          const today = isSameDay(day, new Date())
          const weather = forecastByDate.get(formatDateForInput(day))
          return (
            <View
              key={i}
              style={[
                styles.dayHeader,
                shadeWeekends && isWeekend(day.getDay()) && styles.weekend,
                today && { backgroundColor: colors.primaryLight },
                today && shadeWeekends && styles.todayRing,
              ]}
              accessible={weather ? true : undefined}
              accessibilityLabel={weather ? `${formatShortDay(day)}, ${spokenDay(weather)}` : undefined}
            >
              <Text
                style={[styles.dayHeaderText, boxScale > 1 && styles.dayHeaderFit, today && { color: accent, fontWeight: '700' }]}
                // A phone's columns have no room for more than Large.
                maxTextScale={bp === 'compact' ? TEXT_SCALE.large : undefined}
                // A narrow column at a larger size: "Wed 9" stays on one line, a little smaller if it must.
                numberOfLines={boxScale > 1 ? 1 : undefined}
                adjustsFontSizeToFit={boxScale > 1 || undefined}
              >
                {formatShortDay(day)}
              </Text>
              {weather && <WeatherIcon code={weather.code} size={14} color={accent} />}
            </View>
          )
        })}
      </View>

      {/* All-day events row */}
      {Object.values(allDayByDay).some((arr) => arr.length > 0) && (
        <View style={styles.allDayRow}>
          <View style={styles.timeGutterHeader}>
            <Text style={[styles.allDayLabel, { fontSize: labelFont }]}>All day</Text>
          </View>
          {weekDays.map((day, i) => (
            <View key={i} testID={`all-day-${i}`} style={[styles.allDayCol, shadeWeekends && isWeekend(day.getDay()) && styles.weekend]}>
              {(allDayByDay[i] || []).map((event) => {
                const color = getEventColor(event, accent, colors)
                const { fill, text } = isPast(event) ? dimmedColors(color, colors) : { fill: color, text: readableOnLoose(color) }
                return (
                  <TouchableOpacity
                    key={event.id}
                    onPress={() => onSelectEvent(event)}
                    hitSlop={CHIP_HIT_SLOP}
                    style={[styles.allDayChip, { backgroundColor: fill }]}
                    accessibilityLabel={`${event.title}, all day${event.sourceName ? `, ${event.sourceName}` : ''}`}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.allDayChipText, { fontSize: labelFont, color: text }]} numberOfLines={1}>
                      {event.title}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          ))}
        </View>
      )}

      {/* Time grid */}
      <ScrollView ref={scrollRef} style={styles.scrollArea} showsVerticalScrollIndicator={false}>
        <View style={[styles.gridContainer, { height: totalHeight }]}>
          {/* Hour lines and labels */}
          {Array.from({ length: 24 }, (_, hour) => (
            <View key={hour} style={[styles.hourRow, { top: hour * hourHeight }]}>
              <View style={styles.timeGutter}>
                <Text style={[styles.hourLabel, { fontSize: labelFont }]}>{timeFmt.formatHour(hour)}</Text>
              </View>
              <View style={styles.hourLine} />
            </View>
          ))}

          {/* Weekend shade, over the full-width hour lines and with its own, stronger ones: the usual line barely shows on it */}
          {shadeWeekends &&
            weekDays.map((day, i) =>
              isWeekend(day.getDay()) ? (
                <View
                  key={`shade-${i}`}
                  testID={`weekend-shade-${i}`}
                  style={[styles.weekendColumn, styles.weekend, { left: gutterWidth + i * dayColWidth, width: dayColWidth }]}
                  pointerEvents="none"
                >
                  {Array.from({ length: 24 }, (_, hour) => (
                    <View key={hour} style={[styles.weekendLine, { top: hour * hourHeight, borderTopColor: shadedLine(colors) }]} />
                  ))}
                </View>
              ) : null
            )}

          {/* Day columns with tap targets */}
          <View style={styles.dayColumnsContainer}>
            {weekDays.map((_, dayIndex) => (
              <View key={dayIndex} style={[styles.dayColumn, { left: dayIndex * dayColWidth, width: dayColWidth }]}>
                {Array.from({ length: 24 }, (__, hour) => (
                  <TouchableOpacity
                    key={hour}
                    style={[styles.hourSlot, { top: hour * hourHeight }]}
                    onPress={() => handleTimeSlotPress(dayIndex, hour)}
                    accessibilityLabel={`Create event on ${formatShortDay(weekDays[dayIndex])} at ${timeFmt.formatHour(hour)}`}
                    accessibilityRole="button"
                  />
                ))}
              </View>
            ))}
          </View>

          {/* Event blocks — one per (event, day) segment */}
          {weekDays.map((_, dayIndex) => {
            const layout = computeOverlapLayout(timedByDay[dayIndex] || [])

            return layout.map(({ event, top, height, col, totalCols, continuesBefore, continuesAfter }) => {
              const colWidth = dayColWidth / totalCols
              const left = gutterWidth + dayIndex * dayColWidth + col * colWidth
              const start = new Date(event.start_time)
              const end = event.end_time ? new Date(event.end_time) : null
              const memberName = event.members?.name || ''
              const color = getEventColor(event, accent, colors)
              const past = isPast(event)
              const dim = past ? dimmedColors(color, colors) : null
              const eventColor = dim?.fill ?? color
              const onEvent = dim?.text ?? readableOnLoose(color)
              const continuation = continuesBefore
                ? ', continued from previous day'
                : continuesAfter
                ? ', continues next day'
                : ''

              return (
                <TouchableOpacity
                  key={`${event.id}-${dayIndex}`}
                  style={[
                    styles.eventBlock,
                    {
                      top,
                      left,
                      width: colWidth - 2,
                      height,
                      backgroundColor: eventColor,
                    },
                    // Square off the edge that runs into the day boundary so the
                    // block reads as continuing rather than ending there.
                    continuesBefore && styles.continuesBefore,
                    continuesAfter && styles.continuesAfter,
                  ]}
                  onPress={() => onSelectEvent(event)}
                  accessibilityLabel={`${event.title}, ${timeFmt.formatTimeRange(start, end, { separator: ' to ' })}${memberName ? `, ${memberName}` : ''}${event.sourceName ? `, ${event.sourceName}` : ''}${continuation}`}
                  accessibilityRole="button"
                >
                  <Text style={[styles.eventBlockTitle, { color: onEvent }]} numberOfLines={1}>
                    {continuesBefore ? `… ${event.title}` : event.title}
                  </Text>
                  {height > box(minHeightForTime) && (
                    <Text
                      style={[
                        styles.eventBlockTime,
                        // A past event's text is already soft: any alpha would take it under 4.5:1.
                        { fontSize: smallFont, color: past ? onEvent : withAlpha(onEvent, 0.85) },
                      ]}
                      numberOfLines={1}
                    >
                      {timeFmt.formatTimeRange(start, end, { separator: ' to ' })}
                    </Text>
                  )}
                </TouchableOpacity>
              )
            })
          })}

          {/* Current time line */}
          {todayIndex >= 0 && (
            <View
              style={[
                styles.currentTimeLine,
                {
                  top: currentTimeTop,
                  left: gutterWidth + todayIndex * dayColWidth,
                  width: dayColWidth,
                },
              ]}
              pointerEvents="none"
            >
              <View style={styles.currentTimeDot} />
              <View style={styles.currentTimeBar} />
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  )
}

const makeStyles = (colors: Palette, box: (points: number) => number, gutterWidth: number) => StyleSheet.create({
  // A long title wraps rather than pushing the next arrow off the screen.
  shrink: {
    flexShrink: 1,
    textAlign: 'center',
  },
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  weekNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  navButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekNavText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  headerRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  timeGutterHeader: {
    width: gutterWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  dayHeader: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
  },
  weekend: {
    backgroundColor: colors.surfaceSecondary,
  },
  // The weekend shade is today's own fill in some themes, so with it today also has a ring.
  todayRing: {
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.primary,
    paddingVertical: 6,
  },
  weekendColumn: {
    position: 'absolute',
    top: 0,
    bottom: 0,
  },
  weekendLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  dayHeaderFit: {
    alignSelf: 'stretch',
    textAlign: 'center',
  },
  dayHeaderText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  allDayRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    minHeight: 32,
    paddingVertical: 2,
  },
  allDayLabel: {
    fontSize: 10,
    color: colors.textTertiary,
  },
  allDayCol: {
    flex: 1,
    paddingHorizontal: 1,
  },
  allDayChip: {
    borderRadius: 3,
    paddingHorizontal: 4,
    paddingVertical: 2,
    marginBottom: 1,
    minHeight: 20,
    justifyContent: 'center',
  },
  allDayChipText: {
    fontSize: 10,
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
    width: gutterWidth,
    alignItems: 'flex-end',
    paddingRight: 6,
  },
  hourLabel: {
    fontSize: 10,
    color: colors.textTertiary,
    marginTop: -box(6),
  },
  hourLine: {
    flex: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  dayColumnsContainer: {
    position: 'absolute',
    top: 0,
    left: gutterWidth,
    right: 0,
    bottom: 0,
  },
  dayColumn: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.borderLight,
  },
  hourSlot: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: box(HOUR_HEIGHT),
  },
  eventBlock: {
    position: 'absolute',
    borderRadius: 4,
    padding: 4,
    overflow: 'hidden',
    borderLeftWidth: 3,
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
  eventBlockTitle: {
    fontSize: 11,
    fontWeight: '600',
  },
  eventBlockTime: {
    fontSize: 9,
    marginTop: 1,
  },
  currentTimeLine: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
  },
  currentTimeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.currentTime,
    marginLeft: -4,
  },
  currentTimeBar: {
    flex: 1,
    height: 2,
    backgroundColor: colors.currentTime,
  },
})
