'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useHousehold } from '@/lib/hooks/use-household'
import { useRealtime } from '@/lib/hooks/use-realtime'
import { useSwipe } from '@/lib/hooks/use-swipe'
import { getEvents } from '@/app/(dashboard)/calendar/actions'
import { expandRecurringEvents, type EventInstance } from '@/lib/recurrence'
import { CalendarHeader, type CalendarViewType } from './calendar-header'
import { EventFormDialog } from './event-form'
import { EventDetailDialog } from './event-detail'
import { DayView } from './day-view'
import { WeekView as WeekViewGrid } from './week-view'
import { MonthView } from './month-view'
import { ScheduleView } from './schedule-view'
import type { Event, Member } from '@/types/database'

type EventWithMember = Event & { member: Pick<Member, 'id' | 'name' | 'color'> | null }

function getWeekStart(date: Date): Date {
  const d = new Date(date)
  d.setDate(d.getDate() - d.getDay())
  d.setHours(0, 0, 0, 0)
  return d
}

function getDateRange(
  date: Date,
  view: CalendarViewType
): { start: Date; end: Date } {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)

  switch (view) {
    case 'day':
      return {
        start: new Date(d),
        end: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59),
      }
    case 'week': {
      const start = getWeekStart(d)
      const end = new Date(start)
      end.setDate(end.getDate() + 6)
      end.setHours(23, 59, 59)
      return { start, end }
    }
    case 'month': {
      // Expand range to include visible days from prev/next months in the grid
      const firstOfMonth = new Date(d.getFullYear(), d.getMonth(), 1)
      const startOffset = firstOfMonth.getDay()
      const start = new Date(firstOfMonth)
      start.setDate(start.getDate() - startOffset)

      const lastOfMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0)
      const endOffset = 6 - lastOfMonth.getDay()
      const end = new Date(lastOfMonth)
      end.setDate(end.getDate() + endOffset)
      end.setHours(23, 59, 59)
      return { start, end }
    }
    case 'schedule': {
      const start = new Date(d)
      const end = new Date(d)
      end.setDate(end.getDate() + 30)
      end.setHours(23, 59, 59)
      return { start, end }
    }
  }
}

function navigateDate(
  date: Date,
  view: CalendarViewType,
  direction: 'prev' | 'next'
): Date {
  const d = new Date(date)
  const delta = direction === 'next' ? 1 : -1

  switch (view) {
    case 'day':
      d.setDate(d.getDate() + delta)
      break
    case 'week':
      d.setDate(d.getDate() + delta * 7)
      break
    case 'month':
      d.setMonth(d.getMonth() + delta)
      break
    case 'schedule':
      d.setDate(d.getDate() + delta * 30)
      break
  }

  return d
}

/* Detect initial mobile state */
function getInitialView(): CalendarViewType {
  if (typeof window !== 'undefined' && window.innerWidth < 768) {
    return 'schedule'
  }
  return 'week'
}

