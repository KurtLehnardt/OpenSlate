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
        weekday: 'short',
        month: 'short',
        day: 'numeric',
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

  const viewOptions: { value: CalendarViewType; label: string; mobileLabel: string }[] = [
    { value: 'day', label: 'Day', mobileLabel: 'D' },
    { value: 'week', label: 'Week', mobileLabel: 'W' },
    { value: 'month', label: 'Month', mobileLabel: 'M' },
    { value: 'schedule', label: 'Schedule', mobileLabel: 'S' },
  ]

  return (
    <div className="space-y-2 lg:space-y-3">
      {/* Top row: navigation + period */}
      <div className="flex items-center justify-between gap-1 lg:gap-2">
        <div className="flex items-center gap-0.5 lg:gap-1">
          <Button
            variant="outline"
            size="icon"
            onClick={() => onDateChange('prev')}
            className="min-h-[44px] min-w-[44px] lg:min-h-[48px] lg:min-w-[48px]"
            aria-label="Previous"
          >
            <ChevronLeft className="size-5" />
          </Button>
          <Button
            variant="outline"
            onClick={onToday}
            className="min-h-[44px] px-3 lg:min-h-[48px] lg:px-4 text-sm"
          >
            Today
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => onDateChange('next')}
            className="min-h-[44px] min-w-[44px] lg:min-h-[48px] lg:min-w-[48px]"
            aria-label="Next"
          >
            <ChevronRight className="size-5" />
          </Button>
        </div>

        <h2 className="text-sm font-semibold lg:text-lg truncate">
          {formatPeriod(currentDate, view)}
        </h2>
      </div>

      {/* View toggle + member filter */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="inline-flex rounded-lg bg-muted p-0.5 lg:p-1">
          {viewOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onViewChange(opt.value)}
              className={`px-2 py-1.5 lg:px-3 text-xs lg:text-sm font-medium rounded-md transition-colors min-h-[36px] min-w-[36px] ${
                view === opt.value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="hidden sm:inline">{opt.label}</span>
              <span className="sm:hidden">{opt.mobileLabel}</span>
            </button>
          ))}
        </div>

        {/* Member filter chips - scrollable on mobile */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {members.map((m) => {
            const active = memberFilter.has(m.id)
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onMemberFilterChange(m.id)}
                className={`inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors min-h-[32px] border whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-transparent text-white'
                    : 'border-border text-muted-foreground bg-background hover:bg-muted'
                }`}
                style={active ? { backgroundColor: m.color } : undefined}
              >
                <span
                  className="size-2 rounded-full shrink-0"
                  style={{ backgroundColor: m.color }}
                />
                <span className="hidden sm:inline">{m.name}</span>
                <span className="sm:hidden">{m.name.charAt(0)}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
