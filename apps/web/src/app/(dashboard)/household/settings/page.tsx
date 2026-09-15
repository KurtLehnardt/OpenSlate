import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { SettingsForm } from './settings-form'
import { isE2ETestMode, E2E_MOCK_HOUSEHOLD } from '@/lib/e2e-helpers'
import { toPublicHousehold } from '@/lib/household-public'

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold lg:text-3xl">Household Settings</h1>
        <p className="text-muted-foreground mt-1">
          Manage your household configuration
        </p>
      </div>
      <SettingsForm household={toPublicHousehold(household)} syncedCalendars={syncedCalendars ?? []} searchParams={await searchParams} />
    </div>
  )
}
