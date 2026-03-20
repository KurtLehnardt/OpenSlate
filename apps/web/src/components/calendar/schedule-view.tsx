'use client'

import { useEffect, useRef, useCallback, useState } from 'react'
import { MapPin, Clock } from 'lucide-react'
import type { EventInstance } from '@/lib/recurrence'
import type { Event, Member } from '@/types/database'

interface ScheduleViewProps {
  events: EventInstance[]
  currentDate: Date
  members: Member[]
  onEventClick: (event: EventInstance) => void
  onSlotClick: (date: Date) => void
  timezone: string
}

function formatTime(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

function formatTimeRange(start: Date, end: Date | null): string {
  const startStr = formatTime(start)
  if (!end) return startStr
  return `${startStr} - ${formatTime(end)}`
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getDate() === b.getDate() &&
    a.getMonth() === b.getMonth() &&
    a.getFullYear() === b.getFullYear()
  )
}

function getDayLabel(date: Date): string {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const diffMs = target.getTime() - today.getTime()
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24))

  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Tomorrow'
  if (diffDays === -1) return 'Yesterday'

  // Within the next 6 days, show weekday name + full date
  if (diffDays > 1 && diffDays <= 6) {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    }).format(date)
  }

  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

function getMemberForEvent(event: Event, members: Member[]): Member | undefined {
  if (!event.member_id) return undefined
  return members.find((m) => m.id === event.member_id)
}

function getEventColor(event: Event, members: Member[]): string {
  if (event.color_override) return event.color_override
  const member = getMemberForEvent(event, members)
  return member?.color || '#3B82F6'
}

interface DayGroup {
  date: Date
  label: string
  events: EventInstance[]
}

function groupByDay(events: EventInstance[]): DayGroup[] {
  const groups: DayGroup[] = []
  let currentGroup: DayGroup | null = null

  for (const inst of events) {
    if (!currentGroup || !isSameDay(currentGroup.date, inst.instanceStart)) {
      currentGroup = {
        date: inst.instanceStart,
        label: getDayLabel(inst.instanceStart),
        events: [],
      }
      groups.push(currentGroup)
    }
    currentGroup.events.push(inst)
  }

  return groups
}

export function ScheduleView({
  events,
  currentDate,
  members,
  onEventClick,
  onSlotClick,
}: ScheduleViewProps) {
  const sentinelRef = useRef<HTMLDivElement>(null)
  const [visibleCount, setVisibleCount] = useState(30)

  // Sort events chronologically
  const sorted = [...events].sort(
    (a, b) => a.instanceStart.getTime() - b.instanceStart.getTime()
  )

  const visible = sorted.slice(0, visibleCount)
  const hasMore = visibleCount < sorted.length
  const dayGroups = groupByDay(visible)

  // Infinite scroll: load more when sentinel is visible
  const loadMore = useCallback(() => {
    setVisibleCount((prev) => Math.min(prev + 20, sorted.length))
  }, [sorted.length])

  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel || !hasMore) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          loadMore()
        }
      },
      { threshold: 0.1 }
    )

    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasMore, loadMore])

  // Reset visible count when date changes
  useEffect(() => {
    setVisibleCount(30)
  }, [currentDate])

  if (events.length === 0) {
    return (
      <div className="text-center py-16 text-muted-foreground">
        <Clock className="size-12 mx-auto mb-3 opacity-40" />
        <p className="text-lg font-medium">No events scheduled</p>
        <p className="text-sm mt-1">Events in this period will appear here.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {dayGroups.map((group) => {
        const isGroupToday = isSameDay(group.date, new Date())

        return (
          <div key={group.date.toISOString()}>
            {/* Day header */}
            <div className="flex items-center gap-3 mb-3">
              <h3
                className={`text-sm font-semibold ${
                  isGroupToday
                    ? 'text-primary'
                    : 'text-muted-foreground'
                }`}
              >
                {group.label}
              </h3>
              <div className="flex-1 h-px bg-border" />
            </div>

            {/* Event cards */}
            <div className="space-y-2">
              {group.events.map((inst, i) => {
                const color = getEventColor(inst.event, members)
                const member = getMemberForEvent(inst.event, members)

                return (
                  <button
                    key={`${inst.event.id}-${i}`}
                    type="button"
                    onClick={() => onEventClick(inst)}
                    className="flex items-stretch gap-0 w-full text-left rounded-lg border hover:bg-muted/50 transition-colors overflow-hidden min-h-[56px] active:bg-muted/70"
                  >
                    {/* Colored left border */}
                    <div
                      className="w-1.5 shrink-0 rounded-l-lg"
                      style={{ backgroundColor: color }}
                    />

                    <div className="flex items-center gap-3 flex-1 p-3 min-w-0">
                      <div className="flex-1 min-w-0">
                        {/* Title */}
                        <p className="text-sm font-semibold truncate">
                          {inst.event.title}
                        </p>

                        {/* Time */}
                        <div className="flex items-center gap-1 mt-0.5">
                          <Clock className="size-3 text-muted-foreground shrink-0" />
                          {inst.event.all_day ? (
                            <span className="text-xs text-muted-foreground">All day</span>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {formatTimeRange(inst.instanceStart, inst.instanceEnd)}
                            </span>
                          )}
                        </div>

                        {/* Location */}
                        {inst.event.location && (
                          <div className="flex items-center gap-1 mt-0.5">
                            <MapPin className="size-3 text-muted-foreground shrink-0" />
                            <span className="text-xs text-muted-foreground truncate">
                              {inst.event.location}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Member badge */}
                      {member && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className="size-2.5 rounded-full"
                            style={{ backgroundColor: member.color }}
                          />
                          <span className="text-xs text-muted-foreground whitespace-nowrap">
                            {member.name}
                          </span>
                        </div>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}

      {/* Infinite scroll sentinel */}
      {hasMore && (
        <div ref={sentinelRef} className="flex justify-center py-4">
          <div className="text-sm text-muted-foreground">Loading more events...</div>
        </div>
      )}
    </div>
  )
}
