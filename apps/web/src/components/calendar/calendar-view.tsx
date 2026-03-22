'use client'

import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { Plus, Calendar, Clock, MapPin, Globe } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useHousehold } from '@/lib/hooks/use-household'
import { useRealtime } from '@/lib/hooks/use-realtime'
import { useSwipe } from '@/lib/hooks/use-swipe'
import { getEvents, getSyncedEvents } from '@/app/(dashboard)/calendar/actions'
import { expandRecurringEvents, type EventInstance } from '@/lib/recurrence'
import { CalendarHeader, type CalendarViewType } from './calendar-header'
import { EventFormDialog } from './event-form'
import { EventDetailDialog } from './event-detail'
import { DayView } from './day-view'
import { WeekView as WeekViewGrid } from './week-view'
import { MonthView } from './month-view'
import { ScheduleView } from './schedule-view'
import type { Event, Member, SyncedEvent } from '@/types/database'

type EventWithMember = Event & { member: Pick<Member, 'id' | 'name' | 'color'> | null }

export type SyncedEventWithCalendar = SyncedEvent & {
  synced_calendar: {
    id: string
    provider: string
    color: string | null
    display_name: string
    is_active: boolean
  } | null
}

export interface SyncedEventInstance {
  syncedEvent: SyncedEventWithCalendar
  instanceStart: Date
  instanceEnd: Date | null
}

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

function formatSyncedDateTime(dateStr: string, allDay: boolean): string {
  const d = new Date(dateStr)
  const dateFormatted = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d)

  if (allDay) return dateFormatted

  const timeFormatted = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)

  return `${dateFormatted} at ${timeFormatted}`
}

