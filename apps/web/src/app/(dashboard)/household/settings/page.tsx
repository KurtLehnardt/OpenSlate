import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { SettingsForm } from './settings-form'
import { isE2ETestMode, E2E_MOCK_HOUSEHOLD } from '@/lib/e2e-helpers'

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

  const { data: currentMember } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)
    .single()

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
      <SettingsForm household={household} syncedCalendars={syncedCalendars ?? []} searchParams={await searchParams} />
    </div>
  )
}
