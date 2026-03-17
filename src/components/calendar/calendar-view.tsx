'use client'

import { useState, useCallback, useEffect } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useHousehold } from '@/lib/hooks/use-household'
import { getEvents } from '@/app/(dashboard)/calendar/actions'
import { expandRecurringEvents, type EventInstance } from '@/lib/recurrence'
import { CalendarHeader, type CalendarViewType } from './calendar-header'
import { EventFormDialog } from './event-form'
import { EventDetailDialog } from './event-detail'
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
      const start = new Date(d.getFullYear(), d.getMonth(), 1)
      const end = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59)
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

function isToday(date: Date): boolean {
  const today = new Date()
  return (
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear()
  )
}

function formatTime(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

function formatDayHeader(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    day: 'numeric',
  }).format(date)
}

/* ── Day View ─────────────────────────────────────── */
function DayView({
  instances,
  onEventClick,
  onSlotClick,
  currentDate,
}: {
  instances: EventInstance[]
  onEventClick: (event: Event) => void
  onSlotClick: (date: Date) => void
  currentDate: Date
}) {
  const hours = Array.from({ length: 24 }, (_, i) => i)
  const allDayEvents = instances.filter((inst) => inst.event.all_day)
  const timedEvents = instances.filter((inst) => !inst.event.all_day)

  return (
    <div className="border rounded-lg overflow-hidden">
      {/* All day section */}
      {allDayEvents.length > 0 && (
        <div className="border-b p-2 bg-muted/30">
          <p className="text-xs text-muted-foreground mb-1">All day</p>
          <div className="space-y-1">
            {allDayEvents.map((inst, i) => (
              <button
                key={`${inst.event.id}-${i}`}
                type="button"
                onClick={() => onEventClick(inst.event)}
                className="block w-full text-left px-2 py-1.5 rounded text-xs font-medium text-white truncate min-h-[32px]"
                style={{
                  backgroundColor:
                    inst.event.color_override || '#3B82F6',
                }}
              >
                {inst.event.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Time grid */}
      <div className="relative">
        {hours.map((hour) => {
          const slotDate = new Date(currentDate)
          slotDate.setHours(hour, 0, 0, 0)
          const eventsInHour = timedEvents.filter((inst) => {
            return inst.instanceStart.getHours() === hour
          })

          return (
            <div
              key={hour}
              className="flex border-b last:border-b-0 min-h-[60px] cursor-pointer hover:bg-muted/30"
              onClick={() => onSlotClick(slotDate)}
            >
              <div className="w-16 shrink-0 text-xs text-muted-foreground p-2 text-right border-r">
                {hour === 0
                  ? '12 AM'
                  : hour < 12
                    ? `${hour} AM`
                    : hour === 12
                      ? '12 PM'
                      : `${hour - 12} PM`}
              </div>
              <div className="flex-1 p-1 space-y-1">
                {eventsInHour.map((inst, i) => (
                  <button
                    key={`${inst.event.id}-${i}`}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onEventClick(inst.event)
                    }}
                    className="block w-full text-left px-2 py-1 rounded text-xs font-medium text-white truncate min-h-[28px]"
                    style={{
                      backgroundColor:
                        inst.event.color_override || '#3B82F6',
                    }}
                  >
                    {formatTime(inst.instanceStart)} {inst.event.title}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ── Week View ────────────────────────────────────── */
function WeekView({
  instances,
  onEventClick,
  onSlotClick,
  currentDate,
}: {
  instances: EventInstance[]
  onEventClick: (event: Event) => void
  onSlotClick: (date: Date) => void
  currentDate: Date
}) {
  const weekStart = getWeekStart(currentDate)
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + i)
    return d
  })

  return (
    <div className="border rounded-lg overflow-hidden">
      <div className="grid grid-cols-7 border-b">
        {days.map((day) => (
          <div
            key={day.toISOString()}
            className={`p-2 text-center text-sm font-medium border-r last:border-r-0 ${
              isToday(day)
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted/30'
            }`}
          >
            {formatDayHeader(day)}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 min-h-[400px]">
        {days.map((day) => {
          const dayInstances = instances.filter(
            (inst) =>
              inst.instanceStart.getDate() === day.getDate() &&
              inst.instanceStart.getMonth() === day.getMonth() &&
              inst.instanceStart.getFullYear() === day.getFullYear()
          )
          return (
            <div
              key={day.toISOString()}
              className="border-r last:border-r-0 p-1 cursor-pointer hover:bg-muted/20"
              onClick={() => onSlotClick(day)}
            >
              <div className="space-y-1">
                {dayInstances.map((inst, i) => (
                  <button
                    key={`${inst.event.id}-${i}`}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onEventClick(inst.event)
                    }}
                    className="block w-full text-left px-1.5 py-1 rounded text-xs font-medium text-white truncate min-h-[28px]"
                    style={{
                      backgroundColor:
                        inst.event.color_override || '#3B82F6',
                    }}
                  >
                    {inst.event.all_day
                      ? inst.event.title
                      : `${formatTime(inst.instanceStart)} ${inst.event.title}`}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ── Month View ───────────────────────────────────── */
function MonthView({
  instances,
  onEventClick,
  onSlotClick,
  currentDate,
}: {
  instances: EventInstance[]
  onEventClick: (event: Event) => void
  onSlotClick: (date: Date) => void
  currentDate: Date
}) {
  const year = currentDate.getFullYear()
  const month = currentDate.getMonth()
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  const startOffset = firstDay.getDay()
  const totalDays = lastDay.getDate()

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const cells: (Date | null)[] = []

  for (let i = 0; i < startOffset; i++) cells.push(null)
  for (let d = 1; d <= totalDays; d++) cells.push(new Date(year, month, d))
  while (cells.length % 7 !== 0) cells.push(null)

  return (
    <div className="border rounded-lg overflow-hidden">
      <div className="grid grid-cols-7 border-b">
        {dayNames.map((name) => (
          <div
            key={name}
            className="p-2 text-center text-xs font-medium text-muted-foreground bg-muted/30 border-r last:border-r-0"
          >
            {name}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((day, idx) => {
          if (!day) {
            return (
              <div
                key={`empty-${idx}`}
                className="border-r border-b last:border-r-0 min-h-[80px] lg:min-h-[100px] bg-muted/10"
              />
            )
          }

          const dayInstances = instances.filter(
            (inst) =>
              inst.instanceStart.getDate() === day.getDate() &&
              inst.instanceStart.getMonth() === day.getMonth() &&
              inst.instanceStart.getFullYear() === day.getFullYear()
          )

          return (
            <div
              key={day.toISOString()}
              className="border-r border-b last:border-r-0 min-h-[80px] lg:min-h-[100px] p-1 cursor-pointer hover:bg-muted/20"
              onClick={() => onSlotClick(day)}
            >
              <p
                className={`text-xs font-medium mb-1 w-6 h-6 flex items-center justify-center rounded-full ${
                  isToday(day)
                    ? 'bg-primary text-primary-foreground'
                    : ''
                }`}
              >
                {day.getDate()}
              </p>
              <div className="space-y-0.5">
                {dayInstances.slice(0, 3).map((inst, i) => (
                  <button
                    key={`${inst.event.id}-${i}`}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onEventClick(inst.event)
                    }}
                    className="block w-full text-left px-1 py-0.5 rounded text-[10px] lg:text-xs font-medium text-white truncate min-h-[20px]"
                    style={{
                      backgroundColor:
                        inst.event.color_override || '#3B82F6',
                    }}
                  >
                    {inst.event.title}
                  </button>
                ))}
                {dayInstances.length > 3 && (
                  <p className="text-[10px] text-muted-foreground pl-1">
                    +{dayInstances.length - 3} more
                  </p>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ── Schedule View ────────────────────────────────── */
function ScheduleView({
  instances,
  onEventClick,
}: {
  instances: EventInstance[]
  onEventClick: (event: Event) => void
}) {
  if (instances.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        <p>No events in this period.</p>
      </div>
    )
  }

  // Group by date
  const groups: Map<string, EventInstance[]> = new Map()
  for (const inst of instances) {
    const key = inst.instanceStart.toDateString()
    const arr = groups.get(key) ?? []
    arr.push(inst)
    groups.set(key, arr)
  }

  return (
    <div className="space-y-4">
      {Array.from(groups.entries()).map(([dateKey, dayInstances]) => (
        <div key={dateKey}>
          <h3 className="text-sm font-semibold text-muted-foreground mb-2">
            {new Intl.DateTimeFormat('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            }).format(dayInstances[0].instanceStart)}
          </h3>
          <div className="space-y-2">
            {dayInstances.map((inst, i) => (
              <button
                key={`${inst.event.id}-${i}`}
                type="button"
                onClick={() => onEventClick(inst.event)}
                className="flex items-center gap-3 w-full text-left p-3 rounded-lg border hover:bg-muted/50 transition-colors min-h-[56px]"
              >
                <span
                  className="size-3 rounded-full shrink-0"
                  style={{
                    backgroundColor:
                      inst.event.color_override || '#3B82F6',
                  }}
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">
                    {inst.event.title}
                  </p>
                  {!inst.event.all_day && (
                    <p className="text-xs text-muted-foreground">
                      {formatTime(inst.instanceStart)}
                      {inst.instanceEnd &&
                        ` - ${formatTime(inst.instanceEnd)}`}
                    </p>
                  )}
                  {inst.event.all_day && (
                    <p className="text-xs text-muted-foreground">All day</p>
                  )}
                </div>
                {inst.event.location && (
                  <span className="text-xs text-muted-foreground truncate max-w-[120px]">
                    {inst.event.location}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/* ── Main CalendarView ────────────────────────────── */
export function CalendarView({
  initialEvents,
}: {
  initialEvents: EventWithMember[]
}) {
  const { household, members } = useHousehold()
  const [view, setView] = useState<CalendarViewType>('week')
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

  function handleSlotClick(date: Date) {
    setDefaultSlotDate(date)
    setShowEventForm(true)
  }

  const selectedMember = selectedEvent?.member_id
    ? members.find((m) => m.id === selectedEvent.member_id) ?? null
    : null

  return (
    <div className="space-y-4">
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
          instances={instances}
          onEventClick={handleEventClick}
          onSlotClick={handleSlotClick}
          currentDate={currentDate}
        />
      )}
      {view === 'week' && (
        <WeekView
          instances={instances}
          onEventClick={handleEventClick}
          onSlotClick={handleSlotClick}
          currentDate={currentDate}
        />
      )}
      {view === 'month' && (
        <MonthView
          instances={instances}
          onEventClick={handleEventClick}
          onSlotClick={handleSlotClick}
          currentDate={currentDate}
        />
      )}
      {view === 'schedule' && (
        <ScheduleView
          instances={instances}
          onEventClick={handleEventClick}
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