function SyncedEventDetailDialog({
  open,
  onOpenChange,
  syncedEvent,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  syncedEvent: SyncedEventWithCalendar
}) {
  const color = syncedEvent.synced_calendar?.color || syncedEvent.provider_color || '#6B7280'
  const provider = syncedEvent.synced_calendar?.provider || 'ics'
  const calendarName = syncedEvent.synced_calendar?.display_name || 'External Calendar'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span
              className="size-4 rounded-full shrink-0"
              style={{ backgroundColor: color }}
            />
            <DialogTitle className="text-lg">{syncedEvent.title}</DialogTitle>
          </div>
          <DialogDescription className="sr-only">Synced event details</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Source badge */}
          <div className="flex items-center gap-2">
            <Globe className="size-4 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">
              From {calendarName}
              {provider === 'google' ? ' (Google)' : ' (ICS)'}
            </span>
            <span className="ml-auto text-[10px] rounded-full bg-muted px-2 py-0.5 text-muted-foreground font-medium">
              Read-only
            </span>
          </div>

          {/* Date/Time */}
          <div className="flex items-start gap-3">
            <Calendar className="size-5 text-muted-foreground mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium">
                {formatSyncedDateTime(syncedEvent.start_time, syncedEvent.all_day)}
              </p>
              {syncedEvent.end_time && (
                <p className="text-sm text-muted-foreground">
                  to {formatSyncedDateTime(syncedEvent.end_time, syncedEvent.all_day)}
                </p>
              )}
              {syncedEvent.all_day && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  <Clock className="size-3 inline mr-1" />
                  All day
                </p>
              )}
            </div>
          </div>

          {/* Location */}
          {syncedEvent.location && (
            <div className="flex items-center gap-3">
              <MapPin className="size-5 text-muted-foreground shrink-0" />
              <span className="text-sm">{syncedEvent.location}</span>
            </div>
          )}

          {/* Description */}
          {syncedEvent.description && (
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-sm whitespace-pre-wrap">{syncedEvent.description}</p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/* -- Main CalendarView -- */
export function CalendarView({
  initialEvents,
  initialSyncedEvents = [],
}: {
  initialEvents: EventWithMember[]
  initialSyncedEvents?: SyncedEventWithCalendar[]
}) {
  const { household, members } = useHousehold()
  const [view, setView] = useState<CalendarViewType>(getInitialView)
  const [currentDate, setCurrentDate] = useState(new Date())
  const [events, setEvents] = useState<EventWithMember[]>(initialEvents)
  const [memberFilter, setMemberFilter] = useState<Set<string>>(
    () => new Set(members.map((m) => m.id))
  )

  const [syncedEvents, setSyncedEvents] = useState<SyncedEventWithCalendar[]>(initialSyncedEvents)

  const [showEventForm, setShowEventForm] = useState(false)
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null)
  const [selectedSyncedEvent, setSelectedSyncedEvent] = useState<SyncedEventWithCalendar | null>(null)
  const [defaultSlotDate, setDefaultSlotDate] = useState<Date | undefined>()

  const fetchEvents = useCallback(async () => {
    const { start, end } = getDateRange(currentDate, view)
    const [result, syncedResult] = await Promise.all([
      getEvents(household.id, start.toISOString(), end.toISOString()),
      getSyncedEvents(household.id, start.toISOString(), end.toISOString()),
    ])
    if (!result.error) {
      setEvents(result.events as EventWithMember[])
    }
    if (!syncedResult.error) {
      setSyncedEvents(syncedResult.syncedEvents as SyncedEventWithCalendar[])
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

  useRealtime({
    table: 'synced_events',
    filter: `household_id=eq.${household.id}`,
    onInsert: () => fetchRef.current(),
    onUpdate: () => fetchRef.current(),
    onDelete: () => fetchRef.current(),
    enabled: !!household.id,
  })

  // Memoize filtered events to avoid re-filtering on unrelated state changes
  const filteredEvents = useMemo(
    () => events.filter((e) => !e.member_id || memberFilter.has(e.member_id)),
    [events, memberFilter]
  )

  const dateRange = useMemo(() => getDateRange(currentDate, view), [currentDate, view])

  // Memoize recurring event expansion (expensive for large event sets)
  const instances = useMemo(
    () => expandRecurringEvents(filteredEvents, dateRange.start, dateRange.end),
    [filteredEvents, dateRange]
  )

  // Memoize synced event conversion
  const syncedInstances = useMemo<EventInstance[]>(
    () =>
      syncedEvents.map((se) => {
        const syntheticEvent: Event = {
          id: `synced-${se.id}`,
          household_id: se.household_id,
          member_id: null,
          title: se.title,
          description: se.description,
          start_time: se.start_time,
          end_time: se.end_time,
          all_day: se.all_day,
          location: se.location,
          color_override: se.synced_calendar?.color || se.provider_color || '#6B7280',
          recurrence_rule: null,
          recurrence_parent_id: null,
          reminder_minutes: null,
          google_event_id: null,
          synced_calendar_id: null,
          created_at: se.last_updated,
          updated_at: se.last_updated,
        }
        return {
          event: syntheticEvent,
          instanceStart: new Date(se.start_time),
          instanceEnd: se.end_time ? new Date(se.end_time) : null,
          isRecurrenceInstance: false,
        }
      }),
    [syncedEvents]
  )

  const allInstances = useMemo(
    () =>
      [...instances, ...syncedInstances].sort(
        (a, b) => a.instanceStart.getTime() - b.instanceStart.getTime()
      ),
    [instances, syncedInstances]
  )

  const handleDateChange = useCallback(
    (direction: 'prev' | 'next') => {
      setCurrentDate((prev) => navigateDate(prev, view, direction))
    },
    [view]
  )

  const handleToday = useCallback(() => {
    setCurrentDate(new Date())
  }, [])

  const handleMemberFilterChange = useCallback((memberId: string) => {
    setMemberFilter((prev) => {
      const next = new Set(prev)
      if (next.has(memberId)) {
        next.delete(memberId)
      } else {
        next.add(memberId)
      }
      return next
    })
  }, [])

  const handleEventClick = useCallback(
    (event: Event) => {
      if (event.id.startsWith('synced-')) {
        const seId = event.id.replace('synced-', '')
        const se = syncedEvents.find((s) => s.id === seId)
        if (se) {
          setSelectedSyncedEvent(se)
          return
        }
      }
      setSelectedEvent(event)
    },
    [syncedEvents]
  )

  const handleEventInstanceClick = useCallback(
    (inst: EventInstance) => {
      handleEventClick(inst.event)
    },
    [handleEventClick]
  )

  const handleSlotClick = useCallback((date: Date) => {
    setDefaultSlotDate(date)
    setShowEventForm(true)
  }, [])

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
          events={allInstances}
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
          events={allInstances}
          currentDate={currentDate}
          members={members}
          onEventClick={handleEventClick}
          onSlotClick={handleSlotClick}
          timezone={household.timezone}
        />
      )}
      {view === 'month' && (
        <MonthView
          events={allInstances}
          currentDate={currentDate}
          members={members}
          onEventClick={handleEventInstanceClick}
          onSlotClick={handleSlotClick}
          timezone={household.timezone}
        />
      )}
      {view === 'schedule' && (
        <ScheduleView
          events={allInstances}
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

      {/* Synced Event Detail Dialog (read-only) */}
      {selectedSyncedEvent && (
        <SyncedEventDetailDialog
          open={!!selectedSyncedEvent}
          onOpenChange={(isOpen) => {
            if (!isOpen) setSelectedSyncedEvent(null)
          }}
          syncedEvent={selectedSyncedEvent}
        />
      )}
    </div>
  )
}
