import { usePresented } from '../../../hooks/usePresented'
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import {
  Alert,
  View,
  TouchableOpacity,
  StyleSheet,
  Modal,
  AccessibilityInfo,
} from 'react-native'
import { Text, useTextSize } from '../../../components/ui/Text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { addMinutesToTime, formatDateForInput } from '@skylite/shared'
import { useHousehold } from '../../../contexts/HouseholdContext'
import { useAppTheme, type Palette } from '../../../theme'
import { useCalendarEvents } from '../../../hooks/useCalendarEvents'
import { useCalendarDayLink } from '../../../hooks/useCalendarDayLink'
import { useTodaySettings } from '../../../hooks/useTodaySettings'
import { useCreateEvent } from '../../../hooks/mutations/useEventMutations'
import { HeldCommands } from '../../../components/commands/HeldCommands'
import MonthView, { DOUBLE_TAP_MS } from '../../../components/calendar/MonthView'
import WeekView, { type NewEventOffer } from '../../../components/calendar/WeekView'
import DayView from '../../../components/calendar/DayView'
import { BackFromDayButton } from '../../../components/calendar/BackFromDayButton'
import ScheduleView from '../../../components/calendar/ScheduleView'
import { useWeather } from '../../../hooks/useWeather'
import { CHIP_MAX_FONT_SCALE, WeatherChip } from '../../../components/weather/WeatherChip'
import MemberFilterBar from '../../../components/calendar/MemberFilterBar'
import { effectiveSelection, eventMatchesFilter, filterEvents, filterSummary, toggleActiveMember } from '../../../lib/calendar-filter'
import { CountdownBand } from '../../../components/calendar/CountdownBand'
import EventForm from '../../../components/events/EventForm'
import { addDays } from '../../../lib/event-form-dates'
import { TwoPane } from '../../../components/layout/TwoPane'
import { useCalendarTargets } from '../../../hooks/useDeviceCalendars'
import { routeForExternalEvent } from '../../../lib/external-calendar/providers'
import { POLL_INTERVAL_MS } from '../../../lib/external-calendar/refresh'
import { isExternalCalendarEvent } from '../../../lib/external-calendar/to-calendar-event'
import { createDeviceEvent, type DeviceEventInput } from '../../../lib/external-calendar/device/write'
import { LOCAL_TARGET } from '../../../lib/external-calendar/device/constants'
import AdjacentMonthPrefetch from '../../../components/calendar/AdjacentMonthPrefetch'
import { installCalendarTraceFile } from '../../../lib/calendar-trace-file'
import { useBreakpoint } from '../../../hooks/useBreakpoint'
import { useLayoutWidth } from '../../../hooks/useLayoutWidth'
import {
  localDayStart,
  monthMasterWidth,
  monthQueryRange,
  selectedDayQueryRange,
  weekQueryRange,
} from '../../../lib/calendar-layout'
import { afterMidnight, calendarWeekStart, midWeek, startOfWeek } from '../../../lib/calendar-display'
import { useTodayKey } from '../../../hooks/useTodayKey'
import { useCalendarDisplay } from '../../../hooks/useCalendarDisplay'

// The month-change timing trace goes to Documents/calendar-trace.log (lib/calendar-trace.ts).
installCalendarTraceFile()

type CalendarViewType = 'month' | 'week' | 'day' | 'schedule'

/**
 * The calendar is at least this wide for the weather chip to fit beside the centred 480pt view switcher
 * (480 plus a chip of up to about 140pt at the largest text scale it follows (CHIP_MAX_FONT_SCALE, 1.4) and its 12pt edge gap on both sides, so the switcher stays centred).
 * Narrower, the chip has a row of its own.
 */
const WEATHER_INLINE_MIN_WIDTH = 800

const VIEW_TABS: { key: CalendarViewType; label: string }[] = [
  { key: 'month', label: 'Month' },
  { key: 'week', label: 'Week' },
  { key: 'day', label: 'Day' },
  { key: 'schedule', label: 'Schedule' },
]

