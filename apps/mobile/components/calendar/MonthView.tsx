import React, { useMemo, useCallback, useRef } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  PanResponder,
  useWindowDimensions,
} from 'react-native'
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const SWIPE_THRESHOLD = 50
const MAX_DOTS = 3

interface CalendarEvent {
  id: string
  title: string
  start_time: string
  end_time?: string
  all_day?: boolean
  color_override?: string
  members?: { name: string; color: string } | null
  isSynced?: boolean
}

interface MonthViewProps {
  events: CalendarEvent[]
  selectedDate: Date
  onSelectDate: (date: Date) => void
  onQuickCreate: (date: Date) => void
  onSelectEvent?: (event: CalendarEvent) => void
  householdTimezone?: string
  currentMonth: Date
  onMonthChange: (date: Date) => void
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

function getFirstDayOfWeek(year: number, month: number): number {
  return new Date(year, month, 1).getDay()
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

function getEventColor(event: CalendarEvent): string {
  return event.color_override || event.members?.color || '#3B82F6'
}

/** Check if an event spans the given date (multi-day) */
function eventSpansDate(event: CalendarEvent, date: Date): boolean {
  const start = new Date(event.start_time)
  const end = event.end_time ? new Date(event.end_time) : start
  const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const dayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59)
  return start <= dayEnd && end >= dayStart
}

/** Check if this date is the start of a multi-day event */
function isMultiDayEventStart(event: CalendarEvent, date: Date): boolean {
  if (!event.end_time) return false
  const start = new Date(event.start_time)
  const end = new Date(event.end_time)
  if (isSameDay(start, end)) return false
  return isSameDay(start, date)
}

/** Get the number of days a multi-day event spans from this date */
function getMultiDaySpan(event: CalendarEvent, date: Date, maxCols: number): number {
  if (!event.end_time) return 1
  const end = new Date(event.end_time)
  const dayOfWeek = date.getDay()
  const remainingInRow = 7 - dayOfWeek
  let span = 1
  const cursor = new Date(date)
  while (span < remainingInRow && span < maxCols) {
    cursor.setDate(cursor.getDate() + 1)
    if (cursor > end) break
    span++
  }
  return span
}

export default function MonthView({
  events,
  selectedDate,
  onSelectDate,
  onQuickCreate,
  onSelectEvent,
  householdTimezone,
  currentMonth,
  onMonthChange,
}: MonthViewProps) {
  const { width: screenWidth } = useWindowDimensions()
  const translateX = useRef(new Animated.Value(0)).current
  const today = useMemo(() => new Date(), [])

  const year = currentMonth.getFullYear()
  const month = currentMonth.getMonth()

  const navigateMonth = useCallback(
    (delta: number) => {
      const direction = delta > 0 ? -screenWidth : screenWidth
      Animated.timing(translateX, {
        toValue: direction,
        duration: 200,
        useNativeDriver: true,
      }).start(() => {
        const newDate = new Date(year, month + delta, 1)
        onMonthChange(newDate)
        translateX.setValue(0)
      })
    },
    [year, month, onMonthChange, translateX]
  )

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gs) => Math.abs(gs.dx) > 10,
        onPanResponderRelease: (_, gs) => {
          if (gs.dx < -SWIPE_THRESHOLD) {
            navigateMonth(1)
          } else if (gs.dx > SWIPE_THRESHOLD) {
            navigateMonth(-1)
          }
        },
      }),
    [navigateMonth]
  )

  // Build events-by-date lookup
  const eventsByDate = useMemo(() => {
    const map: Record<string, CalendarEvent[]> = {}
    const daysInMonth = getDaysInMonth(year, month)
    for (let d = 1; d <= daysInMonth; d++) {
      const date = new Date(year, month, d)
      const key = `${year}-${month}-${d}`
      map[key] = events.filter((e) => eventSpansDate(e, date))
    }
    return map
  }, [events, year, month])

  // Multi-day events for bar rendering
  const multiDayEvents = useMemo(() => {
    return events.filter((e) => {
      if (!e.end_time) return false
      const start = new Date(e.start_time)
      const end = new Date(e.end_time)
      return !isSameDay(start, end)
    })
  }, [events])

  // Build grid rows
  const rows = useMemo(() => {
    const daysInMonth = getDaysInMonth(year, month)
    const firstDay = getFirstDayOfWeek(year, month)
    const cells: Array<{ day: number | null; date: Date | null }> = []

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

    const result: Array<Array<{ day: number | null; date: Date | null }>> = []
    for (let i = 0; i < cells.length; i += 7) {
      result.push(cells.slice(i, i + 7))
    }
    return result
  }, [year, month])

  const renderMultiDayBars = useCallback(
    (row: Array<{ day: number | null; date: Date | null }>) => {
      const bars: React.ReactNode[] = []
      const cellWidth = (screenWidth - 16) / 7

      for (const event of multiDayEvents) {
        for (let col = 0; col < 7; col++) {
          const cell = row[col]
          if (!cell.date) continue
          if (isMultiDayEventStart(event, cell.date)) {
            const span = getMultiDaySpan(event, cell.date, 7 - col)
            bars.push(
              <View
                key={`bar-${event.id}-${cell.day}`}
                style={[
                  styles.multiDayBar,
                  {
                    left: col * cellWidth + 2,
                    width: span * cellWidth - 4,
                    backgroundColor: getEventColor(event),
                  },
                ]}
              >
                <Text style={styles.multiDayBarText} numberOfLines={1}>
                  {event.title}
                </Text>
              </View>
            )
          }
        }
      }
      return bars
    },
    [multiDayEvents]
  )

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigateMonth(-1)}
          style={styles.navButton}
          accessibilityLabel="Previous month"
          accessibilityRole="button"
        >
          <Text style={styles.navButtonText}>{'<'}</Text>
        </TouchableOpacity>
        <Text style={styles.monthTitle} accessibilityRole="header">
          {formatMonthYear(currentMonth)}
        </Text>
        <TouchableOpacity
          onPress={() => navigateMonth(1)}
          style={styles.navButton}
          accessibilityLabel="Next month"
          accessibilityRole="button"
        >
          <Text style={styles.navButtonText}>{'>'}</Text>
        </TouchableOpacity>
      </View>

      {/* Day headers */}
      <View style={styles.dayHeaders}>
        {DAY_NAMES.map((name) => (
          <View key={name} style={styles.dayHeaderCell}>
            <Text style={styles.dayHeaderText}>{name}</Text>
          </View>
        ))}
      </View>

      {/* Calendar grid */}
      <Animated.View
        {...panResponder.panHandlers}
        style={{ transform: [{ translateX }] }}
      >
        {rows.map((row, rowIndex) => (
          <View key={rowIndex} style={styles.weekRow}>
            {/* Multi-day bars */}
            <View style={styles.multiDayBarContainer}>
              {renderMultiDayBars(row)}
            </View>

            {row.map((cell, colIndex) => {
              if (!cell.date || cell.day === null) {
                return <View key={colIndex} style={styles.dayCell} />
              }

              const key = `${year}-${month}-${cell.day}`
              const dayEvents = eventsByDate[key] || []
              const singleDayEvents = dayEvents.filter((e) => {
                if (!e.end_time) return true
                return isSameDay(new Date(e.start_time), new Date(e.end_time))
              })
              const isToday = isSameDay(cell.date, today)
              const isSelected = isSameDay(cell.date, selectedDate)
              const eventCount = dayEvents.length

              return (
                <TouchableOpacity
                  key={colIndex}
                  style={[
                    styles.dayCell,
                    isToday && styles.todayCell,
                    isSelected && styles.selectedCell,
                  ]}
                  onPress={() => onSelectDate(cell.date!)}
                  onLongPress={() => onQuickCreate(cell.date!)}
                  accessibilityLabel={formatDateLabel(cell.date, eventCount)}
                  accessibilityRole="button"
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.dayNumber,
                      isToday && styles.todayNumber,
                      isSelected && styles.selectedNumber,
                    ]}
                  >
                    {cell.day}
                  </Text>
                  <View style={styles.dotContainer}>
                    {singleDayEvents.slice(0, MAX_DOTS).map((event) => (
                      <View
                        key={event.id}
                        style={[
                          styles.eventDot,
                          { backgroundColor: getEventColor(event) },
                        ]}
                      />
                    ))}
                  </View>
                  {eventCount > MAX_DOTS && (
                    <Text style={styles.moreText}>+{eventCount - MAX_DOTS}</Text>
                  )}
                </TouchableOpacity>
              )
            })}
          </View>
        ))}
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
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
  navButtonText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#3B82F6',
  },
  monthTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111',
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
    color: '#666',
  },
  weekRow: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    position: 'relative',
  },
  multiDayBarContainer: {
    position: 'absolute',
    top: 22,
    left: 8,
    right: 8,
    height: 16,
    zIndex: 1,
  },
  multiDayBar: {
    position: 'absolute',
    height: 14,
    borderRadius: 3,
    paddingHorizontal: 4,
    justifyContent: 'center',
  },
  multiDayBarText: {
    fontSize: 9,
    color: '#fff',
    fontWeight: '600',
  },
  dayCell: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    paddingTop: 4,
    paddingBottom: 2,
  },
  todayCell: {
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
  },
  selectedCell: {
    backgroundColor: '#DBEAFE',
    borderRadius: 8,
  },
  dayNumber: {
    fontSize: 14,
    fontWeight: '500',
    color: '#333',
  },
  todayNumber: {
    color: '#3B82F6',
    fontWeight: '700',
  },
  selectedNumber: {
    color: '#1D4ED8',
    fontWeight: '700',
  },
  dotContainer: {
    flexDirection: 'row',
    marginTop: 2,
    gap: 2,
  },
  eventDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  moreText: {
    fontSize: 9,
    color: '#999',
    marginTop: 1,
  },
})
