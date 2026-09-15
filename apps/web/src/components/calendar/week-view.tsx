'use client'

import { memo, useEffect, useRef, useMemo, useState } from 'react'
import type { EventInstance } from '@/lib/recurrence'
import type { Event, Member } from '@/types/database'
import { useHousehold } from '@/lib/hooks/use-household'
import { formatHourLabel as fmtHour, formatHourLabelShort as fmtHourShort, formatTime as fmtTime, getTimeFormat } from '@/lib/time-format'

/* -- Constants -- */
const HOUR_HEIGHT = 80
const START_HOUR = 0
const END_HOUR = 24
const TOTAL_HOURS = END_HOUR - START_HOUR
const DEFAULT_SCROLL_HOUR = 8

/* -- Helpers -- */
function getWeekStart(date: Date): Date {
  const d = new Date(date)
  d.setDate(d.getDate() - d.getDay())
  d.setHours(0, 0, 0, 0)
  return d
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getDate() === b.getDate() &&
    a.getMonth() === b.getMonth() &&
    a.getFullYear() === b.getFullYear()
  )
}

function isToday(date: Date): boolean {
  return isSameDay(date, new Date())
}

function formatDayHeader(date: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    day: 'numeric',
    timeZone: tz,
  }).format(date)
}

function formatDayHeaderMobile(date: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'narrow',
    day: 'numeric',
    timeZone: tz,
  }).format(date)
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

/** Returns top offset (px) and height (px) for an event within the visible grid. */
function getEventPosition(
  start: Date,
  end: Date | null,
  dayDate: Date
): { top: number; height: number } {
  const dayStart = new Date(dayDate)
  dayStart.setHours(START_HOUR, 0, 0, 0)
  const dayEnd = new Date(dayDate)
  dayEnd.setHours(END_HOUR, 0, 0, 0)

  const effectiveStart = start < dayStart ? dayStart : start
  const effectiveEnd = end
    ? end > dayEnd
      ? dayEnd
      : end
    : new Date(start.getTime() + 60 * 60 * 1000) // default 1hr if no end

  const startMinutes =
    (effectiveStart.getTime() - dayStart.getTime()) / (1000 * 60)
  const endMinutes =
    (effectiveEnd.getTime() - dayStart.getTime()) / (1000 * 60)

  const pxPerMinute = HOUR_HEIGHT / 60
  const top = clamp(startMinutes * pxPerMinute, 0, TOTAL_HOURS * HOUR_HEIGHT)
  const height = clamp(
    (endMinutes - startMinutes) * pxPerMinute,
    20,
    TOTAL_HOURS * HOUR_HEIGHT - top
  )

  return { top, height }
}

/** Compute overlap columns for events in a single day. */
function layoutOverlaps(
  events: EventInstance[]
): { instance: EventInstance; col: number; totalCols: number }[] {
  if (events.length === 0) return []

  // Sort by start time, then by duration (longer first)
  const sorted = [...events].sort((a, b) => {
    const diff = a.instanceStart.getTime() - b.instanceStart.getTime()
    if (diff !== 0) return diff
    const aDur = (a.instanceEnd?.getTime() ?? a.instanceStart.getTime() + 3600000) - a.instanceStart.getTime()
    const bDur = (b.instanceEnd?.getTime() ?? b.instanceStart.getTime() + 3600000) - b.instanceStart.getTime()
    return bDur - aDur
  })

  const columns: { instance: EventInstance; col: number; endTime: number }[] = []

  for (const inst of sorted) {
    const start = inst.instanceStart.getTime()
    const end = inst.instanceEnd?.getTime() ?? start + 3600000

    // Find first column where this event doesn't overlap
    let col = 0
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const conflict = columns.find(
        (c) => c.col === col && c.endTime > start
      )
      if (!conflict) break
      col++
    }

    columns.push({ instance: inst, col, endTime: end })
  }

  // Determine total columns needed for each group of overlapping events
  const result: { instance: EventInstance; col: number; totalCols: number }[] = []

  for (const item of columns) {
    const start = item.instance.instanceStart.getTime()
    const end = item.instance.instanceEnd?.getTime() ?? start + 3600000

    // Ensure non-zero duration for overlap calculation
    const effectiveEnd = end <= start ? start + 1800000 : end

    const overlapping = columns.filter((c) => {
      const cStart = c.instance.instanceStart.getTime()
      const cEnd = c.instance.instanceEnd?.getTime() ?? cStart + 3600000
      const cEffectiveEnd = cEnd <= cStart ? cStart + 1800000 : cEnd
      return cStart < effectiveEnd && cEffectiveEnd > start
    })

    const totalCols = Math.max(1, ...overlapping.map((c) => c.col + 1))

    result.push({
      instance: item.instance,
      col: item.col,
      totalCols,
    })
  }

  return result
}

