'use client'

import { useState, useEffect } from 'react'
import { toast } from 'sonner'
import { Globe, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { SyncedCalendar } from '@/types/database'
import {
  addICSCalendar,
  removeSyncedCalendar,
  updateSyncedCalendarColor,
  toggleSyncedCalendar,
  getAvailableCalendarProviders,
} from '@/app/(dashboard)/household/settings/synced-calendar-actions'

const CALENDAR_COLORS = [
  '#3B82F6', // blue
  '#EF4444', // red
  '#10B981', // emerald
  '#F59E0B', // amber
  '#8B5CF6', // violet
  '#EC4899', // pink
  '#06B6D4', // cyan
  '#F97316', // orange
  '#6366F1', // indigo
  '#14B8A6', // teal
]

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>
  )
}

function OutlookIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M24 7.387v10.478c0 .23-.08.424-.238.576-.158.154-.352.23-.58.23h-8.547v-6.959l1.6 1.229c.102.08.219.119.352.119.133 0 .25-.04.352-.12l6.824-5.21a.69.69 0 0 1 .236.18c.067.084.1.172.1.266zM24 5.26c0 .254-.12.508-.358.762l-.754.576-7.252 5.529-1.001-.762V5.012h8.547c.228 0 .422.08.58.234.158.155.238.348.238.576v-.563zM14.635 5.012v12.659H1.648c-.228 0-.422-.076-.58-.23-.158-.152-.238-.346-.238-.576V6.15c0-.229.08-.424.238-.576.158-.155.352-.234.58-.234h.99V16.11l10.13-11.098h1.867zM9.5 9.96c-.93-.58-2.06-.87-3.394-.87-1.412 0-2.585.388-3.52 1.163C1.65 11.03 1.18 12.06 1.18 13.35c0 1.198.42 2.16 1.26 2.886.838.726 1.93 1.09 3.273 1.09 1.297 0 2.392-.33 3.287-.99.895-.66 1.342-1.59 1.342-2.79 0-1.33-.614-2.4-1.842-3.213v-.002zM7.94 15.31c-.424.6-.99.9-1.7.9-.745 0-1.338-.32-1.78-.96-.442-.64-.663-1.47-.663-2.49 0-1.06.216-1.913.648-2.561.432-.648 1.01-.972 1.734-.972.71 0 1.28.31 1.71.93.43.62.646 1.46.646 2.52 0 1.1-.198 1.933-.594 2.5v.132z" fill="#0078D4"/>
    </svg>
  )
}

function ProviderBadge({ provider }: { provider: string }) {
  if (provider === 'google') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium">
        <GoogleIcon className="size-3" />
        Google
      </span>
    )
  }
  if (provider === 'outlook') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium">
        <OutlookIcon className="size-3" />
        Outlook
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium">
      <Globe className="size-3" />
      ICS
    </span>
  )
}

function formatRelativeTime(dateStr: string | null): string {
  if (!dateStr) return 'Never synced'
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)

  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins}m ago`
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return `${diffHours}h ago`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays}d ago`
  return date.toLocaleDateString()
}

