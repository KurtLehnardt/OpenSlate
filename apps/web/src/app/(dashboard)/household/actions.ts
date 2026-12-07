'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { assertParentalUnlocked } from '@/lib/parental-lock'

export async function createHousehold(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const name = formData.get('name') as string
  const timezone = formData.get('timezone') as string
  const location = formData.get('location') as string

  if (!name?.trim()) {
    return { error: 'Household name is required' }
  }

  // Create household
  const { data: household, error: householdError } = await admin
    .from('households')
    .insert({
      name: name.trim(),
      timezone: timezone || 'America/New_York',
      location_name: location?.trim() || null,
    })
    .select()
    .single()

  if (householdError) {
    return { error: householdError.message }
  }

  // Create admin member for current user
  const userName =
    user.user_metadata?.name || user.email?.split('@')[0] || 'Admin'

  const { error: memberError } = await admin.from('members').insert({
    household_id: household.id,
    user_id: user.id,
    name: userName,
    email: user.email,
    role: 'admin',
    color: '#3B82F6',
  })

  if (memberError) {
    // Clean up household if member creation fails
    await admin.from('households').delete().eq('id', household.id)
    return { error: memberError.message }
  }

  revalidatePath('/', 'layout')
  redirect('/household/members')
}

export async function updateHousehold(formData: FormData) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  const householdId = formData.get('householdId') as string
  const name = formData.get('name') as string
  const timezone = formData.get('timezone') as string
  const location = formData.get('location') as string
  const sleepStart = formData.get('sleep_start') as string | null
  const sleepEnd = formData.get('sleep_end') as string | null

  // Screensaver settings (optional — only present when settings form includes them)
  const ssIdleTimeout = formData.get('screensaver_idle_timeout') as string | null
  const ssCycleInterval = formData.get('screensaver_cycle_interval') as string | null
  const ssTransition = formData.get('screensaver_transition') as string | null
  const ssPhotoOrder = formData.get('screensaver_photo_order') as string | null

  // Theme
  const themeValue = formData.get('theme') as string | null

  // Meal preference settings
  const mealDietaryRaw = formData.get('meal_dietary_restrictions') as string | null
  const mealCuisineRaw = formData.get('meal_cuisine_preferences') as string | null
  const mealFamilySizeRaw = formData.get('meal_family_size') as string | null
  const mealBudget = formData.get('meal_budget') as string | null
  const preferredDeliveryService = formData.get('preferred_delivery_service') as string | null

  // Calendar settings
  const defaultEventDurationRaw = formData.get('default_event_duration_minutes') as string | null
  const timeFormatRaw = formData.get('time_format') as string | null

  if (!name?.trim()) {
    return { error: 'Household name is required' }
  }

  // Verify user is admin
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can update household settings' }
  }

  // Merge screensaver + meal settings into existing JSONB settings
  const hasScreensaverSettings = ssIdleTimeout !== null || ssCycleInterval !== null || ssTransition !== null || ssPhotoOrder !== null
  const hasMealSettings = mealDietaryRaw !== null || mealCuisineRaw !== null || mealFamilySizeRaw !== null || mealBudget !== null || preferredDeliveryService !== null
  const hasCalendarSettings = defaultEventDurationRaw !== null
  const hasTheme = themeValue !== null
  let mergedSettings: Record<string, unknown> | undefined
  if (hasScreensaverSettings || hasMealSettings || hasTheme || hasCalendarSettings) {
    const { data: existing } = await admin
      .from('households')
      .select('settings')
      .eq('id', householdId)
      .single()

    const prev = (existing?.settings && typeof existing.settings === 'object' && !Array.isArray(existing.settings))
      ? (existing.settings as Record<string, unknown>)
      : {}

    mergedSettings = { ...prev }
    if (ssIdleTimeout !== null) mergedSettings.screensaver_idle_timeout = Number(ssIdleTimeout)
    if (ssCycleInterval !== null) mergedSettings.screensaver_cycle_interval = Number(ssCycleInterval)
    if (ssTransition !== null) mergedSettings.screensaver_transition = ssTransition
    if (ssPhotoOrder !== null) mergedSettings.screensaver_photo_order = ssPhotoOrder

    // Meal preferences
    if (mealDietaryRaw !== null) {
      try { mergedSettings.meal_dietary_restrictions = JSON.parse(mealDietaryRaw) } catch { mergedSettings.meal_dietary_restrictions = [] }
    }
    if (mealCuisineRaw !== null) {
      try { mergedSettings.meal_cuisine_preferences = JSON.parse(mealCuisineRaw) } catch { mergedSettings.meal_cuisine_preferences = [] }
    }
    if (mealFamilySizeRaw !== null) mergedSettings.meal_family_size = Math.min(20, Math.max(1, Number(mealFamilySizeRaw) || 4))
    if (mealBudget !== null) mergedSettings.meal_budget = mealBudget
    if (preferredDeliveryService !== null) mergedSettings.preferred_delivery_service = preferredDeliveryService

    // Calendar settings
    if (defaultEventDurationRaw !== null) mergedSettings.default_event_duration_minutes = Math.min(480, Math.max(5, Number(defaultEventDurationRaw) || 60))
    if (timeFormatRaw !== null && (timeFormatRaw === '12h' || timeFormatRaw === '24h')) mergedSettings.time_format = timeFormatRaw

    // Theme
    if (themeValue !== null) mergedSettings.theme = themeValue
  }

  const updatePayload: Record<string, unknown> = {
    name: name.trim(),
    timezone: timezone || 'America/New_York',
    location_name: location?.trim() || null,
    sleep_start: sleepStart?.trim() || null,
    sleep_end: sleepEnd?.trim() || null,
  }
  if (mergedSettings) {
    updatePayload.settings = mergedSettings
  }

  const { error } = await admin
    .from('households')
    .update(updatePayload)
    .eq('id', householdId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/', 'layout')
  return { success: true }
}

