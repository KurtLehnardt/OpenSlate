'use client'

import { useMemo } from 'react'
import type { EventInstance } from '@/lib/recurrence'
import type { Event, Member } from '@/types/database'

interface MonthViewProps {
  events: EventInstance[]
  currentDate: Date
  members: Member[]
  onEventClick: (event: EventInstance) => void
  onSlotClick: (date: Date) => void
  timezone: string
}

const MAX_VISIBLE_EVENTS = 3
const DAY_HEADERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function isToday(date: Date): boolean {
  const now = new Date()
  return (
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear()
  )
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getDate() === b.getDate() &&
    a.getMonth() === b.getMonth() &&
    a.getFullYear() === b.getFullYear()
  )
}

function getEventColor(event: Event, members: Member[]): string {
  if (event.color_override) return event.color_override
  if (event.member_id) {
    const member = members.find((m) => m.id === event.member_id)
    if (member) return member.color
  }
  return '#3B82F6'
}

function getMonthGrid(year: number, month: number): (Date | null)[] {
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  const startOffset = firstDay.getDay()
  const totalDays = lastDay.getDate()

  const cells: (Date | null)[] = []

  // Days from previous month
  const prevMonthLastDay = new Date(year, month, 0).getDate()
  for (let i = startOffset - 1; i >= 0; i--) {
    cells.push(new Date(year, month - 1, prevMonthLastDay - i))
  }

  // Days in current month
  for (let d = 1; d <= totalDays; d++) {
    cells.push(new Date(year, month, d))
  }

  // Fill remaining to complete 6 rows
  while (cells.length < 42) {
    const nextDay = cells.length - startOffset - totalDays + 1
    cells.push(new Date(year, month + 1, nextDay))
  }

  return cells
}

export function MonthView({
  events,
  currentDate,
  members,
  onEventClick,
  onSlotClick,
}: MonthViewProps) {
  const year = currentDate.getFullYear()
  const month = currentDate.getMonth()
  const cells = useMemo(() => getMonthGrid(year, month), [year, month])

  // Pre-compute events by day index to avoid O(events*cells) filtering per render
  const eventsByDayIndex = useMemo(() => {
    const map = new Map<number, EventInstance[]>()
    for (let idx = 0; idx < cells.length; idx++) {
      const day = cells[idx]
      if (!day) continue
      const dayEvents = events.filter((inst) => isSameDay(inst.instanceStart, day))
      if (dayEvents.length > 0) {
        map.set(idx, dayEvents)
      }
    }
    return map
  }, [events, cells])

  return (
    <div className="border rounded-lg overflow-hidden">
      {/* Day headers */}
      <div className="grid grid-cols-7 border-b">
        {DAY_HEADERS.map((name, i) => (
          <div
            key={`header-${i}`}
            className="p-2 text-center text-xs font-semibold text-muted-foreground bg-muted/30 border-r last:border-r-0"
          >
            {name}
          </div>
        ))}
      </div>

      {/* Date grid - 6 rows */}
      <div className="grid grid-cols-7">
        {cells.map((day, idx) => {
          if (!day) {
            return (
              <div
                key={`empty-${idx}`}
                className="border-r border-b last:border-r-0 min-h-[60px] lg:min-h-[110px] bg-muted/10"
              />
            )
          }

          const isCurrentMonth = day.getMonth() === month
          const dayIsToday = isToday(day)

          const dayEvents = eventsByDayIndex.get(idx) ?? []
          const visibleEvents = dayEvents.slice(0, MAX_VISIBLE_EVENTS)
          const overflowCount = dayEvents.length - MAX_VISIBLE_EVENTS

          return (
            <div
              key={`day-${idx}`}
              className={`border-r border-b last:border-r-0 min-h-[60px] lg:min-h-[110px] p-0.5 lg:p-1 cursor-pointer hover:bg-muted/20 transition-colors ${
                !isCurrentMonth ? 'bg-muted/10' : ''
              }`}
              onClick={() => onSlotClick(day)}
            >
              {/* Date number */}
              <p
                className={`text-xs font-medium mb-1 w-6 h-6 flex items-center justify-center rounded-full mx-auto lg:mx-0 ${
                  dayIsToday
                    ? 'bg-primary text-primary-foreground'
                    : !isCurrentMonth
                      ? 'text-muted-foreground/50'
                      : 'text-foreground'
                }`}
              >
                {day.getDate()}
              </p>

              {/* Event pills - visible on md+ screens */}
              <div className="hidden md:block space-y-0.5">
                {visibleEvents.map((inst, i) => {
                  const color = getEventColor(inst.event, members)
                  return (
                    <button
                      key={`pill-${inst.event.id}-${i}`}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onEventClick(inst)
                      }}
                      className="flex items-center gap-1 w-full text-left rounded px-1 py-0.5 text-[10px] lg:text-xs font-medium truncate min-h-[18px] lg:min-h-[20px] hover:brightness-110 transition-colors"
                      style={{
                        backgroundColor: `${color}20`,
                        borderLeft: `3px solid ${color}`,
                        color: color,
                      }}
                      title={inst.event.title}
                    >
                      <span className="truncate">{inst.event.title}</span>
                    </button>
                  )
                })}
                {overflowCount > 0 && (
                  <p className="text-[10px] text-muted-foreground pl-1 font-medium">
                    +{overflowCount} more
                  </p>
                )}
              </div>

              {/* Colored dots - visible on mobile only */}
              <div className="flex md:hidden gap-1 justify-center flex-wrap mt-0.5">
                {dayEvents.slice(0, 4).map((inst, i) => {
                  const color = getEventColor(inst.event, members)
                  return (
                    <span
                      key={`dot-${inst.event.id}-${i}`}
                      className="size-2 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                      title={inst.event.title}
                    />
                  )
                })}
                {dayEvents.length > 4 && (
                  <span className="text-[8px] text-muted-foreground leading-none">
                    +{dayEvents.length - 4}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