/* -- Main CalendarView -- */
export function CalendarView({
  initialEvents,
}: {
  initialEvents: EventWithMember[]
}) {
  const { household, members } = useHousehold()
  const [view, setView] = useState<CalendarViewType>(getInitialView)
  const [currentDate, setCurrentDate] = useState(new Date())
  const [events, setEvents] = useState<EventWithMember[]>(initialEvents)
  const [memberFilter, setMemberFilter] = useState<Set<string>>(
    () => new Set(members.map((m) => m.id))
  )

  const [showEventForm, setShowEventForm] = useState(false)
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null)
  const [defaultSlotDate, setDefaultSlotDate] = useState<Date | undefined>()

  const fetchEvents = useCallback(async () => {
    const { start, end } = getDateRange(currentDate, view)
    const result = await getEvents(
      household.id,
      start.toISOString(),
      end.toISOString()
    )
    if (!result.error) {
      setEvents(result.events as EventWithMember[])
    }
  }, [currentDate, view, household.id])

  useEffect(() => {
    fetchEvents()
  }, [fetchEvents])

  // Realtime sync: re-fetch events on any change to keep member data intact
  const fetchRef = useRef(fetchEvents)
  fetchRef.current = fetchEvents

  useRealtime({
    table: 'events',
    filter: `household_id=eq.${household.id}`,
    onInsert: () => fetchRef.current(),
    onUpdate: () => fetchRef.current(),
    onDelete: () => fetchRef.current(),
    enabled: !!household.id,
  })

  // Filter and expand events
  const filteredEvents = events.filter(
    (e) => !e.member_id || memberFilter.has(e.member_id)
  )

  const { start, end } = getDateRange(currentDate, view)
  const instances = expandRecurringEvents(
    filteredEvents,
    start,
    end
  )

  function handleDateChange(direction: 'prev' | 'next') {
    setCurrentDate(navigateDate(currentDate, view, direction))
  }

  function handleToday() {
    setCurrentDate(new Date())
  }

  function handleMemberFilterChange(memberId: string) {
    setMemberFilter((prev) => {
      const next = new Set(prev)
      if (next.has(memberId)) {
        next.delete(memberId)
      } else {
        next.add(memberId)
      }
      return next
    })
  }

  function handleEventClick(event: Event) {
    setSelectedEvent(event)
  }

  function handleEventInstanceClick(inst: EventInstance) {
    setSelectedEvent(inst.event)
  }

  function handleSlotClick(date: Date) {
    setDefaultSlotDate(date)
    setShowEventForm(true)
  }

  // Swipe navigation for calendar
  const swipeHandlers = useSwipe({
    onSwipeLeft: () => handleDateChange('next'),
    onSwipeRight: () => handleDateChange('prev'),
    threshold: 60,
  })

  const selectedMember = selectedEvent?.member_id
    ? members.find((m) => m.id === selectedEvent.member_id) ?? null
    : null

  return (
    <div className="space-y-3 lg:space-y-4" {...swipeHandlers}>
      <CalendarHeader
        currentDate={currentDate}
        view={view}
        onViewChange={setView}
        onDateChange={handleDateChange}
        onToday={handleToday}
        memberFilter={memberFilter}
        onMemberFilterChange={handleMemberFilterChange}
      />

      {/* Calendar body */}
      {view === 'day' && (
        <DayView
          events={instances}
          currentDate={currentDate}
          members={members}
          onEventClick={handleEventInstanceClick}
          onSlotClick={handleSlotClick}
          timezone={household.timezone}
          location={household.location_zip || household.location_name}
        />
      )}
      {view === 'week' && (
        <WeekViewGrid
          events={instances}
          currentDate={currentDate}
          members={members}
          onEventClick={handleEventClick}
          onSlotClick={handleSlotClick}
          timezone={household.timezone}
        />
      )}
      {view === 'month' && (
        <MonthView
          events={instances}
          currentDate={currentDate}
          members={members}
          onEventClick={handleEventInstanceClick}
          onSlotClick={handleSlotClick}
          timezone={household.timezone}
        />
      )}
      {view === 'schedule' && (
        <ScheduleView
          events={instances}
          currentDate={currentDate}
          members={members}
          onEventClick={handleEventInstanceClick}
          onSlotClick={handleSlotClick}
          timezone={household.timezone}
        />
      )}

      {/* FAB for mobile, header button for desktop */}
      <div className="fixed bottom-20 right-4 lg:bottom-6 lg:right-6 z-40">
        <Button
          onClick={() => {
            setDefaultSlotDate(undefined)
            setShowEventForm(true)
          }}
          className="size-14 rounded-full shadow-lg lg:h-12 lg:w-auto lg:rounded-lg lg:px-4"
        >
          <Plus className="size-6 lg:size-4" />
          <span className="hidden lg:inline lg:ml-1">New Event</span>
        </Button>
      </div>

      {/* Event Form Dialog */}
      {showEventForm && (
        <EventFormDialog
          open={showEventForm}
          onOpenChange={setShowEventForm}
          defaultDate={defaultSlotDate}
          onSaved={fetchEvents}
        />
      )}

      {/* Event Detail Dialog */}
      {selectedEvent && (
        <EventDetailDialog
          open={!!selectedEvent}
          onOpenChange={(isOpen) => {
            if (!isOpen) setSelectedEvent(null)
          }}
          event={selectedEvent}
          member={selectedMember}
          onDeleted={fetchEvents}
          onUpdated={fetchEvents}
        />
      )}
    </div>
  )
}
