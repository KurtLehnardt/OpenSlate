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
 *
 * "Admin" here means admin of the selected household. On a hosted,
 * multi-tenant deployment that is too wide: any customer who creates a
 * household is its admin and could probe the shared database. There, set
 * METERING_HEALTH_ALLOWED_USER_IDS (comma-separated user ids) and only those
 * users pass. Unset (the default, right for a self-hosted single household)
 * keeps the household-admin rule alone.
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

  const allowed = process.env.METERING_HEALTH_ALLOWED_USER_IDS?.split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  if (allowed && allowed.length > 0 && !allowed.includes(user.id)) return NOT_FOUND()

  const { data: memberships } = await admin
    .from('members')
    .select('household_id, role, created_at')
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })

  const rows = (memberships ?? []) as { household_id: string; role: string }[]

  // Same selection rule as the dashboard layout: the selected household
  // (explicit param, else cookie), falling back to the first membership.
  const explicit = new URL(request.url).searchParams.get('householdId')?.trim()
  const selected = explicit || (await cookies()).get('skylite-selected-household')?.value
  const member = explicit
    ? rows.find((m) => m.household_id === explicit)
    : (selected ? rows.find((m) => m.household_id === selected) : undefined) ?? rows[0]

  if (!member || member.role !== 'admin') return NOT_FOUND()

  const health = await checkMeteringHealth(admin)
  return NextResponse.json(health, { status: health.ok ? 200 : 503 })
}
