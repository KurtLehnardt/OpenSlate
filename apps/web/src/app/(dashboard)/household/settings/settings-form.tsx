'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { toast } from 'sonner'
import Link from 'next/link'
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
import type { PublicHousehold, SyncedCalendar } from '@/types/database'
import { updateHousehold, deleteHousehold, updateScreensaverSettings, updateHouseholdBasics, updateHouseholdSettings } from '../actions'
import { setParentalPin, unlockParentalLock } from '../parental-actions'
import { useTheme } from '@/lib/hooks/use-theme'
import { useScreensaverContext } from '@/lib/hooks/use-screensaver'
import { IDLE_TIMEOUT_OPTIONS } from '@/lib/screensaver-idle'
import type { ThemeMode } from '@/components/providers/theme-provider'
import { SyncedCalendarsSection } from '@/components/settings/synced-calendars-section'
import type { GroceryService } from '@/lib/grocery'
import {
  getHouseholdGroceryConnection,
  connectGrocery,
  disconnectGrocery,
  searchKrogerStores,
  setKrogerStore,
  getKrogerStore,
} from '@/app/(dashboard)/lists/grocery-actions'

const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'high-contrast', label: 'High Contrast' },
  { value: 'sepia', label: 'Sepia' },
  { value: 'pastel', label: 'Pastel (Skylight)' },
  { value: 'auto', label: 'Auto (follows sleep schedule)' },
]

const DELIVERY_SERVICES: { value: GroceryService; label: string }[] = [
  { value: 'walmart', label: 'Walmart' },
  { value: 'instacart', label: 'Instacart' },
  { value: 'amazon_fresh', label: 'Amazon Fresh' },
  { value: 'kroger', label: 'Kroger' },
  { value: 'none', label: 'None' },
]

const TIMEZONES = [
  { value: 'America/New_York', label: 'Eastern (ET)' },
  { value: 'America/Chicago', label: 'Central (CT)' },
  { value: 'America/Denver', label: 'Mountain (MT)' },
  { value: 'America/Los_Angeles', label: 'Pacific (PT)' },
  { value: 'America/Anchorage', label: 'Alaska (AKT)' },
  { value: 'Pacific/Honolulu', label: 'Hawaii (HT)' },
]

const DIETARY_OPTIONS = [
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'vegan', label: 'Vegan' },
  { value: 'gluten-free', label: 'Gluten-Free' },
  { value: 'dairy-free', label: 'Dairy-Free' },
  { value: 'nut-free', label: 'Nut-Free' },
  { value: 'kosher', label: 'Kosher' },
  { value: 'halal', label: 'Halal' },
  { value: 'low-carb', label: 'Low-Carb' },
  { value: 'keto', label: 'Keto' },
  { value: 'paleo', label: 'Paleo' },
]

const CUISINE_OPTIONS = [
  { value: 'italian', label: 'Italian' },
  { value: 'mexican', label: 'Mexican' },
  { value: 'asian', label: 'Asian' },
  { value: 'american', label: 'American' },
  { value: 'mediterranean', label: 'Mediterranean' },
  { value: 'indian', label: 'Indian' },
  { value: 'thai', label: 'Thai' },
  { value: 'japanese', label: 'Japanese' },
  { value: 'french', label: 'French' },
  { value: 'middle-eastern', label: 'Middle Eastern' },
]

/**
 * Set / change / disable the household PIN.
 *
 * Every branch below routes through `setParentalPin`, which verifies the
 * CURRENT PIN with the same throttled database RPC the unlock keypad uses and
 * then hashes the new one with bcrypt inside Postgres. This component no longer
 * hashes anything, no longer compares anything, and no longer has access to the
 * stored digest — previously it ran PBKDF2 in the browser against
 * `household.parental_lock_pin_hash`, which meant the settings page handed a
 * child everything needed to crack the PIN offline.
 */
