import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { cookies } from 'next/headers'
import { DeviceManagement } from '@/components/devices/device-management'
import { DEVICE_LIST_COLUMNS } from '@/lib/device-list'

export default async function DevicesPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const admin = createAdminClient()

  // Find current household
  const cookieStore = await cookies()
  const selectedHouseholdId = cookieStore.get('skylite-selected-household')?.value

  const { data: allMemberships } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })

  if (!allMemberships || allMemberships.length === 0) {
    redirect('/onboarding')
  }

  let member = selectedHouseholdId
    ? allMemberships.find((m) => m.household_id === selectedHouseholdId)
    : undefined
  if (!member) {
    member = allMemberships[0]
  }

  // Fetch devices
  // Never '*': the rows go to a client component, and '*' includes each
  // display's device_token.
  const { data: devices } = await admin
    .from('device_links')
    .select(DEVICE_LIST_COLUMNS)
    .eq('household_id', member.household_id)
    .not('linked_at', 'is', null)
    .order('created_at', { ascending: false })

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Linked Devices</h1>
        <p className="text-muted-foreground">
          Manage wall displays and other devices connected to your household.
        </p>
      </div>
      <DeviceManagement
        householdId={member.household_id}
        devices={devices ?? []}
        isAdmin={member.role === 'admin'}
      />
    </div>
  )
}
