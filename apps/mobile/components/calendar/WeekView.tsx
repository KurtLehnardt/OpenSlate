import React, { useMemo, useCallback, useRef, useEffect, useState } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  PanResponder,
  useWindowDimensions,
} from 'react-native'

const HOUR_HEIGHT = 60
const TIME_GUTTER_WIDTH = 50
const TOTAL_HEIGHT = HOUR_HEIGHT * 24
const SWIPE_THRESHOLD = 50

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
}

interface WeekViewProps {
  events: CalendarEvent[]
  selectedDate: Date
  onSelectEvent: (event: CalendarEvent) => void
  onCreateAtTime: (date: Date, hour: number, minute: number) => void
  currentWeekStart: Date
  onWeekChange: (date: Date) => void
}

function getWeekStart(date: Date): Date {
  const d = new Date(date)
  d.setDate(d.getDate() - d.getDay())
  d.setHours(0, 0, 0, 0)
  return d
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function getEventColor(event: CalendarEvent): string {
  return event.color_override || event.members?.color || '#3B82F6'
}

function formatShortDay(date: Date): string {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return `${days[date.getDay()]} ${date.getDate()}`
}

function formatHour(hour: number): string {
  if (hour === 0) return '12 AM'
  if (hour === 12) return '12 PM'
  return hour < 12 ? `${hour} AM` : `${hour - 12} PM`
}

function formatTimeRange(start: Date, end: Date | null): string {
  const fmt = (d: Date) => {
    const h = d.getHours()
    const m = d.getMinutes()
    const ampm = h < 12 ? 'AM' : 'PM'
    const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h
    return `${hour12}:${m.toString().padStart(2, '0')} ${ampm}`
  }
  if (!end) return fmt(start)
  return `${fmt(start)} to ${fmt(end)}`
}

/** Compute overlap groups for events on a given day */
function computeOverlapLayout(
  dayEvents: Array<{ event: CalendarEvent; top: number; height: number }>
): Array<{ event: CalendarEvent; top: number; height: number; col: number; totalCols: number }> {
  if (dayEvents.length === 0) return []

  const sorted = [...dayEvents].sort((a, b) => a.top - b.top)
  const result: Array<{
    event: CalendarEvent
    top: number
    height: number
    col: number
    totalCols: number
  }> = []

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
  selectedDate,
  onSelectEvent,
  onCreateAtTime,
  currentWeekStart,
  onWeekChange,
}: WeekViewProps) {
  const { width: screenWidth } = useWindowDimensions()
  const dayColWidth = useMemo(() => (screenWidth - TIME_GUTTER_WIDTH) / 7, [screenWidth])
  const scrollRef = useRef<ScrollView>(null)
  const [currentTime, setCurrentTime] = useState(new Date())

  // Auto-scroll to current hour on mount
  useEffect(() => {
    const now = new Date()
    const scrollY = Math.max(0, now.getHours() * HOUR_HEIGHT - 100)
    setTimeout(() => {
      scrollRef.current?.scrollTo({ y: scrollY, animated: false })
    }, 100)
  }, [])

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

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gs) => Math.abs(gs.dx) > 15,
        onPanResponderRelease: (_, gs) => {
          if (gs.dx < -SWIPE_THRESHOLD) navigateWeek(1)
          else if (gs.dx > SWIPE_THRESHOLD) navigateWeek(-1)
        },
      }),
    [navigateWeek]
  )

  // Separate all-day and timed events per day
  const { allDayByDay, timedByDay } = useMemo(() => {
    const allDay: Record<number, CalendarEvent[]> = {}
    const timed: Record<number, CalendarEvent[]> = {}
    for (let i = 0; i < 7; i++) {
      allDay[i] = []
      timed[i] = []
    }
    for (const event of events) {
      const start = new Date(event.start_time)
      for (let i = 0; i < 7; i++) {
        const day = weekDays[i]
        if (!day) continue
        const end = event.end_time ? new Date(event.end_time) : start
        const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate())
        const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59)
        if (start <= dayEnd && end >= dayStart) {
          if (event.all_day) {
            allDay[i].push(event)
          } else {
            timed[i].push(event)
          }
        }
      }
    }
    return { allDayByDay: allDay, timedByDay: timed }
  }, [events, weekDays])

  // Current time line position
  const currentTimeTop = useMemo(() => {
    return (
      currentTime.getHours() * HOUR_HEIGHT +
      (currentTime.getMinutes() / 60) * HOUR_HEIGHT
    )
  }, [currentTime])

  const todayIndex = useMemo(() => {
    const today = new Date()
    return weekDays.findIndex((d) => isSameDay(d, today))
  }, [weekDays])

  const handleTimeSlotPress = useCallback(
    (dayIndex: number, hour: number) => {
      const day = weekDays[dayIndex]
      if (day) onCreateAtTime(day, hour, 0)
    },
    [weekDays, onCreateAtTime]
  )

  return (
    <View style={styles.container} {...panResponder.panHandlers}>
      {/* Day column headers */}
      <View style={styles.headerRow}>
        <View style={styles.timeGutterHeader} />
        {weekDays.map((day, i) => (
          <View
            key={i}
            style={[
              styles.dayHeader,
              isSameDay(day, new Date()) && styles.todayHeader,
            ]}
          >
            <Text
              style={[
                styles.dayHeaderText,
                isSameDay(day, new Date()) && styles.todayHeaderText,
              ]}
            >
              {formatShortDay(day)}
            </Text>
          </View>
        ))}
      </View>

      {/* All-day events row */}
      {Object.values(allDayByDay).some((arr) => arr.length > 0) && (
        <View style={styles.allDayRow}>
          <View style={styles.timeGutterHeader}>
            <Text style={styles.allDayLabel}>All day</Text>
          </View>
          {weekDays.map((_, i) => (
            <View key={i} style={styles.allDayCol}>
              {(allDayByDay[i] || []).map((event) => (
                <TouchableOpacity
                  key={event.id}
                  onPress={() => onSelectEvent(event)}
                  style={[
                    styles.allDayChip,
                    { backgroundColor: getEventColor(event) },
                  ]}
                  accessibilityLabel={`${event.title}, all day`}
                  accessibilityRole="button"
                >
                  <Text style={styles.allDayChipText} numberOfLines={1}>
                    {event.title}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ))}
        </View>
      )}

      {/* Time grid */}
      <ScrollView ref={scrollRef} style={styles.scrollArea} showsVerticalScrollIndicator={false}>
        <View style={[styles.gridContainer, { height: TOTAL_HEIGHT }]}>
          {/* Hour lines and labels */}
          {Array.from({ length: 24 }, (_, hour) => (
            <View key={hour} style={[styles.hourRow, { top: hour * HOUR_HEIGHT }]}>
              <View style={styles.timeGutter}>
                <Text style={styles.hourLabel}>{formatHour(hour)}</Text>
              </View>
              <View style={styles.hourLine} />
            </View>
          ))}

          {/* Day columns with tap targets */}
          <View style={styles.dayColumnsContainer}>
            {weekDays.map((_, dayIndex) => (
              <View key={dayIndex} style={[styles.dayColumn, { left: dayIndex * dayColWidth }]}>
                {Array.from({ length: 24 }, (__, hour) => (
                  <TouchableOpacity
                    key={hour}
                    style={[styles.hourSlot, { top: hour * HOUR_HEIGHT }]}
                    onPress={() => handleTimeSlotPress(dayIndex, hour)}
                    accessibilityLabel={`Create event on ${formatShortDay(weekDays[dayIndex])} at ${formatHour(hour)}`}
                    accessibilityRole="button"
                  />
                ))}
              </View>
            ))}
          </View>

          {/* Event blocks */}
          {weekDays.map((day, dayIndex) => {
            const dayTimed = timedByDay[dayIndex] || []
            const positioned = dayTimed.map((event) => {
              const start = new Date(event.start_time)
              const end = event.end_time ? new Date(event.end_time) : new Date(start.getTime() + 3600000)
              const startMinutes = start.getHours() * 60 + start.getMinutes()
              const endMinutes = end.getHours() * 60 + end.getMinutes()
              const top = (startMinutes / 60) * HOUR_HEIGHT
              const height = Math.max(((endMinutes - startMinutes) / 60) * HOUR_HEIGHT, 20)
              return { event, top, height }
            })

            const layout = computeOverlapLayout(positioned)

            return layout.map(({ event, top, height, col, totalCols }) => {
              const colWidth = dayColWidth / totalCols
              const left = TIME_GUTTER_WIDTH + dayIndex * dayColWidth + col * colWidth
              const start = new Date(event.start_time)
              const end = event.end_time ? new Date(event.end_time) : null
              const memberName = event.members?.name || ''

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
                      backgroundColor: getEventColor(event),
                    },
                  ]}
                  onPress={() => onSelectEvent(event)}
                  accessibilityLabel={`${event.title}, ${formatTimeRange(start, end)}${memberName ? `, ${memberName}` : ''}`}
                  accessibilityRole="button"
                >
                  <Text style={styles.eventBlockTitle} numberOfLines={1}>
                    {event.title}
                  </Text>
                  {height > 30 && (
                    <Text style={styles.eventBlockTime} numberOfLines={1}>
                      {formatTimeRange(start, end)}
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
                  left: TIME_GUTTER_WIDTH + todayIndex * dayColWidth,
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

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  headerRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  timeGutterHeader: {
    width: TIME_GUTTER_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  dayHeader: {
    width: dayColWidth,
    alignItems: 'center',
    paddingVertical: 8,
  },
  todayHeader: {
    backgroundColor: '#EFF6FF',
  },
  dayHeaderText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#666',
  },
  todayHeaderText: {
    color: '#3B82F6',
    fontWeight: '700',
  },
  allDayRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    minHeight: 32,
    paddingVertical: 2,
  },
  allDayLabel: {
    fontSize: 10,
    color: '#999',
  },
  allDayCol: {
    width: dayColWidth,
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
    color: '#fff',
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
    height: HOUR_HEIGHT,
    flexDirection: 'row',
  },
  timeGutter: {
    width: TIME_GUTTER_WIDTH,
    alignItems: 'flex-end',
    paddingRight: 6,
  },
  hourLabel: {
    fontSize: 10,
    color: '#999',
    marginTop: -6,
  },
  hourLine: {
    flex: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E5E7EB',
  },
  dayColumnsContainer: {
    position: 'absolute',
    top: 0,
    left: TIME_GUTTER_WIDTH,
    right: 0,
    bottom: 0,
  },
  dayColumn: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: dayColWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: '#F3F4F6',
  },
  hourSlot: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: HOUR_HEIGHT,
  },
  eventBlock: {
    position: 'absolute',
    borderRadius: 4,
    padding: 4,
    overflow: 'hidden',
    borderLeftWidth: 3,
    borderLeftColor: 'rgba(0,0,0,0.15)',
  },
  eventBlockTitle: {
    fontSize: 11,
    fontWeight: '600',
    color: '#fff',
  },
  eventBlockTime: {
    fontSize: 9,
    color: 'rgba(255,255,255,0.85)',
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
    backgroundColor: '#EF4444',
    marginLeft: -4,
  },
  currentTimeBar: {
    flex: 1,
    height: 2,
    backgroundColor: '#EF4444',
  },
})
