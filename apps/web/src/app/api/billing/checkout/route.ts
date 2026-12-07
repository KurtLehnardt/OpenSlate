import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  DEFAULT_TRIAL_DAYS,
  REFERRAL_TRIAL_DAYS,
  TIER_PRICING,
  type BillingInterval,
  type Tier,
} from '@/lib/billing/tiers'
import { appUrl, getStripe, priceIdFor } from '@/lib/billing/stripe'

/**
 * POST /api/billing/checkout
 *
 * Creates a Stripe Checkout session for OpenSlate+ or Family Pro (PRD FR-1) and
 * returns its URL. The caller redirects; no card data touches this app, which
 * is what keeps it in PCI SAQ-A (NFR-4).
 *
 * Body: { householdId, tier: 'plus' | 'pro', interval: 'month' | 'year',
 *         referralCode?: string }
 *
 * AUTHORISATION follows the pattern the Kroger OAuth connect route established:
 * a real session from the cookie-scoped client, then an explicit membership and
 * role check against the admin client. Household id comes from the request, so
 * it is untrusted until that check passes — otherwise any authenticated user
 * could start a subscription against someone else's household and, worse, any
 * member could commit the billing admin to a charge.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface CheckoutBody {
  householdId?: string
  tier?: string
  interval?: string
  referralCode?: string
}

export async function POST(request: Request) {
  let body: CheckoutBody
  try {
    body = (await request.json()) as CheckoutBody
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const householdId = body.householdId?.trim()
  const tier = body.tier as Exclude<Tier, 'free'> | undefined
  const interval = body.interval as BillingInterval | undefined

  if (!householdId) {
    return NextResponse.json({ error: 'householdId is required' }, { status: 400 })
  }
  if (tier !== 'plus' && tier !== 'pro') {
    return NextResponse.json({ error: 'tier must be "plus" or "pro"' }, { status: 400 })
  }
  if (interval !== 'month' && interval !== 'year') {
    return NextResponse.json({ error: 'interval must be "month" or "year"' }, { status: 400 })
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
    .select('id, role, deleted_at')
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

  let priceId: string
  try {
    priceId = priceIdFor({ tier, interval })
  } catch (err) {
    console.error('[billing] checkout misconfigured:', err)
    return NextResponse.json({ error: 'Billing is not configured' }, { status: 500 })
  }

  const stripe = getStripe()

  // Reuse the household's Stripe customer if it already has one. Creating a
  // second customer for the same household splits its billing history in two
  // and makes the customer-id lookup in the webhook ambiguous.
  const { data: existing } = await admin
    .from('subscriptions')
    .select('stripe_customer_id, status, tier')
    .eq('household_id', householdId)
    .maybeSingle()

  let customerId = (existing as { stripe_customer_id?: string | null } | null)
    ?.stripe_customer_id ?? null

  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email ?? undefined,
      metadata: { household_id: householdId, user_id: user.id },
    })
    customerId = customer.id

    // Persist immediately. If checkout is abandoned, the customer still exists
    // in Stripe, and not recording it here would create a fresh one next time.
    const { error } = await admin
      .from('subscriptions')
      .update({ stripe_customer_id: customerId } as never)
      .eq('household_id', householdId)
    if (error) {
      console.error('[billing] could not persist stripe_customer_id:', error.message)
    }
  }

  // PRD FR-18: a referred household gets 30 days instead of 14. The code is
  // validated server-side against the referrals table — a client-supplied
  // "give me a longer trial" flag would be free to forge.
  let trialDays = DEFAULT_TRIAL_DAYS
  if (body.referralCode) {
    const { data: referral } = await admin
      .from('referrals')
      .select('id, referrer_household_id')
      .eq('referral_code', body.referralCode)
      .maybeSingle()

    const referrer = (referral as { referrer_household_id?: string } | null)
      ?.referrer_household_id
    if (referral && referrer !== householdId) {
      trialDays = REFERRAL_TRIAL_DAYS
    }
  }

  const base = appUrl()

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    // Read back by the webhook as a fallback when subscription metadata is
    // missing, and used by Stripe for its own reporting.
    client_reference_id: householdId,
    line_items: [{ price: priceId, quantity: 1 }],
    subscription_data: {
      trial_period_days: trialDays,
      // The webhook resolves the tier from the price id first and from these
      // two only as a fallback, but they cost nothing and save the day during
      // a price migration.
      metadata: {
        household_id: householdId,
        tier,
        billing_interval: interval,
      },
    },
    metadata: { household_id: householdId, tier, billing_interval: interval },
    allow_promotion_codes: true,
    success_url: `${base}/household/settings?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/household/settings?checkout=cancelled`,
  })

  if (!session.url) {
    return NextResponse.json({ error: 'Stripe did not return a checkout URL' }, { status: 502 })
  }

  return NextResponse.json({
    url: session.url,
    // Echoed so a caller can assert it is sending the customer to the price it
    // meant to. The authoritative amount is always Stripe's.
    expectedAmountCents: TIER_PRICING[tier][interval],
    trialDays,
  })
}
