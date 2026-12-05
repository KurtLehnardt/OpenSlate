import React, { useState, useCallback, useMemo } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { formatDateForInput } from '@skylite/shared'
import { useHousehold } from '../../../contexts/HouseholdContext'
import { useAppTheme } from '../../../theme'
import { useEventsQuery } from '../../../hooks/queries/useEventsQuery'
import { useCreateEvent } from '../../../hooks/mutations/useEventMutations'
import MonthView from '../../../components/calendar/MonthView'
import WeekView from '../../../components/calendar/WeekView'
import DayView from '../../../components/calendar/DayView'
import ScheduleView from '../../../components/calendar/ScheduleView'
import EventForm from '../../../components/events/EventForm'
import { OfflineQueueBanner } from '../../../components/OfflineQueueBanner'
import { TwoPane } from '../../../components/layout/TwoPane'
import { useBreakpoint } from '../../../hooks/useBreakpoint'
import { useLayoutWidth } from '../../../hooks/useLayoutWidth'
import { monthMasterWidth } from '../../../lib/calendar-layout'

type CalendarViewType = 'month' | 'week' | 'day' | 'schedule'

const VIEW_TABS: { key: CalendarViewType; label: string }[] = [
  { key: 'month', label: 'Month' },
  { key: 'week', label: 'Week' },
  { key: 'day', label: 'Day' },
  { key: 'schedule', label: 'Schedule' },
]

function getWeekStart(date: Date): Date {
  const d = new Date(date)
  d.setDate(d.getDate() - d.getDay())
  d.setHours(0, 0, 0, 0)
  return d
}

function getMonthRange(date: Date): { start: string; end: string } {
  const year = date.getFullYear()
  const month = date.getMonth()
  const start = new Date(year, month, 1)
  start.setDate(start.getDate() - 7) // buffer for prev month overflow
  const end = new Date(year, month + 1, 0)
  end.setDate(end.getDate() + 7) // buffer for next month overflow
  return {
    start: start.toISOString(),
    end: end.toISOString(),
  }
}

