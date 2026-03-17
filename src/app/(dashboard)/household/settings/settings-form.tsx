'use client'

import { useState } from 'react'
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import type { Household } from '@/types/database'
import { updateHousehold, deleteHousehold } from '../actions'

const TIMEZONES = [
  { value: 'America/New_York', label: 'Eastern (ET)' },
  { value: 'America/Chicago', label: 'Central (CT)' },
  { value: 'America/Denver', label: 'Mountain (MT)' },
  { value: 'America/Los_Angeles', label: 'Pacific (PT)' },
  { value: 'America/Anchorage', label: 'Alaska (AKT)' },
  { value: 'Pacific/Honolulu', label: 'Hawaii (HT)' },
]

export function SettingsForm({ household }: { household: Household }) {
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)
  const [timezone, setTimezone] = useState(household.timezone)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [sleepEnabled, setSleepEnabled] = useState(
    !!(household.sleep_start && household.sleep_end)
  )
  const [sleepStart, setSleepStart] = useState(household.sleep_start ?? '21:00')
  const [sleepEnd, setSleepEnd] = useState(household.sleep_end ?? '06:00')

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setSuccess(false)

    const formData = new FormData(e.currentTarget)
    formData.set('householdId', household.id)
    formData.set('timezone', timezone)
    if (sleepEnabled) {
      formData.set('sleep_start', sleepStart)
      formData.set('sleep_end', sleepEnd)
    } else {
      formData.set('sleep_start', '')
      formData.set('sleep_end', '')
    }

    const result = await updateHousehold(formData)

    if (result?.error) {
      setError(result.error)
    } else {
      setSuccess(true)
    }
    setLoading(false)
  }

  async function handleDelete() {
    setDeleteLoading(true)
    const result = await deleteHousehold(household.id)
    if (result?.error) {
      alert(result.error)
      setDeleteLoading(false)
      setConfirmOpen(false)
    }
  }

  return (
    <div className="space-y-6 max-w-xl">
      <Card>
        <CardHeader>
          <CardTitle>General</CardTitle>
          <CardDescription>Update your household settings</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="household-name">Household Name</Label>
              <Input
                id="household-name"
                name="name"
                type="text"
                defaultValue={household.name}
                required
                className="h-12"
              />
            </div>

            <div className="space-y-2">
              <Label>Timezone</Label>
              <Select value={timezone} onValueChange={(v) => setTimezone(v ?? 'America/New_York')}>
                <SelectTrigger className="h-12 w-full">
                  <SelectValue placeholder="Select timezone" />
                </SelectTrigger>
                <SelectContent>
                  {TIMEZONES.map((tz) => (
                    <SelectItem key={tz.value} value={tz.value}>
                      {tz.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="household-location">Location</Label>
              <Input
                id="household-location"
                name="location"
                type="text"
                defaultValue={household.location_name ?? ''}
                placeholder="Zip code or city name"
                className="h-12"
              />
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}
            {success && (
              <p className="text-sm text-green-600">Settings saved successfully.</p>
            )}

            <Button type="submit" className="min-h-[48px]" disabled={loading}>
              {loading ? 'Saving...' : 'Save Changes'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sleep Mode</CardTitle>
          <CardDescription>
            Dim the display on a schedule. Tap anywhere to wake.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={sleepEnabled}
              onClick={() => setSleepEnabled(!sleepEnabled)}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                sleepEnabled ? 'bg-primary' : 'bg-muted'
              }`}
            >
              <span
                className={`pointer-events-none block h-6 w-6 rounded-full bg-background shadow-lg ring-0 transition-transform ${
                  sleepEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
            <Label>Enable sleep mode</Label>
          </div>

          {sleepEnabled && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="sleep-start">Bedtime</Label>
                <Input
                  id="sleep-start"
                  type="time"
                  value={sleepStart}
                  onChange={(e) => setSleepStart(e.target.value)}
                  className="h-12"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sleep-end">Wake time</Label>
                <Input
                  id="sleep-end"
                  type="time"
                  value={sleepEnd}
                  onChange={(e) => setSleepEnd(e.target.value)}
                  className="h-12"
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-destructive/50">
        <CardHeader>
          <CardTitle className="text-destructive">Danger Zone</CardTitle>
          <CardDescription>
            Permanently delete your household and all its data
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <DialogTrigger
              render={
                <Button
                  variant="destructive"
                  className="min-h-[48px]"
                />
              }
            >
              Delete Household
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Delete Household</DialogTitle>
                <DialogDescription>
                  This action cannot be undone. This will permanently delete{' '}
                  <strong>{household.name}</strong> and remove all members,
                  events, tasks, and lists.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setConfirmOpen(false)}
                  className="min-h-[48px]"
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleDelete}
                  disabled={deleteLoading}
                  className="min-h-[48px]"
                >
                  {deleteLoading ? 'Deleting...' : 'Yes, Delete'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </CardContent>
      </Card>
    </div>
  )
}
