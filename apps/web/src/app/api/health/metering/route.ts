import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkMeteringHealth } from '@/lib/billing/health'

/**
 * GET /api/health/metering[?householdId=...]
 *
 * Ops check for the usage meter: are the tables it needs present, and does the
 * service role key work. Household admins only. Everyone else, signed in or
 * not, gets the same bare 404, so the route reveals neither its purpose nor
 * any table name to non-admins.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NOT_FOUND = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NOT_FOUND()

  const admin = createAdminClient()

  const { data: memberships } = await admin
    .from('members')
    .select('household_id, role, deleted_at')
    .eq('user_id', user.id)
    .is('deleted_at', null)

  const rows = (memberships ?? []) as { household_id: string; role: string }[]

  const requested =
    new URL(request.url).searchParams.get('householdId')?.trim() ||
    (await cookies()).get('skylite-selected-household')?.value
  const scoped = requested ? rows.filter((m) => m.household_id === requested) : rows

  if (!scoped.some((m) => m.role === 'admin')) return NOT_FOUND()

  const health = await checkMeteringHealth(admin)
  return NextResponse.json(health, { status: health.ok ? 200 : 503 })
}