export async function updateScreensaverSettings(
  householdId: string,
  settings: {
    screensaver_idle_timeout?: number
    screensaver_cycle_interval?: number
    screensaver_transition?: string
    screensaver_photo_order?: string
  }
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  // Authenticated is not authorized: without this, any signed-in user could
  // rewrite any household's settings by passing its id. Same check every other
  // household mutation in this file performs.
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can update household settings' }
  }

  const { data: existing } = await admin
    .from('households')
    .select('settings')
    .eq('id', householdId)
    .single()

  const prev = (existing?.settings && typeof existing.settings === 'object' && !Array.isArray(existing.settings))
    ? (existing.settings as Record<string, unknown>)
    : {}

  const merged = { ...prev, ...settings }

  const { error } = await admin
    .from('households')
    .update({ settings: merged })
    .eq('id', householdId)

  if (error) return { error: error.message }

  // Don't revalidatePath here: a full layout revalidation would reset the
  // settings form state, causing dropdowns to flash/disappear. The caller
  // pushes the new values into the screensaver provider (applySettings), and
  // the provider re-reads them via getScreensaverSettings, so the idle timer
  // does not depend on the layout being re-rendered.
  return { success: true }
}

/**
 * Read the screensaver settings straight from the database.
 *
 * The dashboard layout is a server component whose output is kept by the
 * client router across navigations, so the household copy that the idle timer
 * reads goes stale: a timeout saved on this or another device never reaches a
 * display that stays open. The screensaver provider polls this action instead.
 *
 * Uses the caller's own client, not the service role: row-level security
 * already limits households to the caller's memberships, and only the four
 * screensaver keys are returned.
 */
export async function getScreensaverSettings(householdId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  const { data, error } = await supabase
    .from('households')
    .select('settings')
    .eq('id', householdId)
    .single()

  if (error || !data) return { error: error?.message ?? 'Household not found' }

  const raw = (data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings))
    ? (data.settings as Record<string, unknown>)
    : {}

  return {
    settings: {
      screensaver_idle_timeout: raw.screensaver_idle_timeout,
      screensaver_cycle_interval: raw.screensaver_cycle_interval,
      screensaver_transition: raw.screensaver_transition,
      screensaver_photo_order: raw.screensaver_photo_order,
    } as Record<string, unknown>,
  }
}

export async function updateHouseholdBasics(
  householdId: string,
  updates: {
    name?: string
    timezone?: string
    sleep_start?: string | null
    sleep_end?: string | null
    location_name?: string | null
  }
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can update household settings' }
  }

  const payload: Record<string, unknown> = {}
  if (updates.name !== undefined) payload.name = updates.name.trim() || undefined
  if (updates.timezone !== undefined) payload.timezone = updates.timezone || 'America/New_York'
  if (updates.sleep_start !== undefined) payload.sleep_start = updates.sleep_start || null
  if (updates.sleep_end !== undefined) payload.sleep_end = updates.sleep_end || null
  if (updates.location_name !== undefined) payload.location_name = updates.location_name?.trim() || null

  if (Object.keys(payload).length === 0) return { success: true }

  const { error } = await admin
    .from('households')
    .update(payload)
    .eq('id', householdId)

  if (error) return { error: error.message }

  return { success: true }
}

export async function updateHouseholdSettings(
  householdId: string,
  updates: Record<string, unknown>
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can update household settings' }
  }

  const { data: existing } = await admin
    .from('households')
    .select('settings')
    .eq('id', householdId)
    .single()

  const prev = (existing?.settings && typeof existing.settings === 'object' && !Array.isArray(existing.settings))
    ? (existing.settings as Record<string, unknown>)
    : {}

  const merged = { ...prev, ...updates } as Record<string, unknown>

  const { error } = await admin
    .from('households')
    .update({ settings: merged as any })
    .eq('id', householdId)

  if (error) return { error: error.message }

  return { success: true }
}

export async function deleteHousehold(householdId: string) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'Not authenticated' }
  }

  const admin = createAdminClient()

  // Verify user is admin
  const { data: member } = await admin
    .from('members')
    .select('role')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .single()

  if (member?.role !== 'admin') {
    return { error: 'Only admins can delete a household' }
  }

  // PARENTAL LOCK. Included beyond the "events, tasks and lists" scope the
  // settings copy advertises, because the role check above is no defence in the
  // threat model this lock exists for: the wall display is signed in as the
  // parent, so a child standing at it already IS an admin as far as the server
  // can tell. Deleting the household is the single most destructive thing that
  // session can do, and a PIN is the only thing that distinguishes who is
  // typing.
  const locked = await assertParentalUnlocked(householdId, user.id)
  if (locked) return locked

  // Delete household (members cascade via ON DELETE CASCADE)
  const { error } = await admin
    .from('households')
    .delete()
    .eq('id', householdId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/', 'layout')
  redirect('/household/create')
}

/**
 * REMOVED: `updateParentalLockPin(householdId, pinHash, pinSalt)`.
 *
 * It accepted a hash and a salt computed in the BROWSER by lib/pin.ts and wrote
 * them straight into the column, which is why the digest and its salt had to be
 * shipped to the client in the first place. PIN changes now go through
 * `setParentalPin` in ./parental-actions.ts, which takes the PIN itself, checks
 * the current one against the throttled `verify_parental_pin` RPC, and lets
 * `set_parental_pin` do the bcrypt inside Postgres. Migration 00037 also
 * revokes column-level UPDATE and CHECKs the column for bcrypt shape, so the
 * old shape of this function can no longer be reconstructed by accident.
 */

