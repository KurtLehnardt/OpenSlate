import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { appUrl, getStripe } from '@/lib/billing/stripe'

/**
 * POST /api/billing/portal
 *
 * Returns a pre-authenticated Stripe Customer Portal URL (PRD FR-2), where the
 * billing admin can change payment method, see invoices, upgrade, or cancel.
 *
 * Everything the portal does comes back as a webhook, so this route performs no
 * writes of its own — the webhook stays the only writer of `subscriptions` and
 * of `households.is_premium`.
 *
 * Body: { householdId }
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  let householdId: string | undefined
  try {
    householdId = ((await request.json()) as { householdId?: string }).householdId?.trim()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!householdId) {
    return NextResponse.json({ error: 'householdId is required' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const admin = createAdminClient()

  const { data: member } = await admin
    .from('members')
    .select('role, deleted_at')
    .eq('household_id', householdId)
    .eq('user_id', user.id)
    .is('deleted_at', null)
    .maybeSingle()

  if (!member) {
    return NextResponse.json({ error: 'Not a member of this household' }, { status: 403 })
  }
  if ((member as { role?: string }).role !== 'admin') {
    return NextResponse.json(
      { error: 'Only household admins can manage billing' },
      { status: 403 }
    )
  }

  const { data: subscription } = await admin
    .from('subscriptions')
    .select('stripe_customer_id')
    .eq('household_id', householdId)
    .maybeSingle()

  const customerId = (subscription as { stripe_customer_id?: string | null } | null)
    ?.stripe_customer_id

  if (!customerId) {
    // A household that has never checked out has no Stripe customer, and
    // creating one here would leave an empty customer behind for anyone who
    // clicks "Manage billing" on the free plan.
    return NextResponse.json(
      { error: 'This household has no billing account yet' },
      { status: 404 }
    )
  }

  const session = await getStripe().billingPortal.sessions.create({
    customer: customerId,
    return_url: `${appUrl()}/household/settings`,
  })

  return NextResponse.json({ url: session.url })
}
