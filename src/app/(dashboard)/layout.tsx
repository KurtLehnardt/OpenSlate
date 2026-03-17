import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { HouseholdProvider } from '@/components/providers/household-provider'
import { Sidebar } from '@/components/nav/sidebar'
import { MobileNav } from '@/components/nav/mobile-nav'
import { Header } from '@/components/nav/header'
import { SleepMode } from '@/components/sleep/sleep-mode'

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  // Find member record for current user
  const { data: member } = await supabase
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .limit(1)
    .single()

  if (!member) {
    // Check if we're already on the create page to avoid infinite redirect
    redirect('/household/create')
  }

  // Fetch household
  const { data: household } = await supabase
    .from('households')
    .select('*')
    .eq('id', member.household_id)
    .single()

  if (!household) {
    redirect('/household/create')
  }

  // Fetch all household members
  const { data: members } = await supabase
    .from('members')
    .select('*')
    .eq('household_id', household.id)
    .order('created_at', { ascending: true })

  return (
    <HouseholdProvider
      household={household}
      currentMember={member}
      members={members ?? []}
    >
      <div className="flex min-h-screen">
        <Sidebar />
        <div className="flex-1 flex flex-col min-h-screen">
          <Header />
          <main className="flex-1 p-4 lg:p-6 pb-20 lg:pb-6">{children}</main>
        </div>
        <MobileNav />
      </div>
      <SleepMode />
    </HouseholdProvider>
  )
}
