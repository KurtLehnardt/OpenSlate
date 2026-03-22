import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { HouseholdProvider } from '@/components/providers/household-provider'
import { ParentalLockProvider } from '@/components/providers/parental-lock-provider'
import { ThemeProvider } from '@/components/providers/theme-provider'
import { Sidebar } from '@/components/nav/sidebar'
import { MobileNav } from '@/components/nav/mobile-nav'
import { Header } from '@/components/nav/header'
import { SleepMode } from '@/components/sleep/sleep-mode'
import { Screensaver } from '@/components/screensaver/screensaver'
import { ScreensaverProvider } from '@/lib/hooks/use-screensaver'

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

  const admin = createAdminClient()

  // Find ALL member records for current user (multi-household support)
  const { data: allMemberships } = await admin
    .from('members')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })

  if (!allMemberships || allMemberships.length === 0) {
    redirect('/onboarding')
  }

  // Check for a selected household preference via cookie
  const cookieStore = await cookies()
  const selectedHouseholdId = cookieStore.get('skylite-selected-household')?.value

  // Pick the member record for the selected household, or default to first
  let member = selectedHouseholdId
    ? allMemberships.find((m) => m.household_id === selectedHouseholdId)
    : undefined
  if (!member) {
    member = allMemberships[0]
  }

  // Fetch household
  const { data: household } = await admin
    .from('households')
    .select('*')
    .eq('id', member.household_id)
    .single()

  if (!household) {
    redirect('/household/create')
  }

  // Fetch all household members
  const { data: members } = await admin
    .from('members')
    .select('*')
    .eq('household_id', household.id)
    .order('created_at', { ascending: true })

  // Fetch all households the user belongs to (for switcher)
  const householdIds = allMemberships.map((m) => m.household_id)
  const { data: allHouseholds } = await admin
    .from('households')
    .select('*')
    .in('id', householdIds)
    .order('created_at', { ascending: true })

  return (
    <HouseholdProvider
      household={household}
      currentMember={member}
      members={members ?? []}
      allHouseholds={allHouseholds ?? []}
    >
      <ThemeProvider
        initialMode={
          (household.settings &&
            typeof household.settings === 'object' &&
            !Array.isArray(household.settings) &&
            (household.settings as Record<string, unknown>).theme as string | undefined) as
            | 'light'
            | 'dark'
            | 'high-contrast'
            | 'sepia'
            | 'auto'
            | undefined
        }
        household={household}
      >
        <ParentalLockProvider>
          <ScreensaverProvider>
            <div className="flex min-h-screen">
              <Sidebar />
              <div className="flex-1 flex flex-col min-h-screen">
                <Header />
                <main className="flex-1 p-3 lg:p-6 pb-24 lg:pb-6 overflow-x-hidden">{children}</main>
              </div>
              <MobileNav />
            </div>
            <Screensaver />
            <SleepMode />
          </ScreensaverProvider>
        </ParentalLockProvider>
      </ThemeProvider>
    </HouseholdProvider>
  )
}