export default function CalendarScreen() {
  const router = useRouter()
  const { household, members, currentMember, timezone } = useHousehold()
  const { accent, colors } = useAppTheme()
  const { factor, factorFor, roomy } = useTextSize()
  const styles = useMemo(() => roomy(makeStyles(colors), ['viewSwitcher', 'viewTab', 'modalHeader']), [colors, roomy])
  const { breakpoint: bp } = useBreakpoint()
  const [calendarWidth, onCalendarLayout] = useLayoutWidth()
  // The chip is wider with larger text (its words are about 100pt of it), and takes that much from each side.
  const chipFactor = factorFor({ maxFontSizeMultiplier: CHIP_MAX_FONT_SCALE })
  const weatherInline = calendarWidth >= WEATHER_INLINE_MIN_WIDTH + Math.round((chipFactor - 1) * 200)

  const weather = useWeather()
  // A link to a day (?day=): that day in the day view, from the first render at a cold start.
  const linkedDay = useCalendarDayLink()
  const [viewType, setViewType] = useState<CalendarViewType>(linkedDay ? 'day' : 'month')
  const [selectedDate, setSelectedDate] = useState(() => linkedDay ?? new Date())
  const [currentMonth, setCurrentMonth] = useState(new Date())
  // Settings > Appearance > Calendar. The week shown is the one holding `weekDay`, so a change of the week start
  // lays the same days out again at once.
  const display = useCalendarDisplay()
  const weekStart = calendarWeekStart(display.weekStart)
  const [weekDay, setWeekDay] = useState(() => new Date())
  const currentWeekStart = useMemo(() => startOfWeek(weekDay, weekStart), [weekDay, weekStart])
  // When a midnight passes, what showed today moves on; a day, month or week the person chose stays.
  const todayKey = useTodayKey()
  const seenToday = useRef(todayKey)
  // A past day a link asked for. A link can reach the app before it is active again after a night, while it still
  // takes that day for today: the day was chosen, so this midnight must not move it on.
  const keptDay = useRef<Date | null>(null)
  useEffect(() => {
    if (seenToday.current === todayKey) return
    const next = afterMidnight(
      { selected: selectedDate, month: currentMonth, week: weekDay },
      seenToday.current,
      new Date(),
      weekStart,
      keptDay.current
    )
    seenToday.current = todayKey
    setSelectedDate(next.selected)
    setCurrentMonth(next.month)
    setWeekDay(next.week)
  }, [todayKey, selectedDate, currentMonth, weekDay, weekStart])
  const [showEventForm, setShowEventForm] = useState(false)
  const eventFormVisible = usePresented(showEventForm)
  // The week view's offer of a new event (#546). It goes when the week or the view changes and when the form opens.
  const [offer, setOffer] = useState<NewEventOffer | null>(null)
  const shownWeek = currentWeekStart.getTime()
  useEffect(() => setOffer(null), [viewType, shownWeek, showEventForm])
  const handleSelectSlot = useCallback((date: Date, hour: number) => {
    setSelectedDate(date)
    setOffer({ day: formatDateForInput(date), hour })
  }, [])
  const handleSelectWeekDay = useCallback((date: Date) => {
    setSelectedDate(date)
    setOffer(null)
  }, [])

  const [newEventDefaults, setNewEventDefaults] = useState<{
    start_time: string
    end_time: string
  } | null>(null)

  // Expanded (>= 900pt window): month grid beside the selected day's schedule.
  const splitMonth = bp === 'expanded' && viewType === 'month'

  // Compute date range for query based on view
  const dateRange = useMemo(() => {
    if (viewType === 'month') return monthQueryRange(currentMonth)
    if (viewType === 'week') return weekQueryRange(currentWeekStart)
    if (viewType === 'day') {
      const start = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate())
      const end = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate() + 1)
      return { start: localDayStart(start), end: localDayStart(end) }
    }
    // schedule: fetch 60 days
    const start = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate() - 1)
    const end = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate() + 60)
    return { start: localDayStart(start), end: localDayStart(end) }
  }, [viewType, currentMonth, currentWeekStart, selectedDate])

  // Everything the calendar shows in that range (hooks/useCalendarEvents.ts, shared with other screens).
  // Its refresh covers the day range below too.
  const { events: fetchedEvents, refresh: refreshExternal } = useCalendarEvents(dateRange)
  // The pull-to-refresh spinner shows only for a pull the person made, never for a background refresh.
  const [pulling, setPulling] = useState(false)
  const handlePullRefresh = useCallback(async () => {
    setPulling(true)
    try {
      await refreshExternal()
    } finally {
      setPulling(false)
    }
  }, [refreshExternal])

  // Member filter chips: the stored selection reduced to active members, so a
  // removed member can never hide the whole calendar.
  // Kept in memory for the session only: it resets when the app restarts.
  const [storedFilter, setStoredFilter] = useState<string[]>([])
  const activeMemberIds = useMemo(() => members.map((m) => m.id), [members])
  const filterSelection = useMemo(
    () => effectiveSelection(storedFilter, activeMemberIds),
    [storedFilter, activeMemberIds]
  )
  const events = useMemo(
    () => filterEvents(fetchedEvents, filterSelection, activeMemberIds),
    [fetchedEvents, filterSelection, activeMemberIds]
  )
  // The countdowns follow the same filter, so they never name an event the calendar hides.
  const countdownVisible = useCallback(
    (event: { member_id: string | null; memberIds: string[] }) => eventMatchesFilter(event, filterSelection, activeMemberIds),
    [filterSelection, activeMemberIds]
  )
  const openCountdown = useCallback(
    (id: string) => {
      setOffer(null)
      router.push(`/event/${id}`)
    },
    [router]
  )
  const announceFilter = useCallback(
    (next: readonly string[]) => {
      const names = members.filter((m) => next.includes(m.id)).map((m) => m.name)
      AccessibilityInfo.announceForAccessibility(filterSummary(names))
    },
    [members]
  )
  const handleToggleMember = useCallback(
    (memberId: string) => {
      const next = toggleActiveMember(storedFilter, memberId, activeMemberIds)
      setStoredFilter(next)
      announceFilter(next)
    },
    [storedFilter, activeMemberIds, announceFilter]
  )
  const handleClearFilter = useCallback(() => {
    setStoredFilter([])
    announceFilter([])
  }, [announceFilter])

  // The split view's schedule pane shows the selected day, which may sit
  // outside the browsed month. Fetch just that day separately rather than
  // widening the month query. When the month already covers it, pass the
  // month range so React Query dedupes onto the same cache entry.
  const dayQueryRange = useMemo(
    () => (splitMonth ? selectedDayQueryRange(selectedDate, dateRange) : null),
    [splitMonth, selectedDate, dateRange]
  )
  const dayQuery = dayQueryRange ?? dateRange
  // Only merged while the pane has its own range; otherwise the pane shows the month's events (scheduleEvents below).
  // In the split view, while the month covers the selected day, the pane's external reads observe the month's own
  // entries (deduped). So when the next month no longer covers the day, the hook keeps those events
  // (createExternalCombine) until the day's own reads answer, as the local read keeps its placeholder. Before, the
  // pane's external reads started from nothing, and the selected day's EventKit and ICS events dropped out of the
  // pane for as long as those reads took. staleTime: the pane joins the month's entries right after the month's own
  // observer read them, so it does not read them again. poll: the month's instance polls for both.
  const { events: dayQueryEvents } = useCalendarEvents(dayQuery, {
    external: splitMonth,
    merge: dayQueryRange !== null,
    awaitLocal: true,
    poll: false,
    staleTime: POLL_INTERVAL_MS,
    trace: 'day.merge',
  })
  // ScheduleView (singleDay) filters these down to the selected day.
  const scheduleEvents = useMemo(
    () =>
      dayQueryRange
        ? filterEvents(dayQueryEvents ?? [], filterSelection, activeMemberIds)
        : events,
    [dayQueryRange, dayQueryEvents, filterSelection, activeMemberIds, events]
  )
  const createEvent = useCreateEvent()
  const queryClient = useQueryClient()
  const today = useTodaySettings()
  const { targets, defaultId } = useCalendarTargets()

  /**
   * The day the "+" menu's new event starts on (#482): the selected day while it is on screen, else today if that
   * is, else the first day shown. The split view shows the selected day beside whatever month it browses.
   */
  const newEventDay = (): Date => {
    const days = [selectedDate, new Date()]
    if (viewType === 'week') {
      const shown = (day: Date) => startOfWeek(day, weekStart).getTime() === currentWeekStart.getTime()
      return days.find(shown) ?? currentWeekStart
    }
    if (viewType === 'month' && !splitMonth) {
      const first = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1)
      const shown = (day: Date) => day.getFullYear() === first.getFullYear() && day.getMonth() === first.getMonth()
      return days.find(shown) ?? first
    }
    return selectedDate
  }

  const handleSelectDate = useCallback((date: Date) => {
    setSelectedDate(date)
  }, [])

  // A day opened from the month (#480) or the week (#546) has a button back to it, until a view tab is used.
  const [dayOpenedFrom, setDayOpenedFrom] = useState<'month' | 'week' | null>(linkedDay ? 'month' : null)
  const openedAt = useRef(-Infinity)
  const openDay = useCallback((date: Date, from: 'month' | 'week') => {
    openedAt.current = performance.now()
    setSelectedDate(date)
    setViewType('day')
    setDayOpenedFrom(from)
  }, [])
  const handleOpenDay = useCallback((date: Date) => openDay(date, 'month'), [openDay])
  const handleOpenWeekDay = useCallback((date: Date) => openDay(date, 'week'), [openDay])
  // A link opens its day as a double tap on it would, whatever view was open.
  useEffect(() => {
    if (!linkedDay) return
    keptDay.current = linkedDay < new Date(new Date().setHours(0, 0, 0, 0)) ? linkedDay : null
    handleOpenDay(linkedDay)
    // Today lists everybody's events, so the day it opens shows everybody's too.
    setStoredFilter([])
    setCurrentMonth(new Date(linkedDay.getFullYear(), linkedDay.getMonth(), 1))
  }, [linkedDay, handleOpenDay])
  // Back to the month or the week of the day now shown, which may not be the day opened.
  const handleBack = useCallback(() => {
    if (dayOpenedFrom === 'week') setWeekDay(selectedDate)
    else setCurrentMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1))
    setViewType(dayOpenedFrom ?? 'month')
    setDayOpenedFrom(null)
  }, [selectedDate, dayOpenedFrom])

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
    // From 11 PM the hour ends on the next day: there is no "24:00".
    const end = addMinutesToTime(startTime, 60)
    const endDate = end.crossesMidnight ? addDays(startDate, 1) : startDate
    setNewEventDefaults({
      start_time: `${startDate}T${startTime}:00`,
      end_time: `${endDate}T${end.time}:00`,
    })
    setShowEventForm(true)
  }, [])

  const handleSelectEvent = useCallback(
    (event: { id: string; isSynced?: boolean; external?: unknown }) => {
      if (event.isSynced) return // Can't edit synced events
      setOffer(null)
      if (isExternalCalendarEvent(event)) {
        // Each source says which screen opens its events (for a device event, the shared detail screen).
        const route = routeForExternalEvent(event.external)
        if (route) router.push(route as never)
        return
      }
      router.push(`/event/${event.id}`)
    },
    [router]
  )

  // A third quick tap lands on the day view just opened: it must not open the form, or an event.
  const justOpened = () => performance.now() - openedAt.current <= DOUBLE_TAP_MS
  const handleDayCreateAtTime = (date: Date, hour: number, minute: number) => {
    if (!justOpened()) handleCreateAtTime(date, hour, minute)
  }
  const handleDaySelectEvent = (event: Parameters<typeof handleSelectEvent>[0]) => {
    if (!justOpened()) handleSelectEvent(event)
  }

  // One save at a time: the form does not wait for onSave, so a double tap would create the event twice.
  const submittingRef = useRef(false)
  const handleSaveNewEvent = useCallback(
    async (values: Record<string, unknown>) => {
      if (submittingRef.current) return
      submittingRef.current = true
      const calendarId = typeof values.calendar_id === 'string' ? values.calendar_id : LOCAL_TARGET
      try {
        if (calendarId !== LOCAL_TARGET) {
          // Saved to the iPad's own calendar through EventKit; the views read it back live.
          if (!timezone) throw new Error('The household time zone is not known yet.')
          await createDeviceEvent(calendarId, values as unknown as DeviceEventInput, timezone)
          await queryClient.invalidateQueries({ queryKey: ['external-events'] })
        } else {
          await createEvent.mutateAsync(values as Parameters<typeof createEvent.mutateAsync>[0])
        }
        setShowEventForm(false)
        setNewEventDefaults(null)
      } catch (err) {
        // Leave the sheet open so nothing the user typed is lost.
        Alert.alert('Could not save event', err instanceof Error ? err.message : 'Please try again.')
      } finally {
        submittingRef.current = false
      }
    },
    [createEvent, timezone, queryClient]
  )

  // The "+" menu: a new event as before, or the import screen (photo, PDF or text, read on the device).
  const openAddMenu = useCallback(() => {
    Alert.alert('Add to calendar', undefined, [
      {
        text: 'New event',
        onPress: () => {
          setNewEventDefaults(null)
          setShowEventForm(true)
        },
      },
      { text: 'Import events', onPress: () => router.push('/event/import' as never) },
      { text: 'Cancel', style: 'cancel' },
    ])
  }, [router])

  const handleJumpToToday = useCallback(() => {
    const today = new Date()
    setSelectedDate(today)
    setCurrentMonth(new Date(today.getFullYear(), today.getMonth(), 1))
    setWeekDay(today)
    setOffer(null)
  }, [])

  const handleMonthChange = useCallback((date: Date) => {
    setCurrentMonth(date)
  }, [])

  const handleWeekChange = useCallback((first: Date) => {
    setWeekDay(midWeek(first))
  }, [])

  const handleDayChange = useCallback((date: Date) => {
    setSelectedDate(date)
  }, [])

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top']}>
    <View style={styles.container}>
      {/* On the first screen only. Today has it when it is on. */}
      {today.show || today.loading ? null : <HeldCommands />}
      {/* View Switcher, capped at 480pt and centred. The weather chip sits at the right edge when
          there is room for it on both sides of the switcher, and on a row of its own below when
          there is not, so the switcher stays centred (and "Schedule" unclipped) either way. */}
      <View style={styles.viewSwitcherBar}>
        {/* Top left: beside the switcher where the weather chip fits on the other side, else on a row above it. */}
        {dayOpenedFrom && (
          <BackFromDayButton
            to={dayOpenedFrom}
            date={selectedDate}
            onPress={handleBack}
            style={weatherInline ? styles.backSlot : styles.backRow}
            maxFontSizeMultiplier={weatherInline ? CHIP_MAX_FONT_SCALE : undefined}
          />
        )}
        {/* box-none: the row covers the back button's slot and must not take its touches. */}
        <View style={styles.viewSwitcherRow} pointerEvents="box-none">
          <View style={styles.viewSwitcher}>
            {VIEW_TABS.map((tab) => (
              <TouchableOpacity
                key={tab.key}
                style={[styles.viewTab, viewType === tab.key && { backgroundColor: accent }]}
                onPress={() => {
                  setViewType(tab.key)
                  setDayOpenedFrom(null)
                }}
                accessibilityLabel={`${tab.label} view`}
                accessibilityRole="button"
                accessibilityState={{ selected: viewType === tab.key }}
              >
                <Text
                  style={[styles.viewTabText, viewType === tab.key && [styles.viewTabTextActive, { color: colors.textOnAccent }]]}
                  // Four tabs share a phone's width: a long word gets a little smaller rather than broken.
                  numberOfLines={factor > 1 ? 1 : undefined}
                  adjustsFontSizeToFit={factor > 1 || undefined}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
        {/* One chip element in one place in the tree: only its container style changes when the width
            crosses the breakpoint, so turning the iPad does not unmount it or close an open forecast sheet. */}
        <View style={weatherInline ? styles.weatherSlot : styles.weatherRow} pointerEvents="box-none">
          <WeatherChip />
        </View>
      </View>

      {/* Member filter chips: All plus each active member; several can be on. */}
      <MemberFilterBar
        members={members}
        selected={filterSelection}
        currentMemberId={currentMember?.id}
        onToggle={handleToggleMember}
        onClear={handleClearFilter}
      />

      {/* The next countdowns (#248); nothing is drawn while there are none. */}
      <CountdownBand visible={countdownVisible} onOpen={openCountdown} />

      {/* The months either side of the one shown are read ahead, so moving there shows its events at once. */}
      <AdjacentMonthPrefetch month={currentMonth} enabled={viewType === 'month'} />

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
                onOpenDay={handleOpenDay}
                onQuickCreate={handleQuickCreate}
                onSelectEvent={handleSelectEvent}
                householdTimezone={household?.timezone}
                currentMonth={currentMonth}
                onMonthChange={handleMonthChange}
                weekStart={weekStart}
                dimPast={display.dimPast}
                shadeWeekends={display.shadeWeekends}
              />
            }
            detail={
              <ScheduleView
                events={scheduleEvents}
                selectedDate={selectedDate}
                onSelectEvent={handleSelectEvent}
                householdTimezone={household?.timezone}
                singleDay
                dimPast={display.dimPast}
                shadeWeekends={display.shadeWeekends}
              />
            }
          />
        )}
        {viewType === 'month' && !splitMonth && (
          <MonthView
            events={events}
            selectedDate={selectedDate}
            onSelectDate={handleSelectDate}
            onOpenDay={handleOpenDay}
            onQuickCreate={handleQuickCreate}
            onSelectEvent={handleSelectEvent}
            householdTimezone={household?.timezone}
            currentMonth={currentMonth}
            onMonthChange={handleMonthChange}
            weekStart={weekStart}
            dimPast={display.dimPast}
            shadeWeekends={display.shadeWeekends}
          />
        )}
        {viewType === 'week' && (
          <WeekView
            events={events}
            onSelectEvent={handleSelectEvent}
            onCreateAtTime={handleCreateAtTime}
            selectedDate={selectedDate}
            draft={offer}
            onSelectSlot={handleSelectSlot}
            onSelectDay={handleSelectWeekDay}
            onOpenDay={handleOpenWeekDay}
            currentWeekStart={currentWeekStart}
            onWeekChange={handleWeekChange}
            forecast={weather.settings.enabled ? weather.days : undefined}
            dimPast={display.dimPast}
            shadeWeekends={display.shadeWeekends}
            householdTimezone={household?.timezone}
          />
        )}
        {viewType === 'day' && (
          <DayView
            events={events}
            selectedDate={selectedDate}
            onSelectEvent={handleDaySelectEvent}
            onCreateAtTime={handleDayCreateAtTime}
            onDayChange={handleDayChange}
            dimPast={display.dimPast}
            shadeWeekends={display.shadeWeekends}
            householdTimezone={household?.timezone}
          />
        )}
        {viewType === 'schedule' && (
          <ScheduleView
            events={events}
            selectedDate={selectedDate}
            onSelectEvent={handleSelectEvent}
            onRefresh={() => void handlePullRefresh()}
            refreshing={pulling}
            dimPast={display.dimPast}
            shadeWeekends={display.shadeWeekends}
            householdTimezone={household?.timezone}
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
        onPress={openAddMenu}
        accessibilityLabel="Add to calendar"
        accessibilityHint="Opens a menu to create an event or import events from a photo, PDF or text"
        accessibilityRole="button"
      >
        {/* A glyph in a fixed circle, not words: it stays the size it is. */}
        <Text style={[styles.fabText, { color: colors.textOnAccent }]} maxTextScale={1}>+</Text>
      </TouchableOpacity>

      {/* Event Form Modal */}
      <Modal
        visible={eventFormVisible}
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
            // The "+" menu names no time: the form keeps its own, on the day shown here (#482).
            defaultDate={formatDateForInput(newEventDay())}
            members={members.map((m) => ({
              id: m.id,
              name: m.name,
              color: m.color,
              avatar_url: m.avatar_url,
            }))}
            calendarTargets={targets}
            defaultCalendarId={defaultId}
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

const makeStyles = (colors: Palette) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  viewSwitcherBar: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  viewSwitcherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The chip is at the right edge of the row without taking part in the row's layout, so the switcher stays centred.
  weatherSlot: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 12,
    justifyContent: 'center',
  },
  backSlot: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 12,
  },
  backRow: {
    alignSelf: 'flex-start',
    marginLeft: 12,
    marginTop: 4,
  },
  weatherRow: {
    alignItems: 'flex-end',
    paddingRight: 12,
    paddingBottom: 8,
  },
  viewSwitcher: {
    flexDirection: 'row',
    flex: 1,
    maxWidth: 480,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  viewTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    backgroundColor: colors.surfaceSecondary,
    minHeight: 44,
    justifyContent: 'center',
  },
  viewTabText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  viewTabTextActive: {
    color: colors.textOnAccent,
    fontWeight: '600',
  },
  calendarContainer: {
    flex: 1,
  },
  todayButton: {
    position: 'absolute',
    bottom: 24,
    left: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
    minHeight: 44,
    justifyContent: 'center',
    elevation: 4,
    shadowColor: colors.black,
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
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
  },
  fabText: {
    fontSize: 28,
    color: colors.textOnAccent,
    fontWeight: '400',
    lineHeight: 30,
  },
  modalContainer: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  modalHeader: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
})
