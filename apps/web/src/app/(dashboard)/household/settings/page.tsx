import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { SettingsForm } from './settings-form'
import { isE2ETestMode, E2E_MOCK_HOUSEHOLD } from '@/lib/e2e-helpers'
import { toPublicHousehold } from '@/lib/household-public'
import { checkMeteringHealth, type MeteringHealth } from '@/lib/billing/health'

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  if (isE2ETestMode()) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold lg:text-3xl">Household Settings</h1>
          <p className="text-muted-foreground mt-1">Manage your household configuration</p>
        </div>
        <SettingsForm household={E2E_MOCK_HOUSEHOLD as any} syncedCalendars={[]} searchParams={await searchParams} />
      </div>
    )
  }

  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  // Mirror the household selection in (dashboard)/layout.tsx. Picking an
  // arbitrary membership here meant a user in more than one household could be
  // shown -- and could edit -- a different household's settings than the one
  // the rest of the UI is displaying.
  const { data: allMemberships } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })

  if (!allMemberships || allMemberships.length === 0) redirect('/household/create')

  const cookieStore = await cookies()
  const selectedHouseholdId = cookieStore.get('skylite-selected-household')?.value

  const currentMember =
    (selectedHouseholdId
      ? allMemberships.find((m) => m.household_id === selectedHouseholdId)
      : undefined) ?? allMemberships[0]

  if (!currentMember) redirect('/household/create')

  if (currentMember.role !== 'admin') {
    redirect('/dashboard')
  }

  const { data: household } = await admin
    .from('households')
    .select('*')
    .eq('id', currentMember.household_id)
    .single()

  if (!household) redirect('/household/create')

  const { data: syncedCalendars } = await admin
    .from('synced_calendars')
    .select('*')
    .eq('household_id', household.id)
    .order('created_at', { ascending: true })

  // Admin-only page, so this is only ever shown to an admin. A failing probe
  // must never break settings; it just means no banner.
  let metering: MeteringHealth | null = null
  try {
    metering = await checkMeteringHealth(admin)
  } catch {
    metering = null
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold lg:text-3xl">Household Settings</h1>
        <p className="text-muted-foreground mt-1">
          Manage your household configuration
        </p>
      </div>
      {metering &&
        (metering.missing.length > 0 || metering.keyInvalid || metering.permissionDenied) && (
        <div
          role="alert"
          className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm"
        >
          <p className="font-medium">Usage metering is not set up on this server.</p>
          <p className="text-muted-foreground mt-1">
            AI features are blocked until it is fixed.{' '}
            {metering.keyInvalid
              ? 'The Supabase service role key was rejected. Check SUPABASE_SERVICE_ROLE_KEY.'
              : metering.missing.length > 0
                ? `Apply migrations 00033 onward in the Supabase SQL editor, in order. Missing: ${metering.missing.join(', ')}.`
                : 'Check the Supabase connection and table permissions.'}{' '}
            Details: /api/health/metering
          </p>
        </div>
      )}
      <SettingsForm household={toPublicHousehold(household)} syncedCalendars={syncedCalendars ?? []} searchParams={await searchParams} />
    </div>
  )
}
