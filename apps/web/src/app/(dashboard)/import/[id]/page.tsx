import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect, notFound } from 'next/navigation'
import { getImport } from '../actions'
import { ImportReviewView } from './import-review-view'

interface Props {
  params: Promise<{ id: string }>
}

export default async function ImportReviewPage({ params }: Props) {
  const { id } = await params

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

  const result = await getImport(id)

  if (result.error || !result.import) {
    notFound()
  }

  const importData = result.import

  return (
    <div className="space-y-6 p-4 lg:p-6">
      <ImportReviewView importData={importData} />
    </div>
  )
}
