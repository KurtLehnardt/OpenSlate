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
import { isE2ETestMode, E2E_MOCK_HOUSEHOLD, E2E_MOCK_MEMBER } from '@/lib/e2e-helpers'
import { toPublicHousehold, toPublicHouseholds } from '@/lib/household-public'

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // E2E test mode: use mock data instead of real database queries
  if (isE2ETestMode()) {
    const household = E2E_MOCK_HOUSEHOLD as any
    const member = E2E_MOCK_MEMBER as any
    const members = [member]
    const allHouseholds = [household]

    return (
      <HouseholdProvider
        household={household}
        currentMember={member}
        members={members}
        allHouseholds={allHouseholds}
      >
        <ThemeProvider initialMode="light" household={household}>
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

  // Fetch household, members, and all households in parallel
  const householdIds = allMemberships.map((m) => m.household_id)
  const [{ data: household }, { data: members }, { data: allHouseholds }] = await Promise.all([
    admin
      .from('households')
      .select('*')
      .eq('id', member.household_id)
      .single(),
    admin
      .from('members')
      .select('*')
      .eq('household_id', member.household_id)
      .order('created_at', { ascending: true }),
    admin
      .from('households')
      .select('*')
      .in('id', householdIds)
      .order('created_at', { ascending: true }),
  ])

  if (!household) {
    redirect('/household/create')
  }

  // The PIN digest and salt are stripped HERE, at the last server-only
  // moment, before the row becomes a client-component prop and therefore part
  // of the RSC payload the browser receives. This one call is the difference
  // between the parental lock's secret being on the wall display and not.
  const publicHousehold = toPublicHousehold(household)

  return (
    <HouseholdProvider
      household={publicHousehold}
      currentMember={member}
      members={members ?? []}
      allHouseholds={toPublicHouseholds(allHouseholds ?? [])}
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
        household={publicHousehold}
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
