'use client'

import { Button } from '@/components/ui/button'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useHousehold } from '@/lib/hooks/use-household'

export type CalendarViewType = 'day' | 'week' | 'month' | 'schedule'

function formatPeriod(date: Date, view: CalendarViewType): string {
  const fmt = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })

  switch (view) {
    case 'day': {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }).format(date)
    }
    case 'week': {
      const start = new Date(date)
      start.setDate(start.getDate() - start.getDay())
      const end = new Date(start)
      end.setDate(end.getDate() + 6)

      const startFmt = new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
      }).format(start)
      const endFmt = new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(end)

      return `${startFmt} - ${endFmt}`
    }
    case 'month':
    case 'schedule':
      return fmt.format(date)
  }
}

export function CalendarHeader({
  currentDate,
  view,
  onViewChange,
  onDateChange,
  onToday,
  memberFilter,
  onMemberFilterChange,
}: {
  currentDate: Date
  view: CalendarViewType
  onViewChange: (view: CalendarViewType) => void
  onDateChange: (direction: 'prev' | 'next') => void
  onToday: () => void
  memberFilter: Set<string>
  onMemberFilterChange: (memberId: string) => void
}) {
  const { members } = useHousehold()

  const viewOptions: { value: CalendarViewType; label: string }[] = [
    { value: 'day', label: 'Day' },
    { value: 'week', label: 'Week' },
    { value: 'month', label: 'Month' },
    { value: 'schedule', label: 'Schedule' },
  ]

  return (
    <div className="space-y-3">
      {/* Top row: navigation + period */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            onClick={() => onDateChange('prev')}
            className="min-h-[48px] min-w-[48px]"
            aria-label="Previous"
          >
            <ChevronLeft className="size-5" />
          </Button>
          <Button
            variant="outline"
            onClick={onToday}
            className="min-h-[48px] px-4"
          >
            Today
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => onDateChange('next')}
            className="min-h-[48px] min-w-[48px]"
            aria-label="Next"
          >
            <ChevronRight className="size-5" />
          </Button>
        </div>

        <h2 className="text-base font-semibold lg:text-lg truncate">
          {formatPeriod(currentDate, view)}
        </h2>
      </div>

      {/* View toggle */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="inline-flex rounded-lg bg-muted p-1">
          {viewOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onViewChange(opt.value)}
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors min-h-[36px] ${
                view === opt.value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Member filter chips */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {members.map((m) => {
            const active = memberFilter.has(m.id)
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onMemberFilterChange(m.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-colors min-h-[32px] border ${
                  active
                    ? 'border-transparent text-white'
                    : 'border-border text-muted-foreground bg-background hover:bg-muted'
                }`}
                style={active ? { backgroundColor: m.color } : undefined}
              >
                <span
                  className="size-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: m.color }}
                />
                {m.name}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
