'use client'

import { useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Card,
  CardContent,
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
import { ColorPicker } from '@/components/ui/color-picker'
import {
  createHouseholdOnboarding,
  addMemberOnboarding,
  updateHouseholdSleep,
} from '@/app/(dashboard)/onboarding/actions'

const TOTAL_STEPS = 6

const TIMEZONES = [
  { value: 'America/New_York', label: 'Eastern (ET)' },
  { value: 'America/Chicago', label: 'Central (CT)' },
  { value: 'America/Denver', label: 'Mountain (MT)' },
  { value: 'America/Los_Angeles', label: 'Pacific (PT)' },
  { value: 'America/Anchorage', label: 'Alaska (AKT)' },
  { value: 'Pacific/Honolulu', label: 'Hawaii (HT)' },
]

const MEMBER_COLORS = [
  '#EF4444', '#F97316', '#F59E0B', '#22C55E',
  '#14B8A6', '#06B6D4', '#3B82F6', '#6366F1',
  '#A855F7', '#EC4899',
]

interface PendingMember {
  name: string
  role: 'admin' | 'member' | 'child'
  color: string
}

function ProgressIndicator({ step }: { step: number }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>Step {step} of {TOTAL_STEPS}</span>
      </div>
      <div className="flex gap-1.5">
        {Array.from({ length: TOTAL_STEPS }, (_, i) => (
          <div
            key={i}
            className={`h-1.5 flex-1 rounded-full transition-colors ${
              i + 1 <= step ? 'bg-primary' : 'bg-muted'
            }`}
          />
        ))}
      </div>
    </div>
  )
}