function getMemberInitial(members: Member[], memberId: string | null): string {
  if (!memberId) return '?'
  const m = members.find((mem) => mem.id === memberId)
  return m ? m.name.charAt(0).toUpperCase() : '?'
}

function getMemberColor(members: Member[], memberId: string | null): string {
  if (!memberId) return '#3B82F6'
  const m = members.find((mem) => mem.id === memberId)
  return m?.color ?? '#3B82F6'
}

/** Get all assigned member colors for an event (from event_members junction or fallback to member_id). */
function getEventMemberColors(event: Event, members: Member[]): string[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const em = (event as any).event_members as Array<{ member_id: string; member?: { color: string } }> | undefined
  if (em && em.length > 0) {
    return em.map((e) => e.member?.color ?? getMemberColor(members, e.member_id))
  }
  // Fallback to single member_id
  return [getMemberColor(members, event.member_id)]
}

function getEventMemberInitials(event: Event, members: Member[]): string[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const em = (event as any).event_members as Array<{ member_id: string; member?: { name: string } }> | undefined
  if (em && em.length > 0) {
    return em.map((e) => e.member?.name?.charAt(0).toUpperCase() ?? getMemberInitial(members, e.member_id))
  }
  return [getMemberInitial(members, event.member_id)]
}

/**
 * Owns the once-a-minute clock so that moving a 2px line does not re-render the
 * entire week grid (~460 nodes, 168 Date objects and 14 Intl formatters).
 */
function CurrentTimeLine({ gutterWidth }: { gutterWidth: number }) {
  const [top, setTop] = useState<number | null>(null)

  useEffect(() => {
    function tick() {
      const now = new Date()
      const hours = now.getHours() + now.getMinutes() / 60
      setTop(
        hours < START_HOUR || hours > END_HOUR
          ? null
          : (hours - START_HOUR) * HOUR_HEIGHT
      )
    }
    tick()
    const interval = setInterval(tick, 60_000)
    return () => clearInterval(interval)
  }, [])

  if (top === null) return null

  return (
    <div
      className="absolute pointer-events-none z-20"
      style={{ top, left: gutterWidth, right: 0 }}
    >
      <div className="relative w-full">
        <div className="absolute -left-1.5 -top-1.5 size-3 rounded-full bg-red-500" />
        <div className="w-full h-0.5 bg-red-500" />
      </div>
    </div>
  )
}

/* -- Props -- */
export interface WeekViewProps {
  events: EventInstance[]
  currentDate: Date
  members: Member[]
  onEventClick: (event: Event) => void
  onSlotClick: (date: Date) => void
  timezone: string
}

/* -- Component -- */
/**
 * Memoised at the boundary. calendar-view.tsx already wraps the props it
 * passes down in useMemo/useCallback, but without React.memo here every one of
 * those hooks was wasted: the child re-rendered on each parent render anyway.
 */
