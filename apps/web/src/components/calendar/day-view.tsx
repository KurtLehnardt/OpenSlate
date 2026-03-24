'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import type { EventInstance } from '@/lib/recurrence'
import type { Event, Member } from '@/types/database'
import type { HourlyForecast } from '@/lib/weather'
import { useHousehold } from '@/lib/hooks/use-household'
import { formatHourLabel as fmtHour, formatTime as fmtTime, getTimeFormat } from '@/lib/time-format'

interface DayViewProps {
  events: EventInstance[]
  currentDate: Date
  members: Member[]
  onEventClick: (event: EventInstance) => void
  onSlotClick: (date: Date) => void
  timezone: string
  location?: string | null
}

const HOUR_HEIGHT = 80
const START_HOUR = 6
const END_HOUR = 22 // 10 PM
const TOTAL_HOURS = END_HOUR - START_HOUR

// formatTime and formatHourLabel are now defined inside the component
// to read the household time format preference

function isToday(date: Date): boolean {
  const now = new Date()
  return (
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear()
  )
}

function getEventPosition(inst: EventInstance): { top: number; height: number } {
  const startHour = inst.instanceStart.getHours() + inst.instanceStart.getMinutes() / 60
  const clampedStart = Math.max(startHour, START_HOUR)

  let endHour: number
  if (inst.instanceEnd) {
    endHour = inst.instanceEnd.getHours() + inst.instanceEnd.getMinutes() / 60
    // If end is midnight (0), treat as end of day
    if (endHour === 0 && inst.instanceEnd.getDate() !== inst.instanceStart.getDate()) {
      endHour = 24
    }
  } else {
    endHour = startHour + 1 // default 1 hour
  }
  const clampedEnd = Math.min(endHour, END_HOUR)

  const top = (clampedStart - START_HOUR) * HOUR_HEIGHT
  const height = Math.max((clampedEnd - clampedStart) * HOUR_HEIGHT, 24)

  return { top, height }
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

export function DayView({
  events,
  currentDate,
  members,
  onEventClick,
  onSlotClick,
  location,
}: DayViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const { household } = useHousehold()
  const tf = getTimeFormat(household.settings)
  const formatHourLabel = (hour: number) => fmtHour(hour, tf)
  const formatTime = (date: Date) => fmtTime(date, tf)

  const allDayEvents = events.filter((inst) => inst.event.all_day)
  const timedEvents = events.filter((inst) => !inst.event.all_day)
  const today = isToday(currentDate)
  const [hourlyWeather, setHourlyWeather] = useState<Map<number, HourlyForecast>>(new Map())

  const fetchHourlyWeather = useCallback(async () => {
    if (!location) return
    try {
      const res = await fetch(`/api/weather?location=${encodeURIComponent(location)}`)
      if (!res.ok) return
      const data = await res.json()
      const map = new Map<number, HourlyForecast>()
      if (data.hourly) {
        for (const h of data.hourly as HourlyForecast[]) {
          map.set(h.hour, h)
        }
      }
      setHourlyWeather(map)
    } catch {
      // silently fail - weather is optional
    }
  }, [location])

  useEffect(() => {
    fetchHourlyWeather()
  }, [fetchHourlyWeather, currentDate])

  // Scroll to current time on mount
  useEffect(() => {
    if (scrollRef.current) {
      const now = new Date()
      const currentHour = now.getHours() + now.getMinutes() / 60
      if (currentHour >= START_HOUR && currentHour <= END_HOUR) {
        const scrollTo = (currentHour - START_HOUR) * HOUR_HEIGHT - 100
        scrollRef.current.scrollTop = Math.max(0, scrollTo)
      } else {
        // Scroll to start of day
        scrollRef.current.scrollTop = 0
      }
    }
  }, [currentDate])

  // Current time position
  const now = new Date()
  const currentTimeHour = now.getHours() + now.getMinutes() / 60
  const showCurrentTimeLine =
    today && currentTimeHour >= START_HOUR && currentTimeHour <= END_HOUR
  const currentTimeTop = (currentTimeHour - START_HOUR) * HOUR_HEIGHT

  return (
    <div className="border rounded-lg overflow-hidden">
      {/* All day events header */}
      {allDayEvents.length > 0 && (
        <div className="border-b p-2 bg-muted/30">
          <p className="text-xs text-muted-foreground mb-1 font-medium">All day</p>
          <div className="space-y-1">
            {allDayEvents.map((inst, i) => {
              const color = getEventColor(inst.event, members)
              const member = getMemberForEvent(inst.event, members)
              return (
                <button
                  key={`allday-${inst.event.id}-${i}`}
                  type="button"
                  onClick={() => onEventClick(inst)}
                  className="block w-full text-left px-3 py-2 rounded-md text-sm font-medium text-white truncate min-h-[36px]"
                  style={{ backgroundColor: color }}
                >
                  {inst.event.title}
                  {member && (
                    <span className="ml-2 text-xs opacity-80">({member.name})</span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Time grid */}
      <div
        ref={scrollRef}
        className="relative overflow-y-auto"
        style={{ maxHeight: 'calc(100vh - 300px)' }}
      >
        <div className="relative" style={{ height: TOTAL_HOURS * HOUR_HEIGHT }}>
          {/* Hour lines and labels */}
          {Array.from({ length: TOTAL_HOURS }, (_, i) => {
            const hour = START_HOUR + i
            const slotDate = new Date(currentDate)
            slotDate.setHours(hour, 0, 0, 0)

            return (
              <div
                key={hour}
                className="absolute left-0 right-0 border-b border-border/50"
                style={{ top: i * HOUR_HEIGHT, height: HOUR_HEIGHT }}
              >
                <div className="flex h-full">
                  <div className="w-16 lg:w-20 shrink-0 text-xs text-muted-foreground pr-2 pt-1 text-right border-r border-border/50">
                    <div>{formatHourLabel(hour)}</div>
                    {hourlyWeather.has(hour) && (
                      <div className="mt-0.5 text-[10px] leading-tight" title={hourlyWeather.get(hour)!.condition.description}>
                        <span aria-hidden="true">{hourlyWeather.get(hour)!.emoji}</span>{' '}
                        {hourlyWeather.get(hour)!.temp}&deg;
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="flex-1 cursor-pointer hover:bg-muted/30 transition-colors"
                    onClick={() => onSlotClick(slotDate)}
                    aria-label={`Create event at ${formatHourLabel(hour)}`}
                  >
                    <span className="sr-only">
                      Click to create event at {formatHourLabel(hour)}
                    </span>
                  </button>
                </div>

                {/* Half-hour line */}
                <div
                  className="absolute left-16 lg:left-20 right-0 border-b border-dashed border-border/30"
                  style={{ top: HOUR_HEIGHT / 2 }}
                />
              </div>
            )
          })}

          {/* Timed events positioned absolutely */}
          {timedEvents.map((inst, i) => {
            const { top, height } = getEventPosition(inst)
            const color = getEventColor(inst.event, members)
            const member = getMemberForEvent(inst.event, members)

            return (
              <button
                key={`timed-${inst.event.id}-${i}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onEventClick(inst)
                }}
                className="absolute left-16 lg:left-20 right-2 rounded-md px-3 py-1.5 text-white text-sm font-medium overflow-hidden hover:brightness-110 transition-all shadow-sm z-10"
                style={{
                  top,
                  height,
                  backgroundColor: color,
                  minHeight: 24,
                }}
              >
                <div className="flex flex-col h-full">
                  <span className="truncate font-semibold">{inst.event.title}</span>
                  <span className="text-xs opacity-90 truncate">
                    {formatTime(inst.instanceStart)}
                    {inst.instanceEnd && ` - ${formatTime(inst.instanceEnd)}`}
                  </span>
                  {member && height > 50 && (
                    <span className="text-xs opacity-75 truncate">{member.name}</span>
                  )}
                  {inst.event.location && height > 70 && (
                    <span className="text-xs opacity-75 truncate">
                      {inst.event.location}
                    </span>
                  )}
                </div>
              </button>
            )
          })}

          {/* Current time indicator */}
          {showCurrentTimeLine && (
            <div
              className="absolute left-14 lg:left-18 right-0 z-20 pointer-events-none"
              style={{ top: currentTimeTop }}
            >
              <div className="flex items-center">
                <div className="size-3 rounded-full bg-red-500 -ml-1.5" />
                <div className="flex-1 h-0.5 bg-red-500" />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
