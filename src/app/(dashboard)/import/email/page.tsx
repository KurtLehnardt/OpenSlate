import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { cookies } from 'next/headers'
import { EmailSettings } from '@/components/import/email-settings'

export default async function EmailImportPage() {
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

  // Fetch existing forwarding config
  const { data: forwarding } = await admin
    .from('email_forwarding')
    .select('*')
    .eq('household_id', member.household_id)
    .single()

  // Fetch email import history
  const { data: emailImports } = await admin
    .from('imports')
    .select('*, import_items(id)')
    .eq('household_id', member.household_id)
    .eq('source', 'email')
    .order('created_at', { ascending: false })
    .limit(50)

  const imports = (emailImports ?? []).map((imp) => ({
    ...imp,
    item_count: Array.isArray(imp.import_items) ? imp.import_items.length : 0,
    import_items: undefined,
  }))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Email Import</h1>
        <p className="text-muted-foreground">
          Forward emails to Sidekick and automatically extract events, tasks, and lists.
        </p>
      </div>
      <EmailSettings
        householdId={member.household_id}
        isAdmin={member.role === 'admin'}
        initialForwarding={forwarding}
        initialImports={imports}
      />
    </div>
  )
}
