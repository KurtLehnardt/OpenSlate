import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { getImports, getRemainingImports } from './actions'
import { UploadZone } from '@/components/import/upload-zone'
import { ImportHistory } from '@/components/import/import-history'

export default async function ImportPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) redirect('/household/create')

  const householdId = member.household_id

  const [importsResult, remainingResult] = await Promise.all([
    getImports(householdId),
    getRemainingImports(householdId),
  ])

  const remaining = 'remaining' in remainingResult ? (remainingResult.remaining ?? 0) : 0
  const limit = 'limit' in remainingResult ? (remainingResult.limit ?? 10) : 10
  const used = 'used' in remainingResult ? (remainingResult.used ?? 0) : 0

  return (
    <div className="space-y-6 p-4 lg:p-6">
      <div>
        <h1 className="text-2xl font-bold">Import</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Upload photos or PDFs to extract events, tasks, and list items
        </p>
      </div>

      <div className="text-sm text-muted-foreground">
        {remaining} of {limit} imports remaining today
      </div>

      <UploadZone householdId={householdId} disabled={used >= limit} />

      <ImportHistory imports={importsResult.imports ?? []} />
    </div>
  )
}
