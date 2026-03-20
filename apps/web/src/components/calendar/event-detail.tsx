'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Calendar, Clock, MapPin, Repeat, User, Pencil, Trash2 } from 'lucide-react'
import { deleteEvent } from '@/app/(dashboard)/calendar/actions'
import { describeRecurrence } from '@/lib/recurrence'
import { EventFormDialog } from './event-form'
import type { Event, Member } from '@/types/database'

function formatDateTime(dateStr: string, allDay: boolean): string {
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

export function EventDetailDialog({
  open,
  onOpenChange,
  event,
  member,
  onDeleted,
  onUpdated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  event: Event
  member?: Member | null
  onDeleted: () => void
  onUpdated: () => void
}) {
  const [showEdit, setShowEdit] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const eventColor = event.color_override || member?.color || '#3B82F6'

  async function handleDelete() {
    setDeleting(true)
    const result = await deleteEvent(event.id)
    setDeleting(false)

    if (result?.error) {
      toast.error(result.error)
      return
    }

    toast.success('Event deleted')
    setShowDeleteConfirm(false)
    onOpenChange(false)
    onDeleted()
  }

  if (showEdit) {
    return (
      <EventFormDialog
        open={showEdit}
        onOpenChange={(isOpen) => {
          setShowEdit(isOpen)
          if (!isOpen) onOpenChange(false)
        }}
        event={event}
        onSaved={() => {
          setShowEdit(false)
          onOpenChange(false)
          onUpdated()
        }}
      />
    )
  }

  return (
    <>
      <Dialog open={open && !showDeleteConfirm} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <span
                className="size-4 rounded-full shrink-0"
                style={{ backgroundColor: eventColor }}
              />
              <DialogTitle className="text-lg">{event.title}</DialogTitle>
            </div>
            <DialogDescription className="sr-only">Event details</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Date/Time */}
            <div className="flex items-start gap-3">
              <Calendar className="size-5 text-muted-foreground mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium">
                  {formatDateTime(event.start_time, event.all_day)}
                </p>
                {event.end_time && (
                  <p className="text-sm text-muted-foreground">
                    to {formatDateTime(event.end_time, event.all_day)}
                  </p>
                )}
                {event.all_day && (
                  <p className="text-xs text-muted-foreground mt-0.5">
                    <Clock className="size-3 inline mr-1" />
                    All day
                  </p>
                )}
              </div>
            </div>

            {/* Member */}
            {member && (
              <div className="flex items-center gap-3">
                <User className="size-5 text-muted-foreground shrink-0" />
                <div className="flex items-center gap-2">
                  <span
                    className="size-3 rounded-full shrink-0"
                    style={{ backgroundColor: member.color }}
                  />
                  <span className="text-sm">{member.name}</span>
                </div>
              </div>
            )}

            {/* Location */}
            {event.location && (
              <div className="flex items-center gap-3">
                <MapPin className="size-5 text-muted-foreground shrink-0" />
                <span className="text-sm">{event.location}</span>
              </div>
            )}

            {/* Description */}
            {event.description && (
              <div className="rounded-lg bg-muted/50 p-3">
                <p className="text-sm whitespace-pre-wrap">{event.description}</p>
              </div>
            )}

            {/* Recurrence */}
            {event.recurrence_rule && (
              <div className="flex items-center gap-3">
                <Repeat className="size-5 text-muted-foreground shrink-0" />
                <span className="text-sm capitalize">
                  {describeRecurrence(event.recurrence_rule)}
                </span>
              </div>
            )}
          </div>

          <DialogFooter className="flex-row gap-2 sm:justify-between">
            <Button
              variant="destructive"
              className="min-h-[48px]"
              onClick={() => setShowDeleteConfirm(true)}
            >
              <Trash2 className="size-4 mr-1" />
              Delete
            </Button>
            <Button
              className="min-h-[48px]"
              onClick={() => setShowEdit(true)}
            >
              <Pencil className="size-4 mr-1" />
              Edit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Event</DialogTitle>
            <DialogDescription>
              {event.recurrence_rule
                ? 'This will delete all occurrences of this recurring event. This action cannot be undone.'
                : 'Are you sure you want to delete this event? This action cannot be undone.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-2 sm:justify-end">
            <Button
              variant="outline"
              className="min-h-[48px]"
              onClick={() => setShowDeleteConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              className="min-h-[48px]"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
