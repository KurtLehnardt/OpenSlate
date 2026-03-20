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
const TIME_GUTTER_WIDTH = 56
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
  isSynced?: boolean
}

interface DayViewProps {
  events: CalendarEvent[]
  selectedDate: Date
  onSelectEvent: (event: CalendarEvent) => void
  onCreateAtTime: (date: Date, hour: number, minute: number) => void
  onDayChange: (date: Date) => void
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
  return `${fmt(start)} - ${fmt(end)}`
}

function formatDayHeader(date: Date): string {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]
  return `${days[date.getDay()]}, ${months[date.getMonth()]} ${date.getDate()}`
}

function computeOverlapLayout(
  items: Array<{ event: CalendarEvent; top: number; height: number }>
): Array<{ event: CalendarEvent; top: number; height: number; col: number; totalCols: number }> {
  if (items.length === 0) return []
  const sorted = [...items].sort((a, b) => a.top - b.top)
  const result: Array<{
    event: CalendarEvent; top: number; height: number; col: number; totalCols: number
  }> = []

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
}: DayViewProps) {
  const { width: screenWidth } = useWindowDimensions()
  const eventAreaWidth = useMemo(() => screenWidth - TIME_GUTTER_WIDTH - 16, [screenWidth])
  const scrollRef = useRef<ScrollView>(null)
  const [currentTime, setCurrentTime] = useState(new Date())

  useEffect(() => {
    const now = new Date()
    const scrollY = Math.max(0, now.getHours() * HOUR_HEIGHT - 100)
    setTimeout(() => {
      scrollRef.current?.scrollTo({ y: scrollY, animated: false })
    }, 100)
  }, [])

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

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gs) => Math.abs(gs.dx) > 15,
        onPanResponderRelease: (_, gs) => {
          if (gs.dx < -SWIPE_THRESHOLD) navigateDay(1)
          else if (gs.dx > SWIPE_THRESHOLD) navigateDay(-1)
        },
      }),
    [navigateDay]
  )

  const { allDayEvents, timedEvents } = useMemo(() => {
    const dayStart = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate())
    const dayEnd = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate(), 23, 59, 59)

    const allDay: CalendarEvent[] = []
    const timed: CalendarEvent[] = []

    for (const event of events) {
      const start = new Date(event.start_time)
      const end = event.end_time ? new Date(event.end_time) : start
      if (start <= dayEnd && end >= dayStart) {
        if (event.all_day) {
          allDay.push(event)
        } else {
          timed.push(event)
        }
      }
    }
    return { allDayEvents: allDay, timedEvents: timed }
  }, [events, selectedDate])

  const layoutEvents = useMemo(() => {
    const positioned = timedEvents.map((event) => {
      const start = new Date(event.start_time)
      const end = event.end_time ? new Date(event.end_time) : new Date(start.getTime() + 3600000)
      const startMinutes = start.getHours() * 60 + start.getMinutes()
      const endMinutes = end.getHours() * 60 + end.getMinutes()
      const top = (startMinutes / 60) * HOUR_HEIGHT
      const height = Math.max(((endMinutes - startMinutes) / 60) * HOUR_HEIGHT, 24)
      return { event, top, height }
    })
    return computeOverlapLayout(positioned)
  }, [timedEvents])

  const isToday = isSameDay(selectedDate, new Date())
  const currentTimeTop = useMemo(() => {
    return currentTime.getHours() * HOUR_HEIGHT + (currentTime.getMinutes() / 60) * HOUR_HEIGHT
  }, [currentTime])

  return (
    <View style={styles.container} {...panResponder.panHandlers}>
      {/* Day header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigateDay(-1)}
          style={styles.navButton}
          accessibilityLabel="Previous day"
          accessibilityRole="button"
        >
          <Text style={styles.navText}>{'<'}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerText, isToday && styles.todayHeaderText]}>
          {formatDayHeader(selectedDate)}
        </Text>
        <TouchableOpacity
          onPress={() => navigateDay(1)}
          style={styles.navButton}
          accessibilityLabel="Next day"
          accessibilityRole="button"
        >
          <Text style={styles.navText}>{'>'}</Text>
        </TouchableOpacity>
      </View>

      {/* All-day section */}
      {allDayEvents.length > 0 && (
        <View style={styles.allDaySection}>
          <Text style={styles.allDayLabel}>All Day</Text>
          {allDayEvents.map((event) => (
            <TouchableOpacity
              key={event.id}
              style={[styles.allDayChip, { backgroundColor: getEventColor(event) }]}
              onPress={() => onSelectEvent(event)}
              accessibilityLabel={`${event.title}, all day`}
              accessibilityRole="button"
            >
              <Text style={styles.allDayChipText} numberOfLines={1}>{event.title}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Time grid */}
      <ScrollView ref={scrollRef} style={styles.scrollArea} showsVerticalScrollIndicator={false}>
        <View style={[styles.gridContainer, { height: TOTAL_HEIGHT }]}>
          {/* Hour lines */}
          {Array.from({ length: 24 }, (_, hour) => (
            <TouchableOpacity
              key={hour}
              style={[styles.hourRow, { top: hour * HOUR_HEIGHT }]}
              onPress={() => onCreateAtTime(selectedDate, hour, 0)}
              accessibilityLabel={`Create event at ${formatHour(hour)}`}
              accessibilityRole="button"
            >
              <View style={styles.timeGutter}>
                <Text style={styles.hourLabel}>{formatHour(hour)}</Text>
              </View>
              <View style={styles.hourLine} />
            </TouchableOpacity>
          ))}

          {/* Event blocks */}
          {layoutEvents.map(({ event, top, height, col, totalCols }) => {
            const colWidth = eventAreaWidth / totalCols
            const left = TIME_GUTTER_WIDTH + col * colWidth
            const start = new Date(event.start_time)
            const end = event.end_time ? new Date(event.end_time) : null
            const memberName = event.members?.name || ''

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
                    backgroundColor: getEventColor(event),
                  },
                ]}
                onPress={() => onSelectEvent(event)}
                accessibilityLabel={`${event.title}, ${formatTimeRange(start, end)}${memberName ? `, ${memberName}` : ''}`}
                accessibilityRole="button"
              >
                <Text style={styles.eventTitle} numberOfLines={1}>{event.title}</Text>
                {height > 36 && (
                  <Text style={styles.eventTime} numberOfLines={1}>
                    {formatTimeRange(start, end)}
                  </Text>
                )}
                {height > 52 && event.members?.name && (
                  <Text style={styles.eventMember} numberOfLines={1}>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  navButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#3B82F6',
  },
  headerText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111',
  },
  todayHeaderText: {
    color: '#3B82F6',
  },
  allDaySection: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    flexWrap: 'wrap',
    gap: 4,
  },
  allDayLabel: {
    fontSize: 11,
    color: '#999',
    marginRight: 8,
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
    paddingRight: 8,
  },
  hourLabel: {
    fontSize: 11,
    color: '#999',
    marginTop: -7,
  },
  hourLine: {
    flex: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#E5E7EB',
  },
  eventBlock: {
    position: 'absolute',
    borderRadius: 6,
    padding: 6,
    overflow: 'hidden',
    borderLeftWidth: 4,
    borderLeftColor: 'rgba(0,0,0,0.15)',
  },
  eventTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#fff',
  },
  eventTime: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.85)',
    marginTop: 2,
  },
  eventMember: {
    fontSize: 10,
    color: 'rgba(255,255,255,0.75)',
    marginTop: 1,
  },
  currentTimeLine: {
    position: 'absolute',
    left: TIME_GUTTER_WIDTH - 4,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
  },
  currentTimeDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#EF4444',
  },
  currentTimeBar: {
    flex: 1,
    height: 2,
    backgroundColor: '#EF4444',
  },
})
