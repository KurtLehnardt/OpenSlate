'use client'

import { useState, useRef, useEffect } from 'react'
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from 'sonner'
import { usePushSubscription } from '@/lib/hooks/use-push-subscription'
import {
  savePushSubscription,
  deletePushSubscription,
  updateNotificationPreferences,
} from '@/app/(dashboard)/household/notifications/actions'
import type { NotificationPreferences } from '@/types/database'

interface NotificationSettingsProps {
  householdId: string
  preferences: NotificationPreferences
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
          checked ? 'bg-primary' : 'bg-muted'
        }`}
      >
        <span
          className={`pointer-events-none block h-6 w-6 rounded-full bg-background shadow-lg ring-0 transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
      <Label>{label}</Label>
    </div>
  )
}

export function NotificationSettings({
  householdId,
  preferences,
}: NotificationSettingsProps) {
  const [eventReminders, setEventReminders] = useState(preferences.event_reminders)
  const [eventReminderMinutes, setEventReminderMinutes] = useState(
    String(preferences.event_reminder_minutes)
  )
  const [taskDigest, setTaskDigest] = useState(preferences.task_digest)
  const [taskDigestTime, setTaskDigestTime] = useState(preferences.task_digest_time)
  const [quietHoursStart, setQuietHoursStart] = useState(
    preferences.quiet_hours_start ?? ''
  )
  const [quietHoursEnd, setQuietHoursEnd] = useState(
    preferences.quiet_hours_end ?? ''
  )

  const pushSubscription = usePushSubscription({
    onSubscribe: async (subscription) => {
      const json = subscription.toJSON()
      const formData = new FormData()
      formData.set('endpoint', json.endpoint ?? '')
      formData.set('p256dh', json.keys?.p256dh ?? '')
      formData.set('auth', json.keys?.auth ?? '')
      formData.set('userAgent', navigator.userAgent)
      formData.set('householdId', householdId)
      const result = await savePushSubscription(formData)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Push notifications enabled')
      }
      return !result.error
    },
    onUnsubscribe: async (endpoint) => {
      const result = await deletePushSubscription(endpoint)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success('Push notifications disabled')
      }
    },
  })

  async function handleSave() {
    const formData = new FormData()
    formData.set('householdId', householdId)
    formData.set('event_reminders', String(eventReminders))
    formData.set('event_reminder_minutes', eventReminderMinutes)
    formData.set('task_digest', String(taskDigest))
    formData.set('task_digest_time', taskDigestTime)
    formData.set('quiet_hours_start', quietHoursStart)
    formData.set('quiet_hours_end', quietHoursEnd)

    const result = await updateNotificationPreferences(formData)
    if (result.error) {
      toast.error(result.error)
    } else {
      toast.success('Notification preferences saved')
    }
  }

  // Autosave: debounce preference changes. This effect runs *after* the state
  // commit, so handleSave closes over the new values. Calling handleSave from
  // the onChange handler instead would capture the pre-update render's state
  // and persist the previous value on every change.
  const isFirstRender = useRef(true)
  useEffect(() => {
    if (isFirstRender.current) {
      // Skip mount: otherwise we'd immediately save the defaults over whatever
      // the user already had stored.
      isFirstRender.current = false
      return
    }
    const timeout = setTimeout(handleSave, 600)
    return () => clearTimeout(timeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    eventReminders,
    eventReminderMinutes,
    taskDigest,
    taskDigestTime,
    quietHoursStart,
    quietHoursEnd,
  ])

  return (
    <div className="space-y-6 max-w-xl">
      <Card>
        <CardHeader>
          <CardTitle>Push Notifications</CardTitle>
          <CardDescription>
            Enable push notifications to receive alerts on this device
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!pushSubscription.isSupported ? (
            <p className="text-sm text-muted-foreground">
              Push notifications are not supported on this browser.
            </p>
          ) : (
            <>
              <Toggle
                checked={pushSubscription.isSubscribed}
                onChange={(checked) => {
                  if (checked) {
                    pushSubscription.subscribe()
                  } else {
                    pushSubscription.unsubscribe()
                  }
                }}
                label={
                  pushSubscription.loading
                    ? 'Updating...'
                    : pushSubscription.isSubscribed
                      ? 'Push notifications enabled'
                      : 'Enable push notifications'
                }
              />
              {pushSubscription.permission === 'denied' && (
                <p className="text-sm text-destructive">
                  Notification permission was denied. Please enable it in your browser
                  settings.
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Event Reminders</CardTitle>
          <CardDescription>
            Get notified before calendar events start
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Toggle
            checked={eventReminders}
            onChange={setEventReminders}
            label="Enable event reminders"
          />
          {eventReminders && (
            <div className="space-y-2">
              <Label>Reminder time</Label>
              <Select
                value={eventReminderMinutes}
                onValueChange={(v: string | null) =>
                  setEventReminderMinutes(v ?? '15')
                }
              >
                <SelectTrigger className="h-12 w-full min-h-[48px]">
                  <SelectValue placeholder="Select time" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="5">5 minutes before</SelectItem>
                  <SelectItem value="10">10 minutes before</SelectItem>
                  <SelectItem value="15">15 minutes before</SelectItem>
                  <SelectItem value="30">30 minutes before</SelectItem>
                  <SelectItem value="60">1 hour before</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Task Digest</CardTitle>
          <CardDescription>
            Receive a daily summary of upcoming tasks
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Toggle
            checked={taskDigest}
            onChange={setTaskDigest}
            label="Enable daily task digest"
          />
          {taskDigest && (
            <div className="space-y-2">
              <Label htmlFor="digest-time">Digest time</Label>
              <Input
                id="digest-time"
                type="time"
                value={taskDigestTime}
                onChange={(e) => setTaskDigestTime(e.target.value)}
                className="h-12 min-h-[48px]"
              />
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Quiet Hours</CardTitle>
          <CardDescription>
            Suppress notifications during these hours
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Toggle
            checked={!!(quietHoursStart && quietHoursEnd)}
            onChange={(checked) => {
              if (checked) {
                setQuietHoursStart('22:00')
                setQuietHoursEnd('07:00')
              } else {
                setQuietHoursStart('')
                setQuietHoursEnd('')
              }
            }}
            label="Enable quiet hours"
          />
          {quietHoursStart && quietHoursEnd && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="quiet-start">Start time</Label>
                <Input
                  id="quiet-start"
                  type="time"
                  value={quietHoursStart}
                  onChange={(e) => setQuietHoursStart(e.target.value)}
                  className="h-12 min-h-[48px]"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="quiet-end">End time</Label>
                <Input
                  id="quiet-end"
                  type="time"
                  value={quietHoursEnd}
                  onChange={(e) => setQuietHoursEnd(e.target.value)}
                  className="h-12 min-h-[48px]"
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

    </div>
  )
}
