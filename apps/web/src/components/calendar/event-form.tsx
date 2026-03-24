'use client'

import { useState, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ColorPicker } from '@/components/ui/color-picker'
import { useHousehold } from '@/lib/hooks/use-household'
import { createEvent, updateEvent } from '@/app/(dashboard)/calendar/actions'
import { buildRRule } from '@/lib/recurrence'
import type { Event } from '@/types/database'

type RecurrenceType = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom'

function formatDateForInput(dateStr: string): string {
  const d = new Date(dateStr)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatTimeForInput(dateStr: string): string {
  const d = new Date(dateStr)
  const h = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${h}:${min}`
}

function formatDateDefault(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function generate5MinIntervals(): { value: string; label: string }[] {
  const intervals = []
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 5) {
      const value = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
      const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h
      const ampm = h < 12 ? 'AM' : 'PM'
      const label = `${hour12}:${String(m).padStart(2, '0')} ${ampm}`
      intervals.push({ value, label })
    }
  }
  return intervals
}

function roundTo5Min(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const rounded = Math.round(m / 5) * 5
  if (rounded >= 60) {
    const newH = (h + 1) % 24
    return `${String(newH).padStart(2, '0')}:00`
  }
  return `${String(h).padStart(2, '0')}:${String(rounded).padStart(2, '0')}`
}

function addMinutesToTime(time: string, minutes: number): { time: string; crossesMidnight: boolean } {
  const [h, m] = time.split(':').map(Number)
  const totalMin = h * 60 + m + minutes
  const crossesMidnight = totalMin >= 24 * 60
  const newH = Math.floor(totalMin / 60) % 24
  const newM = totalMin % 60
  return {
    time: `${String(newH).padStart(2, '0')}:${String(newM).padStart(2, '0')}`,
    crossesMidnight,
  }
}

function parseRecurrenceType(rule: string | null): RecurrenceType {
  if (!rule) return 'none'
  const upper = rule.toUpperCase()
  if (upper.includes('FREQ=DAILY') && !upper.includes('INTERVAL=')) return 'daily'
  if (upper.includes('FREQ=WEEKLY') && !upper.includes('INTERVAL=')) return 'weekly'
  if (upper.includes('FREQ=MONTHLY') && !upper.includes('INTERVAL=')) return 'monthly'
  if (upper.includes('FREQ=YEARLY') && !upper.includes('INTERVAL=')) return 'yearly'
  return 'custom'
}

export function EventFormDialog({
  open,
  onOpenChange,
  event,
  defaultDate,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  event?: Event
  defaultDate?: Date
  onSaved: () => void
}) {
  const { household, members } = useHousehold()
  const isEditing = !!event

  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [allDay, setAllDay] = useState(event?.all_day ?? false)
  const [memberId, setMemberId] = useState(event?.member_id ?? '')
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>(
    event?.member_id ? [event.member_id] : []
  )
  const [colorOverride, setColorOverride] = useState(event?.color_override ?? '')
  const [useCustomColor, setUseCustomColor] = useState(!!event?.color_override)
  const [recurrence, setRecurrence] = useState<RecurrenceType>(
    parseRecurrenceType(event?.recurrence_rule ?? null)
  )
  // Custom recurrence fields
  const [customFreq, setCustomFreq] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'>('WEEKLY')
  const [customInterval, setCustomInterval] = useState('1')
  const [customCount, setCustomCount] = useState('')
  const [reminderMinutes, setReminderMinutes] = useState<string>(
    event?.reminder_minutes != null ? String(event.reminder_minutes) : 'none'
  )

  const initialDateStr = event
    ? formatDateForInput(event.start_time)
    : defaultDate
      ? formatDateDefault(defaultDate)
      : formatDateDefault(new Date())

  const initialEndDateStr = event?.end_time
    ? formatDateForInput(event.end_time)
    : initialDateStr

  const [startDate, setStartDate] = useState(initialDateStr)
  const [endDate, setEndDate] = useState(initialEndDateStr)
  const endDateManuallySet = useRef(false)

  // Default event duration from household settings
  const householdSettings = (household.settings && typeof household.settings === 'object' && !Array.isArray(household.settings))
    ? (household.settings as Record<string, unknown>)
    : {}
  const defaultDurationMinutes = typeof householdSettings.default_event_duration_minutes === 'number'
    ? householdSettings.default_event_duration_minutes
    : 60

  const timeIntervals = useMemo(() => generate5MinIntervals(), [])

  const initialStartTime = event ? roundTo5Min(formatTimeForInput(event.start_time)) : '09:00'
  const initialEndTime = event?.end_time
    ? roundTo5Min(formatTimeForInput(event.end_time))
    : addMinutesToTime('09:00', defaultDurationMinutes).time

  const [startTime, setStartTime] = useState(initialStartTime)
  const [endTime, setEndTime] = useState(initialEndTime)
  const endTimeManuallySet = useRef(false)

  function handleStartTimeChange(newStart: string) {
    setStartTime(newStart)
    // Auto-set end time based on default duration (only if user hasn't manually changed it)
    if (!endTimeManuallySet.current) {
      const result = addMinutesToTime(newStart, defaultDurationMinutes)
      setEndTime(result.time)
      // If end time crosses midnight, bump end date to next day
      if (result.crossesMidnight) {
        const nextDay = new Date(startDate + 'T12:00:00')
        nextDay.setDate(nextDay.getDate() + 1)
        setEndDate(nextDay.toISOString().split('T')[0])
      }
    }
  }

  function buildRecurrenceRule(): string | null {
    switch (recurrence) {
      case 'none':
        return null
      case 'daily':
        return 'RRULE:FREQ=DAILY'
      case 'weekly':
        return 'RRULE:FREQ=WEEKLY'
      case 'monthly':
        return 'RRULE:FREQ=MONTHLY'
      case 'yearly':
        return 'RRULE:FREQ=YEARLY'
      case 'custom':
        return buildRRule({
          frequency: customFreq,
          interval: parseInt(customInterval) || 1,
          count: customCount ? parseInt(customCount) : undefined,
        })
      default:
        return null
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    const form = e.currentTarget
    const formData = new FormData()

    // startDate and endDate come from controlled state

    let startTimeISO: string
    let endTimeISO: string

    if (allDay) {
      startTimeISO = new Date(`${startDate}T00:00:00`).toISOString()
      endTimeISO = new Date(`${endDate}T23:59:59`).toISOString()
    } else {
      startTimeISO = new Date(`${startDate}T${startTime}:00`).toISOString()
      endTimeISO = new Date(`${endDate}T${endTime}:00`).toISOString()
    }

    formData.set('householdId', household.id)
    formData.set('title', (form.elements.namedItem('title') as HTMLInputElement).value)
    formData.set(
      'description',
      (form.elements.namedItem('description') as HTMLTextAreaElement).value
    )
    formData.set('start_time', startTimeISO)
    formData.set('end_time', endTimeISO)
    formData.set('all_day', String(allDay))
    formData.set('member_id', memberId || '')
    formData.set('member_ids', JSON.stringify(selectedMemberIds))
    formData.set(
      'location',
      (form.elements.namedItem('location') as HTMLInputElement).value
    )
    formData.set('color_override', useCustomColor ? colorOverride : '')
    formData.set('recurrence_rule', buildRecurrenceRule() ?? '')
    formData.set('reminder_minutes', reminderMinutes === 'none' ? '' : reminderMinutes)

    if (isEditing) {
      formData.set('eventId', event.id)
    }

    const action = isEditing ? updateEvent : createEvent
    const result = await action(formData)

    if (result?.error) {
      setError(result.error)
      toast.error(result.error)
      setLoading(false)
    } else {
      setLoading(false)
      onOpenChange(false)
      toast.success(isEditing ? 'Event updated' : 'Event created')
      onSaved()
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Edit Event' : 'New Event'}</DialogTitle>
          <DialogDescription>
            {isEditing ? 'Update event details' : 'Add a new event to your calendar'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Title */}
          <div className="space-y-2">
            <Label htmlFor="event-title">Title</Label>
            <Input
              id="event-title"
              name="title"
              type="text"
              placeholder="Event title"
              defaultValue={event?.title}
              required
              className="h-12"
            />
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="event-description">Description</Label>
            <textarea
              id="event-description"
              name="description"
              placeholder="Optional description"
              defaultValue={event?.description ?? ''}
              className="flex min-h-[80px] w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
          </div>

          {/* All Day Toggle */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={allDay}
              onClick={() => setAllDay(!allDay)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors ${
                allDay ? 'bg-primary' : 'bg-muted'
              }`}
            >
              <span
                className={`pointer-events-none block size-5 rounded-full bg-background shadow-lg ring-0 transition-transform ${
                  allDay ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
            <Label>All day</Label>
          </div>

          {/* Start Date/Time */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="start-date">Start date</Label>
              <Input
                id="start-date"
                name="start_date"
                type="date"
                value={startDate}
                onChange={(e) => {
                  const newDate = e.target.value
                  setStartDate(newDate)
                  // Auto-sync end date unless user manually changed it
                  if (!endDateManuallySet.current) {
                    setEndDate(newDate)
                  }
                }}
                required
                className="h-12"
              />
            </div>
            {!allDay && (
              <div className="space-y-2">
                <Label>Start time</Label>
                <Select value={startTime} onValueChange={(v: string | null) => handleStartTimeChange(v ?? startTime)}>
                  <SelectTrigger className="h-12 w-full">
                    <SelectValue placeholder="Start time" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    {timeIntervals.map((t) => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {/* End Date/Time */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="end-date">End date</Label>
              <Input
                id="end-date"
                name="end_date"
                type="date"
                value={endDate}
                onChange={(e) => {
                  endDateManuallySet.current = true
                  setEndDate(e.target.value)
                }}
                className="h-12"
              />
            </div>
            {!allDay && (
              <div className="space-y-2">
                <Label>End time</Label>
                <Select value={endTime} onValueChange={(v: string | null) => { endTimeManuallySet.current = true; setEndTime(v ?? endTime) }}>
                  <SelectTrigger className="h-12 w-full">
                    <SelectValue placeholder="End time" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    {timeIntervals.map((t) => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {/* Assigned Members (multi-select) */}
          <div className="space-y-2">
            <Label>Assigned members</Label>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => {
                const isSelected = selectedMemberIds.includes(m.id)
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedMemberIds((prev) => {
                        const next = isSelected
                          ? prev.filter((id) => id !== m.id)
                          : [...prev, m.id]
                        // Keep memberId in sync (first selected = primary for backward compat)
                        setMemberId(next.length > 0 ? next[0] : '')
                        return next
                      })
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-all border ${
                      isSelected
                        ? 'text-white border-transparent shadow-sm'
                        : 'bg-background text-foreground border-border hover:bg-muted'
                    }`}
                    style={isSelected ? { backgroundColor: m.color } : undefined}
                  >
                    <span
                      className={`inline-block size-3 rounded-full shrink-0 ${isSelected ? 'bg-white/30' : ''}`}
                      style={!isSelected ? { backgroundColor: m.color } : undefined}
                    />
                    {m.name}
                  </button>
                )
              })}
            </div>
            {selectedMemberIds.length === 0 && (
              <p className="text-xs text-muted-foreground">No members assigned</p>
            )}
          </div>

          {/* Location */}
          <div className="space-y-2">
            <Label htmlFor="event-location">Location</Label>
            <Input
              id="event-location"
              name="location"
              type="text"
              placeholder="Optional location"
              defaultValue={event?.location ?? ''}
              className="h-12"
            />
          </div>

          {/* Color Override */}
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={useCustomColor}
                onClick={() => setUseCustomColor(!useCustomColor)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors ${
                  useCustomColor ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <span
                  className={`pointer-events-none block size-5 rounded-full bg-background shadow-lg ring-0 transition-transform ${
                    useCustomColor ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
              <Label>Custom color</Label>
            </div>
            {useCustomColor && (
              <ColorPicker
                value={colorOverride || '#3B82F6'}
                onChange={setColorOverride}
              />
            )}
          </div>

          {/* Recurrence */}
          <div className="space-y-2">
            <Label>Recurrence</Label>
            <Select value={recurrence} onValueChange={(v) => setRecurrence((v ?? 'none') as RecurrenceType)}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="No recurrence" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="daily">Daily</SelectItem>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
                <SelectItem value="yearly">Yearly</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Custom Recurrence Options */}
          {recurrence === 'custom' && (
            <div className="space-y-3 rounded-lg border p-3">
              <div className="space-y-2">
                <Label>Frequency</Label>
                <Select value={customFreq} onValueChange={(v) => setCustomFreq((v ?? 'WEEKLY') as typeof customFreq)}>
                  <SelectTrigger className="h-12 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DAILY">Daily</SelectItem>
                    <SelectItem value="WEEKLY">Weekly</SelectItem>
                    <SelectItem value="MONTHLY">Monthly</SelectItem>
                    <SelectItem value="YEARLY">Yearly</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="custom-interval">Every N intervals</Label>
                <Input
                  id="custom-interval"
                  type="number"
                  min="1"
                  max="99"
                  value={customInterval}
                  onChange={(e) => setCustomInterval(e.target.value)}
                  className="h-12"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="custom-count">Number of occurrences (optional)</Label>
                <Input
                  id="custom-count"
                  type="number"
                  min="1"
                  placeholder="Unlimited"
                  value={customCount}
                  onChange={(e) => setCustomCount(e.target.value)}
                  className="h-12"
                />
              </div>
            </div>
          )}

          {/* Reminder */}
          <div className="space-y-2">
            <Label>Reminder</Label>
            <Select value={reminderMinutes} onValueChange={(v) => setReminderMinutes(v ?? 'none')}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="No reminder" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="5">5 minutes before</SelectItem>
                <SelectItem value="10">10 minutes before</SelectItem>
                <SelectItem value="15">15 minutes before</SelectItem>
                <SelectItem value="30">30 minutes before</SelectItem>
                <SelectItem value="60">1 hour before</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="submit" className="min-h-[48px]" disabled={loading}>
              {loading
                ? isEditing
                  ? 'Saving...'
                  : 'Creating...'
                : isEditing
                  ? 'Save Changes'
                  : 'Create Event'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