export function SyncedCalendarsSection({
  initialCalendars,
  householdId,
}: {
  initialCalendars: SyncedCalendar[]
  householdId: string
}) {
  const [calendars, setCalendars] = useState(initialCalendars)
  const [showICSForm, setShowICSForm] = useState(false)
  const [icsUrl, setIcsUrl] = useState('')
  const [icsName, setIcsName] = useState('')
  const [icsSubmitting, setIcsSubmitting] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [providerAvailability, setProviderAvailability] = useState<{ google: boolean; outlook: boolean } | null>(null)

  useEffect(() => {
    getAvailableCalendarProviders().then(setProviderAvailability)
  }, [])

  async function handleAddICS(e: React.FormEvent) {
    e.preventDefault()
    if (!icsUrl.trim() || !icsName.trim()) return

    setIcsSubmitting(true)
    const formData = new FormData()
    formData.set('householdId', householdId)
    formData.set('url', icsUrl.trim())
    formData.set('displayName', icsName.trim())

    const result = await addICSCalendar(formData)
    setIcsSubmitting(false)

    if (result.error) {
      toast.error(result.error)
      return
    }

    if (result.calendar) {
      setCalendars((prev) => [...prev, result.calendar as SyncedCalendar])
    }
    toast.success('ICS calendar added')
    setIcsUrl('')
    setIcsName('')
    setShowICSForm(false)
  }

  async function handleDelete(calendarId: string) {
    setDeleting(true)
    const result = await removeSyncedCalendar(calendarId)
    setDeleting(false)

    if (result.error) {
      toast.error(result.error)
      return
    }

    setCalendars((prev) => prev.filter((c) => c.id !== calendarId))
    toast.success('Calendar disconnected')
    setConfirmDeleteId(null)
  }

  async function handleToggle(calendarId: string, currentActive: boolean) {
    setTogglingId(calendarId)
    const result = await toggleSyncedCalendar(calendarId, !currentActive)
    setTogglingId(null)

    if (result.error) {
      toast.error(result.error)
      return
    }

    setCalendars((prev) =>
      prev.map((c) => (c.id === calendarId ? { ...c, is_active: !currentActive } : c))
    )
  }

  async function handleColorChange(calendarId: string, color: string) {
    const result = await updateSyncedCalendarColor(calendarId, color)

    if (result.error) {
      toast.error(result.error)
      return
    }

    setCalendars((prev) =>
      prev.map((c) => (c.id === calendarId ? { ...c, color } : c))
    )
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Synced Calendars</CardTitle>
          <CardDescription>
            Connect external calendars to see events from Google Calendar, Outlook, or ICS feeds.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {calendars.length === 0 && !showICSForm && (
            <p className="text-sm text-muted-foreground py-4 text-center">
              No calendars connected
            </p>
          )}

          {/* Calendar list */}
          {calendars.map((cal) => (
            <div
              key={cal.id}
              className="flex items-center gap-3 rounded-lg border p-3"
            >
              {/* Color dot */}
              <div className="relative group">
                <span
                  className="block size-4 rounded-full shrink-0 cursor-pointer ring-2 ring-transparent hover:ring-primary/40 transition-all"
                  style={{ backgroundColor: cal.color || '#3B82F6' }}
                />
                {/* Color picker dropdown on hover/focus */}
                <div className="absolute left-0 top-6 z-30 hidden group-hover:flex flex-wrap gap-1 rounded-lg border bg-popover p-2 shadow-md w-[140px]">
                  {CALENDAR_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => handleColorChange(cal.id, c)}
                      className="size-6 rounded-full ring-2 ring-transparent hover:ring-primary/60 transition-all min-h-[24px]"
                      style={{ backgroundColor: c }}
                      aria-label={`Set color to ${c}`}
                    />
                  ))}
                </div>
              </div>

              {/* Info */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium truncate">
                    {cal.display_name}
                  </span>
                  <ProviderBadge provider={cal.provider} />
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-xs text-muted-foreground">
                    {formatRelativeTime(cal.last_synced_at)}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-medium ${
                      cal.is_active ? 'text-green-600' : 'text-muted-foreground'
                    }`}
                  >
                    <span
                      className={`size-1.5 rounded-full ${
                        cal.is_active ? 'bg-green-500' : 'bg-muted-foreground/40'
                      }`}
                    />
                    {cal.is_active ? 'Active' : 'Inactive'}
                  </span>
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-1 shrink-0">
                {/* Toggle active/inactive */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={cal.is_active}
                  disabled={togglingId === cal.id}
                  onClick={() => handleToggle(cal.id, cal.is_active)}
                  className={`relative inline-flex h-6 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-h-[48px] min-w-[48px] items-center ${
                    cal.is_active ? 'bg-primary' : 'bg-muted'
                  }`}
                >
                  <span
                    className={`pointer-events-none block h-5 w-5 rounded-full bg-background shadow-lg transition-transform ${
                      cal.is_active ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>

                {/* Disconnect */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="min-h-[48px] min-w-[48px] text-muted-foreground hover:text-destructive"
                  onClick={() => setConfirmDeleteId(cal.id)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>
          ))}

          {/* ICS form */}
          {showICSForm && (
            <form onSubmit={handleAddICS} className="space-y-3 rounded-lg border p-4">
              <div className="space-y-2">
                <Label htmlFor="ics-name">Display Name</Label>
                <Input
                  id="ics-name"
                  type="text"
                  placeholder="e.g. School Calendar"
                  value={icsName}
                  onChange={(e) => setIcsName(e.target.value)}
                  required
                  className="h-12"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ics-url">ICS Feed URL</Label>
                <Input
                  id="ics-url"
                  type="url"
                  placeholder="https://example.com/calendar.ics"
                  value={icsUrl}
                  onChange={(e) => setIcsUrl(e.target.value)}
                  required
                  className="h-12"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  type="submit"
                  className="min-h-[48px]"
                  disabled={icsSubmitting}
                >
                  {icsSubmitting ? 'Adding...' : 'Add Calendar'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-[48px]"
                  onClick={() => {
                    setShowICSForm(false)
                    setIcsUrl('')
                    setIcsName('')
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {/* Action buttons */}
          <div className="flex flex-wrap gap-2">
            <div>
              <a
                href={providerAvailability?.google !== false ? `/api/calendar-sync/google/connect?householdId=${householdId}` : undefined}
                aria-disabled={providerAvailability?.google === false}
              >
                <Button type="button" variant="outline" className="min-h-[48px]" disabled={providerAvailability?.google === false}>
                  <GoogleIcon className="size-4 mr-2" />
                  Connect Google Calendar
                </Button>
              </a>
              {providerAvailability?.google === false && (
                <p className="text-xs text-muted-foreground mt-1">Requires API credentials to be configured by an administrator</p>
              )}
            </div>
            <div>
              <a
                href={providerAvailability?.outlook !== false ? `/api/calendar-sync/outlook/connect?householdId=${householdId}` : undefined}
                aria-disabled={providerAvailability?.outlook === false}
              >
                <Button type="button" variant="outline" className="min-h-[48px]" disabled={providerAvailability?.outlook === false}>
                  <OutlookIcon className="size-4 mr-2" />
                  Connect Outlook Calendar
                </Button>
              </a>
              {providerAvailability?.outlook === false && (
                <p className="text-xs text-muted-foreground mt-1">Requires API credentials to be configured by an administrator</p>
              )}
            </div>
            {!showICSForm && (
              <Button
                type="button"
                variant="outline"
                className="min-h-[48px]"
                onClick={() => setShowICSForm(true)}
              >
                <Globe className="size-4 mr-2" />
                Add ICS Calendar
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Delete confirmation dialog */}
      <Dialog
        open={!!confirmDeleteId}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteId(null)
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Disconnect Calendar</DialogTitle>
            <DialogDescription>
              This will remove the calendar and all its synced events. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-2 sm:justify-end">
            <Button
              variant="outline"
              className="min-h-[48px]"
              onClick={() => setConfirmDeleteId(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              className="min-h-[48px]"
              onClick={() => confirmDeleteId && handleDelete(confirmDeleteId)}
              disabled={deleting}
            >
              {deleting ? 'Removing...' : 'Disconnect'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