export function OnboardingWizard({
  userName,
  userEmail,
}: {
  userName: string
  userEmail: string
}) {
  const router = useRouter()
  const [step, setStep] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Step 2: Household name
  const [householdName, setHouseholdName] = useState('')

  // Step 3: Timezone + location
  const [timezone, setTimezone] = useState('America/New_York')
  const [location, setLocation] = useState('')

  // Step 4: Members
  const [householdId, setHouseholdId] = useState<string | null>(null)
  const [pendingMembers, setPendingMembers] = useState<PendingMember[]>([])
  const [newMemberName, setNewMemberName] = useState('')
  const [newMemberRole, setNewMemberRole] = useState<'admin' | 'member' | 'child'>('member')
  const [newMemberColor, setNewMemberColor] = useState(MEMBER_COLORS[1])

  // Step 5: Sleep mode
  const [sleepEnabled, setSleepEnabled] = useState(false)
  const [sleepStart, setSleepStart] = useState('21:00')
  const [sleepEnd, setSleepEnd] = useState('06:00')

  // Summary data
  const [membersAdded, setMembersAdded] = useState(0)
  const [sleepConfigured, setSleepConfigured] = useState(false)

  const goBack = useCallback(() => {
    setError(null)
    setStep((s) => Math.max(1, s - 1))
  }, [])

  const goNext = useCallback(() => {
    setError(null)
    setStep((s) => Math.min(TOTAL_STEPS, s + 1))
  }, [])

  // Step 3 -> Create household
  async function handleCreateHousehold() {
    if (!householdName.trim()) {
      setError('Please enter a household name')
      return
    }
    setLoading(true)
    setError(null)

    const result = await createHouseholdOnboarding({
      name: householdName,
      timezone,
      location,
    })

    if (result.error) {
      setError(result.error)
      setLoading(false)
      return
    }

    setHouseholdId(result.householdId!)
    setLoading(false)
    goNext()
  }

  // Step 4: Add a pending member
  function handleAddPendingMember() {
    if (!newMemberName.trim()) {
      setError('Please enter a name')
      return
    }
    setError(null)
    setPendingMembers((prev) => [
      ...prev,
      { name: newMemberName.trim(), role: newMemberRole, color: newMemberColor },
    ])
    setNewMemberName('')
    // Pick next color
    const usedColors = pendingMembers.map((m) => m.color)
    const nextColor = MEMBER_COLORS.find((c) => c !== newMemberColor && !usedColors.includes(c)) || MEMBER_COLORS[0]
    setNewMemberColor(nextColor)
    setNewMemberRole('member')
  }

  function handleRemovePendingMember(index: number) {
    setPendingMembers((prev) => prev.filter((_, i) => i !== index))
  }

  // Step 4 -> Save members and go to step 5
  async function handleSaveMembers() {
    if (!householdId) return
    setLoading(true)
    setError(null)

    for (const member of pendingMembers) {
      const result = await addMemberOnboarding({
        householdId,
        name: member.name,
        role: member.role,
        color: member.color,
      })
      if (result.error) {
        setError(result.error)
        setLoading(false)
        return
      }
    }

    setMembersAdded(pendingMembers.length)
    setLoading(false)
    goNext()
  }

  // Step 5 -> Save sleep settings
  async function handleSaveSleep() {
    if (!householdId) return
    setLoading(true)
    setError(null)

    if (sleepEnabled) {
      const result = await updateHouseholdSleep({
        householdId,
        sleepStart,
        sleepEnd,
      })
      if (result.error) {
        setError(result.error)
        setLoading(false)
        return
      }
      setSleepConfigured(true)
    }

    setLoading(false)
    goNext()
  }

  return (
    <Card className="shadow-lg">
      <CardHeader className="pb-4">
        {step > 1 && <ProgressIndicator step={step} />}
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Step 1: Welcome */}
        {step === 1 && (
          <div className="text-center space-y-6 py-6">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-10 w-10 text-primary"
              >
                <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
                <line x1="16" x2="16" y1="2" y2="6" />
                <line x1="8" x2="8" y1="2" y2="6" />
                <line x1="3" x2="21" y1="10" y2="10" />
              </svg>
            </div>
            <div className="space-y-2">
              <CardTitle className="text-3xl font-bold">
                Welcome to Skylite!
              </CardTitle>
              <p className="text-muted-foreground text-lg">
                Your family&apos;s smart calendar
              </p>
              <p className="text-muted-foreground text-sm max-w-sm mx-auto">
                Let&apos;s set up your household in a few quick steps so
                everyone stays on the same page.
              </p>
            </div>
            <Button
              size="lg"
              className="min-h-[56px] min-w-[200px] text-lg"
              onClick={goNext}
            >
              Get Started
            </Button>
          </div>
        )}

        {/* Step 2: Household name */}
        {step === 2 && (
          <div className="space-y-6">
            <div className="space-y-2 text-center">
              <CardTitle className="text-2xl">Name your household</CardTitle>
              <p className="text-muted-foreground text-sm">
                What should we call your family&apos;s calendar?
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="household-name">Household Name</Label>
              <Input
                id="household-name"
                type="text"
                placeholder="The Johnsons"
                value={householdName}
                onChange={(e) => setHouseholdName(e.target.value)}
                className="h-14 text-lg"
                autoFocus
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-3">
              <Button
                variant="outline"
                className="min-h-[48px]"
                onClick={goBack}
              >
                Back
              </Button>
              <Button
                className="flex-1 min-h-[48px]"
                onClick={() => {
                  if (!householdName.trim()) {
                    setError('Please enter a household name')
                    return
                  }
                  setError(null)
                  goNext()
                }}
              >
                Continue
              </Button>
            </div>
          </div>
        )}

        {/* Step 3: Timezone + Location */}
        {step === 3 && (
          <div className="space-y-6">
            <div className="space-y-2 text-center">
              <CardTitle className="text-2xl">Timezone &amp; Location</CardTitle>
              <p className="text-muted-foreground text-sm">
                This helps us show weather and schedule events correctly.
              </p>
            </div>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Timezone</Label>
                <Select value={timezone} onValueChange={(v) => setTimezone(v ?? 'America/New_York')}>
                  <SelectTrigger className="h-14 w-full text-base">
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
                <Label htmlFor="location">Location (optional)</Label>
                <Input
                  id="location"
                  type="text"
                  placeholder="Zip code or city name"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="h-14 text-base"
                />
              </div>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-3">
              <Button
                variant="outline"
                className="min-h-[48px]"
                onClick={goBack}
              >
                Back
              </Button>
              <Button
                className="flex-1 min-h-[48px]"
                onClick={handleCreateHousehold}
                disabled={loading}
              >
                {loading ? 'Creating...' : 'Continue'}
              </Button>
            </div>
          </div>
        )}

        {/* Step 4: Add family members */}
        {step === 4 && (
          <div className="space-y-6">
            <div className="space-y-2 text-center">
              <CardTitle className="text-2xl">Add family members</CardTitle>
              <p className="text-muted-foreground text-sm">
                Everyone gets their own color on the calendar.
              </p>
            </div>

            {/* Current user (admin) */}
            <div className="rounded-lg border p-3 bg-muted/30">
              <div className="flex items-center gap-3">
                <div
                  className="h-8 w-8 rounded-full shrink-0"
                  style={{ backgroundColor: '#3B82F6' }}
                />
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{userName}</p>
                  <p className="text-xs text-muted-foreground">{userEmail} &middot; Admin</p>
                </div>
              </div>
            </div>

            {/* Added members list */}
            {pendingMembers.map((member, index) => (
              <div key={index} className="rounded-lg border p-3">
                <div className="flex items-center gap-3">
                  <div
                    className="h-8 w-8 rounded-full shrink-0"
                    style={{ backgroundColor: member.color }}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium truncate">{member.name}</p>
                    <p className="text-xs text-muted-foreground capitalize">{member.role}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={() => handleRemovePendingMember(index)}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}

            {/* Add member form */}
            <div className="rounded-lg border p-4 space-y-4">
              <p className="text-sm font-medium">Add a member</p>
              <div className="space-y-2">
                <Label htmlFor="member-name">Name</Label>
                <Input
                  id="member-name"
                  type="text"
                  placeholder="Family member name"
                  value={newMemberName}
                  onChange={(e) => setNewMemberName(e.target.value)}
                  className="h-12"
                />
              </div>
              <div className="space-y-2">
                <Label>Role</Label>
                <Select value={newMemberRole} onValueChange={(v) => setNewMemberRole(v as 'admin' | 'member' | 'child')}>
                  <SelectTrigger className="h-12 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin">Admin</SelectItem>
                    <SelectItem value="member">Member</SelectItem>
                    <SelectItem value="child">Child</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Color</Label>
                <ColorPicker value={newMemberColor} onChange={setNewMemberColor} />
              </div>
              <Button
                variant="outline"
                className="w-full min-h-[48px]"
                onClick={handleAddPendingMember}
              >
                + Add Member
              </Button>
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <div className="flex gap-3">
              <Button
                variant="outline"
                className="min-h-[48px]"
                onClick={goBack}
              >
                Back
              </Button>
              <Button
                className="flex-1 min-h-[48px]"
                onClick={handleSaveMembers}
                disabled={loading}
              >
                {loading ? 'Saving...' : pendingMembers.length > 0 ? 'Continue' : "I'll add members later"}
              </Button>
            </div>
          </div>
        )}

        {/* Step 5: Sleep mode */}
        {step === 5 && (
          <div className="space-y-6">
            <div className="space-y-2 text-center">
              <CardTitle className="text-2xl">Set up Sleep Mode?</CardTitle>
              <p className="text-muted-foreground text-sm">
                The display dims automatically at bedtime and brightens at
                wake time. Great for wall-mounted displays.
              </p>
            </div>

            <div className="flex items-center gap-3 justify-center">
              <button
                type="button"
                role="switch"
                aria-checked={sleepEnabled}
                onClick={() => setSleepEnabled(!sleepEnabled)}
                className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                  sleepEnabled ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <span
                  className={`pointer-events-none block h-7 w-7 rounded-full bg-background shadow-lg ring-0 transition-transform ${
                    sleepEnabled ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
              <Label className="text-base">Enable sleep mode</Label>
            </div>

            {sleepEnabled && (
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="onboard-sleep-start">Bedtime</Label>
                  <Input
                    id="onboard-sleep-start"
                    type="time"
                    value={sleepStart}
                    onChange={(e) => setSleepStart(e.target.value)}
                    className="h-14 text-base"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="onboard-sleep-end">Wake time</Label>
                  <Input
                    id="onboard-sleep-end"
                    type="time"
                    value={sleepEnd}
                    onChange={(e) => setSleepEnd(e.target.value)}
                    className="h-14 text-base"
                  />
                </div>
              </div>
            )}

            {error && <p className="text-sm text-destructive">{error}</p>}

            <div className="flex gap-3">
              <Button
                variant="outline"
                className="min-h-[48px]"
                onClick={goBack}
              >
                Back
              </Button>
              <Button
                className="flex-1 min-h-[48px]"
                onClick={handleSaveSleep}
                disabled={loading}
              >
                {loading ? 'Saving...' : sleepEnabled ? 'Continue' : 'Skip'}
              </Button>
            </div>
          </div>
        )}

        {/* Step 6: Done */}
        {step === 6 && (
          <div className="text-center space-y-6 py-6">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-2xl bg-green-100 dark:bg-green-900/30">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-10 w-10 text-green-600 dark:text-green-400"
              >
                <path d="M20 6 9 17l-5-5" />
              </svg>
            </div>
            <div className="space-y-2">
              <CardTitle className="text-3xl font-bold">
                You&apos;re all set!
              </CardTitle>
              <p className="text-muted-foreground">
                Your household is ready to go.
              </p>
            </div>

            {/* Summary */}
            <div className="text-left rounded-lg border p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Household</span>
                <span className="font-medium">{householdName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Timezone</span>
                <span className="font-medium">
                  {TIMEZONES.find((t) => t.value === timezone)?.label ?? timezone}
                </span>
              </div>
              {location && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Location</span>
                  <span className="font-medium">{location}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">Members</span>
                <span className="font-medium">
                  {1 + membersAdded} {1 + membersAdded === 1 ? 'member' : 'members'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Sleep mode</span>
                <span className="font-medium">
                  {sleepConfigured
                    ? `${sleepStart} - ${sleepEnd}`
                    : 'Not configured'}
                </span>
              </div>
            </div>

            <Button
              size="lg"
              className="min-h-[56px] min-w-[200px] text-lg"
              onClick={() => router.push('/calendar')}
            >
              Go to Calendar
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