export default function CalendarScreen() {
  const router = useRouter()
  const { household, members } = useHousehold()
  const { accent } = useAppTheme()
  const { breakpoint: bp } = useBreakpoint()
  const [calendarWidth, onCalendarLayout] = useLayoutWidth()

  const [viewType, setViewType] = useState<CalendarViewType>('month')
  const [selectedDate, setSelectedDate] = useState(new Date())
  const [currentMonth, setCurrentMonth] = useState(new Date())
  const [currentWeekStart, setCurrentWeekStart] = useState(getWeekStart(new Date()))
  const [showEventForm, setShowEventForm] = useState(false)
  const [newEventDefaults, setNewEventDefaults] = useState<{
    start_time: string
    end_time: string
  } | null>(null)

  // Expanded (>= 900pt window): month grid beside the selected day's schedule.
  const splitMonth = bp === 'expanded' && viewType === 'month'

  // Compute date range for query based on view
  const dateRange = useMemo(() => {
    if (viewType === 'month') {
      const range = getMonthRange(currentMonth)
      if (!splitMonth) return range
      // The schedule pane shows the selected day, which may sit outside the
      // month being browsed, so widen the range to cover it.
      const dayStart = new Date(
        selectedDate.getFullYear(),
        selectedDate.getMonth(),
        selectedDate.getDate()
      )
      const dayEnd = new Date(dayStart)
      dayEnd.setDate(dayEnd.getDate() + 1)
      return {
        start: dayStart.toISOString() < range.start ? dayStart.toISOString() : range.start,
        end: dayEnd.toISOString() > range.end ? dayEnd.toISOString() : range.end,
      }
    }
    if (viewType === 'week') {
      const end = new Date(currentWeekStart)
      end.setDate(end.getDate() + 6)
      return { start: currentWeekStart.toISOString(), end: end.toISOString() }
    }
    if (viewType === 'day') {
      const start = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate())
      const end = new Date(start)
      end.setDate(end.getDate() + 1)
      return { start: start.toISOString(), end: end.toISOString() }
    }
    // schedule: fetch 60 days
    const start = new Date(selectedDate)
    start.setDate(start.getDate() - 1)
    const end = new Date(selectedDate)
    end.setDate(end.getDate() + 60)
    return { start: start.toISOString(), end: end.toISOString() }
  }, [viewType, currentMonth, currentWeekStart, selectedDate, splitMonth])

  const { data: events = [] } = useEventsQuery(dateRange.start, dateRange.end)
  const createEvent = useCreateEvent()

  const handleSelectDate = useCallback((date: Date) => {
    setSelectedDate(date)
  }, [])

  const handleQuickCreate = useCallback((date: Date) => {
    setNewEventDefaults({
      start_time: `${formatDateForInput(date)}T09:00:00`,
      end_time: `${formatDateForInput(date)}T10:00:00`,
    })
    setShowEventForm(true)
  }, [])

  const handleCreateAtTime = useCallback((date: Date, hour: number, minute: number) => {
    const startDate = formatDateForInput(date)
    const startTime = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`
    const endHour = hour + 1
    const endTime = `${endHour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`
    setNewEventDefaults({
      start_time: `${startDate}T${startTime}:00`,
      end_time: `${startDate}T${endTime}:00`,
    })
    setShowEventForm(true)
  }, [])

  const handleSelectEvent = useCallback(
    (event: { id: string; isSynced?: boolean }) => {
      if (event.isSynced) return // Can't edit synced events
      router.push(`/event/${event.id}`)
    },
    [router]
  )

  const handleSaveNewEvent = useCallback(
    async (values: Record<string, unknown>) => {
      await createEvent.mutateAsync(values as Parameters<typeof createEvent.mutateAsync>[0])
      setShowEventForm(false)
      setNewEventDefaults(null)
    },
    [createEvent]
  )

  const handleJumpToToday = useCallback(() => {
    const today = new Date()
    setSelectedDate(today)
    setCurrentMonth(new Date(today.getFullYear(), today.getMonth(), 1))
    setCurrentWeekStart(getWeekStart(today))
  }, [])

  const handleMonthChange = useCallback((date: Date) => {
    setCurrentMonth(date)
  }, [])

  const handleWeekChange = useCallback((date: Date) => {
    setCurrentWeekStart(date)
  }, [])

  const handleDayChange = useCallback((date: Date) => {
    setSelectedDate(date)
  }, [])

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top']}>
    <View style={styles.container} accessible accessibilityLabel="Calendar screen">
      <OfflineQueueBanner />

      {/* View Switcher, capped at 480pt and centred on wide screens */}
      <View style={styles.viewSwitcherBar}>
      <View style={styles.viewSwitcher}>
        {VIEW_TABS.map((tab) => (
          <TouchableOpacity
            key={tab.key}
            style={[styles.viewTab, viewType === tab.key && { backgroundColor: accent }]}
            onPress={() => setViewType(tab.key)}
            accessibilityLabel={`${tab.label} view`}
            accessibilityRole="button"
            accessibilityState={{ selected: viewType === tab.key }}
          >
            <Text style={[styles.viewTabText, viewType === tab.key && styles.viewTabTextActive]}>
              {tab.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      </View>

      {/* Calendar View */}
      <View style={styles.calendarContainer} onLayout={onCalendarLayout}>
        {splitMonth && (
          <TwoPane
            masterWidth={monthMasterWidth(calendarWidth)}
            master={
              <MonthView
                events={events}
                selectedDate={selectedDate}
                onSelectDate={handleSelectDate}
                onQuickCreate={handleQuickCreate}
                onSelectEvent={handleSelectEvent}
                householdTimezone={household?.timezone}
                currentMonth={currentMonth}
                onMonthChange={handleMonthChange}
              />
            }
            detail={
              <ScheduleView
                events={events}
                selectedDate={selectedDate}
                onSelectEvent={handleSelectEvent}
                singleDay
              />
            }
          />
        )}
        {viewType === 'month' && !splitMonth && (
          <MonthView
            events={events}
            selectedDate={selectedDate}
            onSelectDate={handleSelectDate}
            onQuickCreate={handleQuickCreate}
            onSelectEvent={handleSelectEvent}
            householdTimezone={household?.timezone}
            currentMonth={currentMonth}
            onMonthChange={handleMonthChange}
          />
        )}
        {viewType === 'week' && (
          <WeekView
            events={events}
            onSelectEvent={handleSelectEvent}
            onCreateAtTime={handleCreateAtTime}
            currentWeekStart={currentWeekStart}
            onWeekChange={handleWeekChange}
          />
        )}
        {viewType === 'day' && (
          <DayView
            events={events}
            selectedDate={selectedDate}
            onSelectEvent={handleSelectEvent}
            onCreateAtTime={handleCreateAtTime}
            onDayChange={handleDayChange}
          />
        )}
        {viewType === 'schedule' && (
          <ScheduleView
            events={events}
            selectedDate={selectedDate}
            onSelectEvent={handleSelectEvent}
          />
        )}
      </View>

      {/* Today Button */}
      <TouchableOpacity
        style={[styles.todayButton, { borderColor: accent }]}
        onPress={handleJumpToToday}
        accessibilityLabel="Jump to today"
        accessibilityRole="button"
      >
        <Text style={[styles.todayButtonText, { color: accent }]}>Today</Text>
      </TouchableOpacity>

      {/* FAB - Create Event */}
      <TouchableOpacity
        style={[styles.fab, { backgroundColor: accent }]}
        onPress={() => {
          setNewEventDefaults(null)
          setShowEventForm(true)
        }}
        accessibilityLabel="Create new event"
        accessibilityRole="button"
      >
        <Text style={styles.fabText}>+</Text>
      </TouchableOpacity>

      {/* Event Form Modal */}
      <Modal
        visible={showEventForm}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowEventForm(false)}
      >
        <SafeAreaView style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>New Event</Text>
          </View>
          <EventForm
            initialValues={newEventDefaults || undefined}
            members={members.map((m) => ({
              id: m.id,
              name: m.name,
              color: m.color,
            }))}
            onSave={handleSaveNewEvent}
            onCancel={() => {
              setShowEventForm(false)
              setNewEventDefaults(null)
            }}
          />
        </SafeAreaView>
      </Modal>
    </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  viewSwitcherBar: {
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  viewSwitcher: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  viewTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    minHeight: 44,
    justifyContent: 'center',
  },
  viewTabText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#6B7280',
  },
  viewTabTextActive: {
    color: '#fff',
    fontWeight: '600',
  },
  calendarContainer: {
    flex: 1,
  },
  todayButton: {
    position: 'absolute',
    bottom: 24,
    left: 20,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
    minHeight: 44,
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
  },
  todayButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
  fab: {
    position: 'absolute',
    bottom: 24,
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
  },
  fabText: {
    fontSize: 28,
    color: '#fff',
    fontWeight: '400',
    lineHeight: 30,
  },
  modalContainer: {
    flex: 1,
    backgroundColor: '#fff',
  },
  modalHeader: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111',
  },
})