export const WeekView = memo(function WeekView({
  events,
  currentDate,
  members,
  onEventClick,
  onSlotClick,
  timezone,
}: WeekViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [isMobile, setIsMobile] = useState(false)
  const { household } = useHousehold()
  const tf = getTimeFormat(household.settings)

  // Time formatting using household preference
  const formatHourLabel = (hour: number) => fmtHour(hour, tf)
  const formatHourLabelShort = (hour: number) => fmtHourShort(hour, tf)
  const formatTime = (date: Date, tz: string) => fmtTime(date, tf, tz)

  // Detect mobile
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  // Scroll to current time on mount (centered in viewport)
  useEffect(() => {
    if (scrollRef.current) {
      const now = new Date()
      const currentHour = now.getHours() + now.getMinutes() / 60
      if (currentHour >= START_HOUR && currentHour <= END_HOUR) {
        // Center current time in the viewport
        const viewportHeight = scrollRef.current.clientHeight
        const scrollTo = (currentHour - START_HOUR) * HOUR_HEIGHT - viewportHeight / 2
        scrollRef.current.scrollTop = Math.max(0, scrollTo)
      } else {
        scrollRef.current.scrollTop = (DEFAULT_SCROLL_HOUR - START_HOUR) * HOUR_HEIGHT
      }
    }
  }, []) // Only on mount

  const weekStart = useMemo(() => getWeekStart(currentDate), [currentDate])
  const allDays = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart)
      d.setDate(d.getDate() + i)
      return d
    })
  }, [weekStart])

  // On mobile, show 3 days centered on today or current day
  const days = useMemo(() => {
    if (!isMobile) return allDays
    // Find index of current date within the week, center around it
    const todayIdx = allDays.findIndex((d) => isSameDay(d, currentDate))
    const centerIdx = todayIdx >= 0 ? todayIdx : 0
    const startIdx = Math.max(0, Math.min(centerIdx - 1, 4))
    return allDays.slice(startIdx, startIdx + 3)
  }, [isMobile, allDays, currentDate])

  const dayCount = days.length

  // Group events by day
  const { allDayByDay, timedByDay } = useMemo(() => {
    const allDay: Map<number, EventInstance[]> = new Map()
    const timed: Map<number, EventInstance[]> = new Map()

    for (let i = 0; i < dayCount; i++) {
      allDay.set(i, [])
      timed.set(i, [])
    }

    for (const inst of events) {
      for (let i = 0; i < dayCount; i++) {
        if (isSameDay(inst.instanceStart, days[i])) {
          if (inst.event.all_day) {
            allDay.get(i)!.push(inst)
          } else {
            timed.get(i)!.push(inst)
          }
          break
        }
      }
    }

    return { allDayByDay: allDay, timedByDay: timed }
  }, [events, days, dayCount])

  const hasAllDay = useMemo(() => {
    for (const arr of allDayByDay.values()) {
      if (arr.length > 0) return true
    }
    return false
  }, [allDayByDay])

  const todayIndex = useMemo(() => {
    return days.findIndex((d) => isToday(d))
  }, [days])

  // Overlap layout is O(n^2) per day. It used to be called inline in the JSX,
  // once per day column on EVERY render — ~1,400 comparisons a render, and the
  // 60s clock tick made that ~84,000 comparisons an hour while sitting idle.
  const laidByDay = useMemo(() => {
    const out = new Map<number, ReturnType<typeof layoutOverlaps>>()
    for (let i = 0; i < dayCount; i++) {
      out.set(i, layoutOverlaps(timedByDay.get(i) ?? []))
    }
    return out
  }, [timedByDay, dayCount])

  // Hours array for time labels
  const hours = useMemo(
    () => Array.from({ length: TOTAL_HOURS }, (_, i) => START_HOUR + i),
    []
  )

  const gutterWidth = isMobile ? 40 : 60
  const gridCols = `${gutterWidth}px repeat(${dayCount}, 1fr)`

  return (
    <div className="border rounded-lg overflow-hidden flex flex-col" style={{ height: 'calc(100vh - 200px)' }}>
      {/* Sticky header */}
      <div className="shrink-0">
        {/* Day column headers */}
        <div className="grid border-b" style={{ gridTemplateColumns: gridCols }}>
          {/* Time gutter header */}
          <div className="border-r bg-muted/30" />
          {days.map((day) => (
            <div
              key={day.toISOString()}
              className={`p-1.5 lg:p-2 text-center text-xs lg:text-sm font-medium border-r last:border-r-0 wall:text-lg ${
                isToday(day)
                  ? 'bg-primary/10 text-primary font-bold'
                  : 'bg-muted/30'
              }`}
            >
              <span className={`${isToday(day) ? 'bg-primary text-primary-foreground rounded-full px-1.5 py-0.5 lg:px-2' : ''}`}>
                <span className="hidden md:inline">{formatDayHeader(day, timezone)}</span>
                <span className="md:hidden">{formatDayHeaderMobile(day, timezone)}</span>
              </span>
            </div>
          ))}
        </div>

        {/* All-day events row */}
        {hasAllDay && (
          <div className="grid border-b" style={{ gridTemplateColumns: gridCols }}>
            <div className="border-r bg-muted/30 flex items-center justify-end pr-1 lg:pr-2">
              <span className="text-[9px] lg:text-[10px] text-muted-foreground">ALL DAY</span>
            </div>
            {days.map((day, i) => {
              const dayAllDay = allDayByDay.get(i) ?? []
              return (
                <div
                  key={`allday-${day.toISOString()}`}
                  className={`border-r last:border-r-0 p-0.5 lg:p-1 min-h-[32px] lg:min-h-[36px] ${
                    isToday(day) ? 'bg-primary/5' : ''
                  }`}
                >
                  {dayAllDay.map((inst, idx) => {
                    const color =
                      inst.event.color_override ||
                      getMemberColor(members, inst.event.member_id)
                    return (
                      <button
                        key={`${inst.event.id}-${idx}`}
                        type="button"
                        onClick={() => onEventClick(inst.event)}
                        className="block w-full text-left px-1 lg:px-2 py-0.5 lg:py-1 rounded text-[10px] lg:text-xs font-medium text-white truncate mb-0.5 min-h-[24px]"
                        style={{ backgroundColor: color }}
                      >
                        {inst.event.title}
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Scrollable time grid */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto overflow-x-hidden relative">
        <div
          className="grid relative"
          style={{
            gridTemplateColumns: gridCols,
            height: TOTAL_HOURS * HOUR_HEIGHT,
          }}
        >
          {/* Time labels column */}
          <div className="relative border-r">
            {hours.map((hour) => (
              <div
                key={hour}
                className="absolute w-full text-right pr-1 lg:pr-2 text-[10px] lg:text-xs text-muted-foreground wall:text-sm"
                style={{
                  top: (hour - START_HOUR) * HOUR_HEIGHT,
                  height: HOUR_HEIGHT,
                }}
              >
                <span className="relative -top-2">
                  <span className="hidden md:inline">{formatHourLabel(hour)}</span>
                  <span className="md:hidden">{formatHourLabelShort(hour)}</span>
                </span>
              </div>
            ))}
          </div>

          {/* Day columns */}
          {days.map((day, dayIndex) => {
            const laid = laidByDay.get(dayIndex) ?? []

            return (
              <div
                key={day.toISOString()}
                className={`relative border-r last:border-r-0 ${
                  isToday(day) ? 'bg-primary/5' : ''
                }`}
              >
                {/* Hour grid lines */}
                {hours.map((hour) => {
                  const slotDate = new Date(day)
                  slotDate.setHours(hour, 0, 0, 0)
                  return (
                    <div
                      key={hour}
                      className="absolute w-full border-t border-border/50 cursor-pointer hover:bg-muted/30 transition-colors"
                      style={{
                        top: (hour - START_HOUR) * HOUR_HEIGHT,
                        height: HOUR_HEIGHT,
                      }}
                      onClick={() => onSlotClick(slotDate)}
                    >
                      {/* Half-hour line */}
                      <div
                        className="absolute w-full border-t border-border/20"
                        style={{ top: HOUR_HEIGHT / 2 }}
                      />
                    </div>
                  )
                })}

                {/* Event bars */}
                {laid.map(({ instance: inst, col, totalCols }, idx) => {
                  const { top, height } = getEventPosition(
                    inst.instanceStart,
                    inst.instanceEnd,
                    day
                  )
                  const memberColors = getEventMemberColors(inst.event, members)
                  const memberInitials = getEventMemberInitials(inst.event, members)
                  const color =
                    inst.event.color_override || memberColors[0]

                  const widthPercent = 100 / totalCols
                  const leftPercent = col * widthPercent

                  return (
                    <button
                      key={`${inst.event.id}-${idx}`}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onEventClick(inst.event)
                      }}
                      className="absolute rounded-md px-1 py-0.5 lg:px-1.5 lg:py-1 text-white overflow-hidden cursor-pointer hover:brightness-110 transition-all shadow-sm z-10 text-left min-h-[24px]"
                      style={{
                        top,
                        height,
                        left: `calc(${leftPercent}% + 1px)`,
                        width: `calc(${widthPercent}% - 2px)`,
                        backgroundColor: color,
                      }}
                    >
                      <div className="flex items-start gap-0.5 lg:gap-1 h-full">
                        {/* Member avatar circles */}
                        <div className="shrink-0 hidden sm:flex items-center -space-x-1">
                          {memberInitials.slice(0, 3).map((initial, i) => (
                            <span
                              key={i}
                              className="size-4 lg:size-5 rounded-full flex items-center justify-center text-[8px] lg:text-[10px] font-bold wall:size-6 wall:text-xs border border-white/40"
                              style={{ backgroundColor: memberColors[i] ?? color, zIndex: 3 - i }}
                            >
                              {initial}
                            </span>
                          ))}
                          {memberInitials.length > 3 && (
                            <span className="size-4 lg:size-5 rounded-full bg-white/30 flex items-center justify-center text-[7px] lg:text-[9px] font-bold">
                              +{memberInitials.length - 3}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1 overflow-hidden">
                          <p className="text-[10px] lg:text-xs font-semibold truncate wall:text-sm leading-tight">
                            {inst.event.title}
                          </p>
                          {height > 36 && (
                            <p className="text-[9px] lg:text-[10px] opacity-80 truncate wall:text-xs leading-tight">
                              {formatTime(inst.instanceStart, timezone)}
                              {inst.instanceEnd &&
                                ` - ${formatTime(inst.instanceEnd, timezone)}`}
                            </p>
                          )}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            )
          })}

          {/* Current time indicator -- red line */}
          {todayIndex >= 0 && <CurrentTimeLine gutterWidth={gutterWidth} />}
        </div>
      </div>
    </div>
  )
})
