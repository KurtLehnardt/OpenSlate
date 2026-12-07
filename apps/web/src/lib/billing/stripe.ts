import 'server-only'

import Stripe from 'stripe'

import { TIER_PRICING, type BillingInterval, type Tier } from './tiers'

/**
 * Stripe wiring. Server-only by construction: this module is the only place the
 * secret key is read, and `import 'server-only'` makes importing it from a
 * client component a build error rather than a key leak (PRD NFR-2).
 */

/**
 * Pinned. Letting Stripe pick the version means an account-level API upgrade
 * can silently change the shape of objects this code destructures — on a
 * billing path, where the failure mode is a household that paid and did not get
 * its plan.
 */
const STRIPE_API_VERSION: Stripe.LatestApiVersion = '2026-08-26.dahlia'

let cached: Stripe | null = null

export function getStripe(): Stripe {
  if (cached) return cached

  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY is not configured')

  cached = new Stripe(key, {
    apiVersion: STRIPE_API_VERSION,
    // Stripe's default is 0 for writes. Keep it there: retrying a charge or a
    // subscription update without an idempotency key is how a customer gets
    // billed twice.
    maxNetworkRetries: 0,
    appInfo: { name: 'OpenSlate', url: 'https://skylite.app' },
  })
  return cached
}

export function getWebhookSecret(): string {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not configured')
  return secret
}

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET)
}

// ---------------------------------------------------------------------------
// Price ids
// ---------------------------------------------------------------------------

export interface PlanKey {
  readonly tier: Exclude<Tier, 'free'>
  readonly interval: BillingInterval
}

const PRICE_ENV: Readonly<Record<string, string>> = {
  'plus:month': 'STRIPE_PRICE_PLUS_MONTHLY',
  'plus:year': 'STRIPE_PRICE_PLUS_YEARLY',
  'pro:month': 'STRIPE_PRICE_PRO_MONTHLY',
  'pro:year': 'STRIPE_PRICE_PRO_YEARLY',
}

export function priceIdFor(plan: PlanKey): string {
  const envName = PRICE_ENV[`${plan.tier}:${plan.interval}`]
  const value = envName ? process.env[envName] : undefined
  if (!value) {
    throw new Error(
      `No Stripe price configured for ${plan.tier}/${plan.interval} (expected ${envName})`
    )
  }
  return value
}

/**
 * Reverse the price id back to a plan.
 *
 * The webhook needs this: a `customer.subscription.updated` event names a price,
 * not a tier, so an upgrade from OpenSlate+ to Family Pro is only visible through
 * the price id. Returns null for an unrecognised price so the caller can fall
 * back to the subscription's metadata rather than guessing — guessing on this
 * path either gives away Pro or takes away a plan someone is paying for.
 */
export function planForPriceId(priceId: string | null | undefined): PlanKey | null {
  if (!priceId) return null
  for (const [key, envName] of Object.entries(PRICE_ENV)) {
    if (process.env[envName] && process.env[envName] === priceId) {
      const [tier, interval] = key.split(':')
      return { tier: tier as Exclude<Tier, 'free'>, interval: interval as BillingInterval }
    }
  }
  return null
}

/** Advertised price in cents, for display and for reconciling against Stripe. */
export function amountCentsFor(plan: PlanKey): number {
  return TIER_PRICING[plan.tier][plan.interval]
}

export function appUrl(): string {
  const url = process.env.NEXT_PUBLIC_APP_URL
  if (!url) throw new Error('NEXT_PUBLIC_APP_URL is not configured')
  return url.replace(/\/+$/, '')
}
