export type CalendarView = 'month' | 'week' | 'day' | 'schedule'

export type EditMode = 'this' | 'thisAndFollowing' | 'all'

export interface EventInstance {
  id: string
  originalEventId: string
  title: string
  description: string | null
  startTime: Date
  endTime: Date | null
  allDay: boolean
  location: string | null
  color: string | null
  memberId: string | null
  memberName?: string
  memberColor?: string
  isRecurring: boolean
  isException: boolean
  recurrenceRule: string | null
  isSynced: boolean
  syncedCalendarId: string | null
  providerColor?: string
  googleEventId: string | null
}

export interface TimeInterval {
  value: string
  label: string
}

export interface DurationOption {
  minutes: number
  label: string
}

export const DURATION_OPTIONS: DurationOption[] = [
  { minutes: 15, label: '15 min' },
  { minutes: 30, label: '30 min' },
  { minutes: 45, label: '45 min' },
  { minutes: 60, label: '1 hour' },
  { minutes: 90, label: '1.5 hours' },
  { minutes: 120, label: '2 hours' },
]