function PinSetup({
  household,
  onSaved,
}: {
  household: PublicHousehold
  onSaved: () => void
}) {
  const isEnabled = household.parental_lock_enabled
  const [step, setStep] = useState<'idle' | 'verify-current' | 'enter' | 'confirm'>(
    'idle'
  )
  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  function startSetPin() {
    setError(null)
    setCurrentPin('')
    setNewPin('')
    setConfirmPin('')
    if (isEnabled) {
      setStep('verify-current')
    } else {
      setStep('enter')
    }
  }

  /**
   * Checks the current PIN against the server before letting the admin pick a
   * new one. This deliberately uses the ordinary unlock RPC rather than a
   * separate check, so a wrong guess here counts against the same lockout
   * counter as a wrong guess at the keypad — otherwise "Change PIN" would be an
   * unthrottled brute-force oracle sitting next to a throttled one.
   */
  async function handleVerifyCurrent() {
    setError(null)
    if (currentPin.length !== 4) {
      setError('PIN must be 4 digits')
      return
    }
    setSaving(true)
    try {
      const result = await unlockParentalLock(household.id, currentPin)
      if (result.error) {
        setError(result.error)
        return
      }
      setStep('enter')
    } finally {
      setSaving(false)
    }
  }

  function handleEnterNew() {
    setError(null)
    if (newPin.length !== 4 || !/^\d{4}$/.test(newPin)) {
      setError('PIN must be exactly 4 digits')
      return
    }
    setStep('confirm')
  }

  async function handleConfirm() {
    setError(null)
    if (confirmPin !== newPin) {
      setError('PINs do not match')
      return
    }
    setSaving(true)
    try {
      // `currentPin` is re-sent and re-verified server-side. The earlier
      // `handleVerifyCurrent` call is a UX affordance only; skipping straight
      // to this action from devtools still has to present the current PIN.
      const result = await setParentalPin(household.id, currentPin || null, newPin)
      if (result?.error) {
        setError(result.error)
      } else {
        setStep('idle')
        onSaved()
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleDisable() {
    if (!isEnabled) return
    setError(null)
    if (currentPin.length !== 4) {
      setError('Enter current PIN to disable')
      return
    }
    setSaving(true)
    try {
      const result = await setParentalPin(household.id, currentPin, null)
      if (result?.error) {
        setError(result.error)
      } else {
        setStep('idle')
        onSaved()
      }
    } finally {
      setSaving(false)
    }
  }

  if (step === 'idle') {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <div
            className={`h-2.5 w-2.5 rounded-full ${isEnabled ? 'bg-green-500' : 'bg-muted-foreground/40'}`}
          />
          <span className="text-sm">
            {isEnabled ? 'Parental lock is enabled' : 'Parental lock is disabled'}
          </span>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant={isEnabled ? 'outline' : 'default'}
            className="min-h-[48px]"
            onClick={startSetPin}
          >
            {isEnabled ? 'Change PIN' : 'Set PIN'}
          </Button>
          {isEnabled && (
            <Button
              type="button"
              variant="outline"
              className="min-h-[48px]"
              onClick={() => {
                setCurrentPin('')
                setError(null)
                setStep('verify-current')
              }}
            >
              Disable
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {step === 'verify-current' && (
        <>
          <div className="space-y-2">
            <Label>Current PIN</Label>
            <Input
              type="password"
              inputMode="numeric"
              maxLength={4}
              pattern="\d{4}"
              placeholder="****"
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="h-12 w-32 text-center text-xl tracking-widest"
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button
              type="button"
              className="min-h-[48px]"
              onClick={handleVerifyCurrent}
            >
              Verify
            </Button>
            {/* Show disable button when accessed from "Disable" flow */}
            <Button
              type="button"
              variant="destructive"
              className="min-h-[48px]"
              onClick={handleDisable}
              disabled={saving}
            >
              {saving ? 'Saving...' : 'Disable Lock'}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-[48px]"
              onClick={() => setStep('idle')}
            >
              Cancel
            </Button>
          </div>
        </>
      )}

      {step === 'enter' && (
        <>
          <div className="space-y-2">
            <Label>New PIN (4 digits)</Label>
            <Input
              type="password"
              inputMode="numeric"
              maxLength={4}
              pattern="\d{4}"
              placeholder="****"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="h-12 w-32 text-center text-xl tracking-widest"
              autoFocus
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" className="min-h-[48px]" onClick={handleEnterNew}>
              Next
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-[48px]"
              onClick={() => setStep('idle')}
            >
              Cancel
            </Button>
          </div>
        </>
      )}

      {step === 'confirm' && (
        <>
          <div className="space-y-2">
            <Label>Confirm PIN</Label>
            <Input
              type="password"
              inputMode="numeric"
              maxLength={4}
              pattern="\d{4}"
              placeholder="****"
              value={confirmPin}
              onChange={(e) =>
                setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))
              }
              className="h-12 w-32 text-center text-xl tracking-widest"
              autoFocus
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button
              type="button"
              className="min-h-[48px]"
              onClick={handleConfirm}
              disabled={saving}
            >
              {saving ? 'Saving...' : 'Save PIN'}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-[48px]"
              onClick={() => setStep('idle')}
            >
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

export function SettingsForm({
  household,
  syncedCalendars,
  searchParams,
}: {
  household: PublicHousehold
  syncedCalendars: SyncedCalendar[]
  searchParams?: { [key: string]: string | string[] | undefined }
}) {
  const { setMode } = useTheme()
  const { preview: previewScreensaver, applySettings: applyScreensaverSettings } = useScreensaverContext()
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)
  const [timezone, setTimezone] = useState(household.timezone)
  const [theme, setThemeValue] = useState<ThemeMode>(
    (() => {
      const s = (household.settings && typeof household.settings === 'object' && !Array.isArray(household.settings))
        ? (household.settings as Record<string, unknown>).theme
        : undefined
      return (typeof s === 'string' && ['light','dark','high-contrast','sepia','pastel','auto'].includes(s)) ? s as ThemeMode : 'pastel'
    })()
  )
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [sleepEnabled, setSleepEnabled] = useState(
    !!(household.sleep_start && household.sleep_end)
  )
  const [sleepStart, setSleepStart] = useState(household.sleep_start ?? '21:00')
  const [sleepEnd, setSleepEnd] = useState(household.sleep_end ?? '06:00')
  const [pinSavedMsg, setPinSavedMsg] = useState(false)

  // Screensaver settings from JSONB
  const ssSettings = (household.settings && typeof household.settings === 'object' && !Array.isArray(household.settings))
    ? (household.settings as Record<string, unknown>)
    : {}
  // Store as millisecond strings internally (matches DB), but use a helper to
  // map to human-readable Select values so the trigger always shows "5 minutes" etc.
  const msToIdleLabel: Record<string, string> = Object.fromEntries(
    IDLE_TIMEOUT_OPTIONS.map((o) => [String(o.value), o.label])
  )
  const msToCycleLabel: Record<string, string> = {
    '5000': '5 sec', '10000': '10 sec', '15000': '15 sec', '30000': '30 sec',
    '60000': '1 min', '120000': '2 min', '300000': '5 min', '600000': '10 min',
    '900000': '15 min', '1800000': '30 min', '3600000': '1 hr',
  }
  const [ssIdleTimeout, setSsIdleTimeout] = useState<string>(
    String(typeof ssSettings.screensaver_idle_timeout === 'number' ? ssSettings.screensaver_idle_timeout : 300000)
  )
  const [ssCycleInterval, setSsCycleInterval] = useState<string>(
    String(typeof ssSettings.screensaver_cycle_interval === 'number' ? ssSettings.screensaver_cycle_interval : 10000)
  )
  const [ssTransition, setSsTransition] = useState<string>(
    typeof ssSettings.screensaver_transition === 'string' ? ssSettings.screensaver_transition : 'fade'
  )
  const [ssPhotoOrder, setSsPhotoOrder] = useState<string>(
    typeof ssSettings.screensaver_photo_order === 'string' ? ssSettings.screensaver_photo_order : 'shuffle'
  )

  // Autosave screensaver settings on user change (skip initial mount)
  const ssHasMounted = useRef(false)
  useEffect(() => { ssHasMounted.current = true }, [])
  const autoSaveScreensaver = useCallback((updates: Record<string, unknown>) => {
    if (!ssHasMounted.current) return // skip initial Select onValueChange fires
    updateScreensaverSettings(household.id, updates as {
      screensaver_idle_timeout?: number
      screensaver_cycle_interval?: number
      screensaver_transition?: string
      screensaver_photo_order?: string
    }).then((result) => {
      if (result.error) {
        toast.error('Failed to save')
      } else {
        // The layout that feeds `household.settings` is not re-rendered, so
        // hand the saved values to the live idle timer directly.
        applyScreensaverSettings(updates as Parameters<typeof applyScreensaverSettings>[0])
        toast.success('Saved')
      }
    })
  }, [household.id, applyScreensaverSettings])

  // Generic debounced autosave helpers
  const basicsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const settingsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const autoSaveBasics = useCallback((updates: Parameters<typeof updateHouseholdBasics>[1]) => {
    if (!ssHasMounted.current) return
    if (basicsTimerRef.current) clearTimeout(basicsTimerRef.current)
    basicsTimerRef.current = setTimeout(async () => {
      const result = await updateHouseholdBasics(household.id, updates)
      if (result.error) toast.error('Failed to save')
      else toast.success('Saved')
    }, 300)
  }, [household.id])

  const autoSaveSettings = useCallback((updates: Record<string, unknown>) => {
    if (!ssHasMounted.current) return
    if (settingsTimerRef.current) clearTimeout(settingsTimerRef.current)
    settingsTimerRef.current = setTimeout(async () => {
      const result = await updateHouseholdSettings(household.id, updates)
      if (result.error) toast.error('Failed to save')
      else toast.success('Saved')
    }, 300)
  }, [household.id])

  // Calendar settings from JSONB
  const [defaultEventDuration, setDefaultEventDuration] = useState<string>(
    String(typeof ssSettings.default_event_duration_minutes === 'number' ? ssSettings.default_event_duration_minutes : 60)
  )
  const [timeFormat, setTimeFormat] = useState<string>(
    typeof ssSettings.time_format === 'string' ? ssSettings.time_format : '12h'
  )

  // Meal preferences from JSONB
  const [mealDietaryRestrictions, setMealDietaryRestrictions] = useState<string[]>(
    Array.isArray(ssSettings.meal_dietary_restrictions) ? (ssSettings.meal_dietary_restrictions as string[]) : []
  )
  const [mealCuisinePreferences, setMealCuisinePreferences] = useState<string[]>(
    Array.isArray(ssSettings.meal_cuisine_preferences) ? (ssSettings.meal_cuisine_preferences as string[]) : []
  )
  const [mealFamilySize, setMealFamilySize] = useState<string>(
    String(typeof ssSettings.meal_family_size === 'number' ? ssSettings.meal_family_size : 4)
  )
  const [mealBudget, setMealBudget] = useState<string>(
    typeof ssSettings.meal_budget === 'string' ? ssSettings.meal_budget : 'moderate'
  )

  // Grocery delivery preference
  const [preferredDeliveryService, setPreferredDeliveryService] = useState<string>(
    typeof ssSettings.preferred_delivery_service === 'string' ? ssSettings.preferred_delivery_service : 'walmart'
  )

  // Grocery connection state — read cached value from household settings for instant display
  const cachedGroceryConnected = typeof ssSettings.grocery_connected === 'boolean'
    ? ssSettings.grocery_connected
    : null
  const [groceryConnected, setGroceryConnected] = useState<boolean | null>(cachedGroceryConnected)
  const [groceryConnecting, setGroceryConnecting] = useState(false)

  // Kroger store selection state
  const [krogerZip, setKrogerZip] = useState('')
  const [krogerStores, setKrogerStores] = useState<{ id: string; name: string; address: string }[]>([])
  const [krogerStoreSearching, setKrogerStoreSearching] = useState(false)
  const [krogerSelectedStoreId, setKrogerSelectedStoreId] = useState<string>('')
  const [krogerCurrentStoreName, setKrogerCurrentStoreName] = useState<string | null>(null)
  const [krogerCurrentStoreId, setKrogerCurrentStoreId] = useState<string | null>(null)
  const [krogerStoreSaving, setKrogerStoreSaving] = useState(false)

  useEffect(() => {
    // Background-verify the actual connection status (updates cached value if stale)
    getHouseholdGroceryConnection(household.id).then((result) => {
      setGroceryConnected(result.connected)
    }).catch(() => {
      if (cachedGroceryConnected === null) setGroceryConnected(false)
    })

    // Load current Kroger store
    getKrogerStore(household.id).then((result) => {
      setKrogerCurrentStoreId(result.storeId)
      setKrogerCurrentStoreName(result.storeName)
    }).catch(() => {
      // ignore
    })
  }, [household.id, cachedGroceryConnected])

  // Show toast after Kroger OAuth callback
  useEffect(() => {
    if (searchParams?.success === 'kroger_connected') {
      toast.success('Kroger account connected successfully!')
      setGroceryConnected(true)
      setPreferredDeliveryService('kroger')
    }
  }, [searchParams?.success])

  async function handleGroceryConnect() {
    setGroceryConnecting(true)
    try {
      const result = await connectGrocery(household.id, 'stub-oauth-code', preferredDeliveryService as GroceryService)
      if ('redirect' in result && result.redirect) {
        window.location.href = result.redirect
        return
      }
      if ('error' in result && result.error) {
        alert(result.error)
      } else {
        setGroceryConnected(true)
      }
    } catch {
      alert('Failed to connect grocery service')
    } finally {
      setGroceryConnecting(false)
    }
  }

  async function handleKrogerStoreSearch() {
    if (!krogerZip || krogerZip.length < 5) {
      toast.error('Please enter a valid zip code')
      return
    }
    setKrogerStoreSearching(true)
    try {
      const result = await searchKrogerStores(household.id, krogerZip)
      if ('error' in result) {
        toast.error(result.error)
      } else {
        setKrogerStores(result.stores)
        if (result.stores.length === 0) {
          toast.info('No Kroger stores found near that zip code')
        }
      }
    } catch {
      toast.error('Failed to search for stores')
    } finally {
      setKrogerStoreSearching(false)
    }
  }

  async function handleSetKrogerStore() {
    if (!krogerSelectedStoreId) return
    const store = krogerStores.find((s) => s.id === krogerSelectedStoreId)
    if (!store) return

    setKrogerStoreSaving(true)
    try {
      const result = await setKrogerStore(household.id, store.id, store.name)
      if ('error' in result) {
        toast.error(result.error)
      } else {
        setKrogerCurrentStoreId(store.id)
        setKrogerCurrentStoreName(store.name)
        toast.success(`Store set to ${store.name}`)
      }
    } catch {
      toast.error('Failed to set store')
    } finally {
      setKrogerStoreSaving(false)
    }
  }

  async function handleGroceryDisconnect() {
    setGroceryConnecting(true)
    try {
      const result = await disconnectGrocery(household.id)
      if (result.error) {
        alert(result.error)
      } else {
        setGroceryConnected(false)
      }
    } catch {
      alert('Failed to disconnect grocery service')
    } finally {
      setGroceryConnecting(false)
    }
  }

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

    // Theme
    formData.set('theme', theme)

    // Screensaver settings
    formData.set('screensaver_idle_timeout', ssIdleTimeout)
    formData.set('screensaver_cycle_interval', ssCycleInterval)
    formData.set('screensaver_transition', ssTransition)
    formData.set('screensaver_photo_order', ssPhotoOrder)

    // Calendar settings
    formData.set('default_event_duration_minutes', defaultEventDuration)
    formData.set('time_format', timeFormat)

    // Meal preferences
    formData.set('meal_dietary_restrictions', JSON.stringify(mealDietaryRestrictions))
    formData.set('meal_cuisine_preferences', JSON.stringify(mealCuisinePreferences))
    formData.set('meal_family_size', mealFamilySize)
    formData.set('meal_budget', mealBudget)
    formData.set('preferred_delivery_service', preferredDeliveryService)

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
                onBlur={(e) => {
                  const val = e.target.value.trim()
                  if (val && val !== household.name) {
                    autoSaveBasics({ name: val })
                  }
                }}
              />
            </div>

            <div className="space-y-2">
              <Label>Timezone</Label>
              <Select value={timezone} onValueChange={(v: string | null) => {
                const val = v ?? 'America/New_York'
                setTimezone(val)
                autoSaveBasics({ timezone: val })
              }}>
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
                onBlur={(e) => {
                  const val = e.target.value.trim()
                  if (val !== (household.location_name ?? '')) {
                    autoSaveBasics({ location_name: val || null })
                  }
                }}
              />
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <p className="text-xs text-muted-foreground">Changes are saved automatically.</p>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Display Theme</CardTitle>
          <CardDescription>
            Choose a color theme for the dashboard display.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Theme</Label>
            <Select
              value={theme}
              onValueChange={(v: string | null) => {
                const val = (v ?? 'light') as ThemeMode
                setThemeValue(val)
                setMode(val)
                autoSaveSettings({ theme: val })
              }}
            >
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select theme" />
              </SelectTrigger>
              <SelectContent>
                {THEME_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
              onClick={() => {
                const next = !sleepEnabled
                setSleepEnabled(next)
                if (!next) {
                  autoSaveBasics({ sleep_start: null, sleep_end: null })
                } else {
                  autoSaveBasics({ sleep_start: sleepStart, sleep_end: sleepEnd })
                }
              }}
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
                  onChange={(e) => {
                    setSleepStart(e.target.value)
                    autoSaveBasics({ sleep_start: e.target.value })
                  }}
                  className="h-12"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sleep-end">Wake time</Label>
                <Input
                  id="sleep-end"
                  type="time"
                  value={sleepEnd}
                  onChange={(e) => {
                    setSleepEnd(e.target.value)
                    autoSaveBasics({ sleep_end: e.target.value })
                  }}
                  className="h-12"
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Screensaver</CardTitle>
          <CardDescription>
            Show a photo slideshow when the display is idle. Photos come from albums marked as screensaver.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Idle Timeout</Label>
            <Select value={ssIdleTimeout} onValueChange={(v: string | null) => {
              const val = v ?? '300000'
              setSsIdleTimeout(val)
              autoSaveScreensaver({ screensaver_idle_timeout: Number(val) })
            }}>
              <SelectTrigger className="h-12 w-full">
                {msToIdleLabel[ssIdleTimeout] ?? 'Select timeout'}
              </SelectTrigger>
              <SelectContent>
                {IDLE_TIMEOUT_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={String(o.value)}>{o.longLabel}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Cycle Interval</Label>
            <Select value={ssCycleInterval} onValueChange={(v: string | null) => {
              const val = v ?? '10000'
              setSsCycleInterval(val)
              autoSaveScreensaver({ screensaver_cycle_interval: Number(val) })
            }}>
              <SelectTrigger className="h-12 w-full">
                {msToCycleLabel[ssCycleInterval] ?? 'Select interval'}
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="5000">5 seconds</SelectItem>
                <SelectItem value="10000">10 seconds</SelectItem>
                <SelectItem value="15000">15 seconds</SelectItem>
                <SelectItem value="30000">30 seconds</SelectItem>
                <SelectItem value="60000">1 minute</SelectItem>
                <SelectItem value="120000">2 minutes</SelectItem>
                <SelectItem value="300000">5 minutes</SelectItem>
                <SelectItem value="600000">10 minutes</SelectItem>
                <SelectItem value="900000">15 minutes</SelectItem>
                <SelectItem value="1800000">30 minutes</SelectItem>
                <SelectItem value="3600000">1 hour</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Transition Style</Label>
            <Select value={ssTransition} onValueChange={(v: string | null) => {
              const val = v ?? 'fade'
              setSsTransition(val)
              autoSaveScreensaver({ screensaver_transition: val })
            }}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select transition" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fade">Fade</SelectItem>
                <SelectItem value="slide">Slide</SelectItem>
                <SelectItem value="ken-burns">Ken Burns</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Photo Order</Label>
            <Select value={ssPhotoOrder} onValueChange={(v: string | null) => {
              const val = v ?? 'shuffle'
              setSsPhotoOrder(val)
              autoSaveScreensaver({ screensaver_photo_order: val })
            }}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select order" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="shuffle">Shuffle</SelectItem>
                <SelectItem value="newest">Most Recent First</SelectItem>
                <SelectItem value="oldest">Oldest First</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Button
            type="button"
            variant="outline"
            className="min-h-[48px] w-full"
            onClick={() => previewScreensaver()}
          >
            Preview Screensaver
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Calendar</CardTitle>
          <CardDescription>
            Configure default settings for calendar events.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Default Event Duration</Label>
            <Select value={defaultEventDuration} onValueChange={(v: string | null) => {
              const val = v ?? '60'
              setDefaultEventDuration(val)
              autoSaveSettings({ default_event_duration_minutes: Math.min(480, Math.max(5, Number(val) || 60)) })
            }}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select duration" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="15">15 minutes</SelectItem>
                <SelectItem value="30">30 minutes</SelectItem>
                <SelectItem value="45">45 minutes</SelectItem>
                <SelectItem value="60">1 hour</SelectItem>
                <SelectItem value="90">1.5 hours</SelectItem>
                <SelectItem value="120">2 hours</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              When creating a new event, the end time will automatically be set based on this duration.
            </p>
          </div>
          <div className="space-y-2">
            <Label>Time Format</Label>
            <Select value={timeFormat} onValueChange={(v: string | null) => {
              const val = v ?? '12h'
              setTimeFormat(val)
              autoSaveSettings({ time_format: val })
            }}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select format" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="12h">12-hour (3:00 PM)</SelectItem>
                <SelectItem value="24h">24-hour (15:00)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Meal Preferences</CardTitle>
          <CardDescription>
            Configure dietary restrictions, cuisine preferences, and budget for meal planning.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label>Dietary Restrictions</Label>
            <div className="flex flex-wrap gap-2">
              {DIETARY_OPTIONS.map((opt) => {
                const active = mealDietaryRestrictions.includes(opt.value)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setMealDietaryRestrictions((prev) => {
                        const next = active ? prev.filter((v) => v !== opt.value) : [...prev, opt.value]
                        autoSaveSettings({ meal_dietary_restrictions: next })
                        return next
                      })
                    }}
                    className={`min-h-[48px] rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-muted'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label>Cuisine Preferences</Label>
            <div className="flex flex-wrap gap-2">
              {CUISINE_OPTIONS.map((opt) => {
                const active = mealCuisinePreferences.includes(opt.value)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setMealCuisinePreferences((prev) => {
                        const next = active ? prev.filter((v) => v !== opt.value) : [...prev, opt.value]
                        autoSaveSettings({ meal_cuisine_preferences: next })
                        return next
                      })
                    }}
                    className={`min-h-[48px] rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-muted'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="meal-family-size">Family Size</Label>
            <Input
              id="meal-family-size"
              type="number"
              min={1}
              max={20}
              value={mealFamilySize}
              onChange={(e) => {
                setMealFamilySize(e.target.value)
                autoSaveSettings({ meal_family_size: Math.min(20, Math.max(1, Number(e.target.value) || 4)) })
              }}
              className="h-12 w-32"
            />
          </div>

          <div className="space-y-2">
            <Label>Budget Level</Label>
            <Select value={mealBudget} onValueChange={(v: string | null) => {
              const val = v ?? 'moderate'
              setMealBudget(val)
              autoSaveSettings({ meal_budget: val })
            }}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select budget" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="budget">Budget</SelectItem>
                <SelectItem value="moderate">Moderate</SelectItem>
                <SelectItem value="premium">Premium</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Parental Lock</CardTitle>
          <CardDescription>
            Require a 4-digit PIN to create, edit, or delete events, tasks, and lists.
            After entering the correct PIN, the lock stays open for 5 minutes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {pinSavedMsg && (
            <p className="mb-3 text-sm text-green-600">
              Parental lock settings saved.
            </p>
          )}
          <PinSetup
            household={household}
            onSaved={() => {
              setPinSavedMsg(true)
              setTimeout(() => setPinSavedMsg(false), 3000)
            }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Setup Wizard</CardTitle>
          <CardDescription>
            Re-run the initial setup wizard to reconfigure your household from scratch.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/onboarding">
            <Button variant="outline" className="min-h-[48px]">
              Re-run setup wizard
            </Button>
          </Link>
        </CardContent>
      </Card>

      <SyncedCalendarsSection
        initialCalendars={syncedCalendars}
        householdId={household.id}
      />

      <Card>
        <CardHeader>
          <CardTitle>Grocery Delivery</CardTitle>
          <CardDescription>
            Choose your preferred grocery delivery service for sending lists and meal plan ingredients.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Preferred Service</Label>
            <Select value={preferredDeliveryService} onValueChange={async (v: string | null) => {
              const newService = v ?? 'walmart'
              const oldService = preferredDeliveryService
              setPreferredDeliveryService(newService)
              autoSaveSettings({ preferred_delivery_service: newService })

              // Auto-disconnect old service when switching
              if (oldService !== newService && groceryConnected && oldService !== 'none') {
                try {
                  await disconnectGrocery(household.id)
                  setGroceryConnected(false)
                } catch {
                  // ignore
                }
              }
            }}>
              <SelectTrigger className="h-12 w-full">
                <SelectValue placeholder="Select delivery service" />
              </SelectTrigger>
              <SelectContent>
                {DELIVERY_SERVICES.map((svc) => (
                  <SelectItem key={svc.value} value={svc.value}>
                    {svc.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-3">
            <div
              className={`h-2.5 w-2.5 rounded-full ${
                groceryConnected ? 'bg-green-500' : 'bg-muted-foreground/40'
              }`}
            />
            <span className="text-sm">
              {groceryConnected === null
                ? 'Checking connection...'
                : groceryConnected
                  ? 'Connected'
                  : 'Not connected'}
            </span>
          </div>
          <Button
            type="button"
            variant={groceryConnected ? 'outline' : 'default'}
            className="min-h-[48px]"
            disabled={groceryConnecting || groceryConnected === null}
            onClick={groceryConnected ? handleGroceryDisconnect : handleGroceryConnect}
          >
            {groceryConnecting
              ? 'Working...'
              : groceryConnected
                ? 'Disconnect'
                : 'Connect'}
          </Button>
          {/* Kroger-specific settings */}
          {preferredDeliveryService === 'kroger' && (
            <div className="space-y-4 rounded-lg border p-4">
              <h4 className="text-sm font-semibold">Kroger Settings</h4>

              {/* Store selection */}
              <div className="space-y-3">
                {krogerCurrentStoreName && (
                  <div className="flex items-center gap-2 text-sm">
                    <div className="h-2 w-2 rounded-full bg-green-500" />
                    <span>Current store: <strong>{krogerCurrentStoreName}</strong></span>
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="kroger-zip">Find a Kroger Store</Label>
                  <div className="flex gap-2">
                    <Input
                      id="kroger-zip"
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      placeholder="Zip code"
                      value={krogerZip}
                      onChange={(e) => setKrogerZip(e.target.value.replace(/\D/g, '').slice(0, 5))}
                      className="h-12 w-32"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-[48px]"
                      disabled={krogerStoreSearching || krogerZip.length < 5}
                      onClick={handleKrogerStoreSearch}
                    >
                      {krogerStoreSearching ? 'Searching...' : 'Find Stores'}
                    </Button>
                  </div>
                </div>

                {krogerStores.length > 0 && (
                  <div className="space-y-2">
                    <Label>Select a Store</Label>
                    <Select value={krogerSelectedStoreId} onValueChange={(v: string | null) => setKrogerSelectedStoreId(v ?? '')}>
                      <SelectTrigger className="h-12 w-full">
                        <SelectValue placeholder="Choose a store" />
                      </SelectTrigger>
                      <SelectContent>
                        {krogerStores.map((store) => (
                          <SelectItem key={store.id} value={store.id}>
                            {store.name} - {store.address}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      className="min-h-[48px]"
                      disabled={!krogerSelectedStoreId || krogerStoreSaving}
                      onClick={handleSetKrogerStore}
                    >
                      {krogerStoreSaving ? 'Saving...' : 'Set Store'}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            This setting controls which service the &quot;Send to&quot; buttons use throughout the app.
          </p>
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
