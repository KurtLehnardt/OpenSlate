import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { OnboardingWizard } from '@/components/onboarding/onboarding-wizard'

export default async function OnboardingPage() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const admin = createAdminClient()

  // If user already has a household, redirect to calendar
  const { data: memberships } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)

  if (memberships && memberships.length > 0) {
    redirect('/calendar')
  }

  const userName =
    user.user_metadata?.name || user.email?.split('@')[0] || 'Admin'
  const userEmail = user.email || ''

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-lg">
        <OnboardingWizard userName={userName} userEmail={userEmail} />
      </div>
    </div>
  )
}
