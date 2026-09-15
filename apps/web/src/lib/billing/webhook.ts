import type Stripe from 'stripe'

import { isTier, type BillingInterval, type SubscriptionStatus, type Tier } from './tiers'

/**
 * The Stripe webhook, as logic rather than as a route.
 *
 * Kept free of `next/server`, of `server-only` and of any Supabase import so
 * that idempotency, ordering and each event handler can be tested for what they
 * do, against a fake store, instead of against a mocked HTTP stack. The route
 * at app/api/webhooks/stripe/route.ts is a thin shell over this.
 */

// ---------------------------------------------------------------------------
// Signature verification
// ---------------------------------------------------------------------------

export class WebhookSignatureError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebhookSignatureError'
  }
}

/**
 * Verify and parse a Stripe webhook. PRD FR-4 / NFR-3.
 *
 * THE RAW BODY IS THE WHOLE GAME. `constructEvent` recomputes an HMAC over the
 * exact bytes Stripe signed. Anything that parses and re-serialises the body
 * first — `await request.json()`, a body-parsing middleware, a JSON round trip
 * "just to log it" — changes key order and whitespace, the HMAC no longer
 * matches, and the usual next move is to "fix" it by dropping verification. So
 * this function takes a `string` and nothing else: there is no overload that
 * accepts an already-parsed object, and the caller has no way to hand one in.
 *
 * `constructEvent` also enforces the timestamp tolerance (300s by default),
 * which is what makes a captured-and-replayed request fail rather than succeed.
 * The tolerance is deliberately not widened.
 *
 * Throws `WebhookSignatureError` on anything suspect, so the route can answer
 * 400 without having to pattern-match on Stripe's error classes.
 */
export function verifyStripeSignature(
  stripe: Pick<Stripe, 'webhooks'>,
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
  toleranceSeconds?: number
): Stripe.Event {
  if (!signatureHeader) {
    throw new WebhookSignatureError('Missing Stripe-Signature header')
  }
  if (!secret) {
    throw new WebhookSignatureError('Webhook secret is not configured')
  }

  try {
    return stripe.webhooks.constructEvent(rawBody, signatureHeader, secret, toleranceSeconds)
  } catch (err) {
    throw new WebhookSignatureError(
      err instanceof Error ? err.message : 'Signature verification failed'
    )
  }
}

// ---------------------------------------------------------------------------
// Store interface
// ---------------------------------------------------------------------------

export interface SubscriptionUpsert {
  readonly householdId: string
  readonly stripeCustomerId: string | null
  readonly stripeSubscriptionId: string | null
  readonly stripePriceId: string | null
  readonly tier: Tier
  readonly status: SubscriptionStatus
  readonly billingInterval: BillingInterval | null
  readonly currentPeriodStart: string | null
  readonly currentPeriodEnd: string | null
  readonly trialEnd: string | null
  readonly cancelAtPeriodEnd: boolean
  /** Stripe-side creation time of the event, for the ordering guard. */
  readonly eventAt: string
}

export interface WebhookStore {
  /**
   * Atomically take ownership of an event. Returns false when it has already
   * been processed, or when another worker is processing it right now.
   */
  claimEvent(eventId: string, eventType: string, stripeCreatedAt: string): Promise<boolean>
  markEventCompleted(eventId: string): Promise<void>
  markEventFailed(eventId: string, error: string): Promise<void>

  /**
   * Write the subscription row and the households.is_premium cache together.
   * Must drop the write when `eventAt` is older than what the row already has.
   * Returns false when it did so.
   */
  applySubscription(upsert: SubscriptionUpsert): Promise<boolean>

  /** Resolve a household from a Stripe customer id. */
  householdForCustomer(customerId: string): Promise<string | null>

  /** Fetch a full subscription object; checkout sessions only carry its id. */
  fetchSubscription(subscriptionId: string): Promise<Stripe.Subscription>
}

export interface PlanResolver {
  /** Map a Stripe price id to a tier and interval, or null if unrecognised. */
  (priceId: string | null | undefined): { tier: Exclude<Tier, 'free'>; interval: BillingInterval } | null
}

export type HandleResult =
  | { readonly status: 'processed'; readonly eventType: string }
  | { readonly status: 'duplicate'; readonly eventType: string }
  | { readonly status: 'ignored'; readonly eventType: string; readonly reason: string }
  | { readonly status: 'stale'; readonly eventType: string }

/** Event types this handler acts on. Everything else is acknowledged and dropped. */
export const HANDLED_EVENT_TYPES = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
  'invoice.paid',
] as const

// ---------------------------------------------------------------------------
// Stripe object readers
// ---------------------------------------------------------------------------

/** Stripe's status vocabulary is wider than ours; narrow it, never guess. */
export function mapStripeStatus(status: string): SubscriptionStatus {
  switch (status) {
    case 'active':
    case 'trialing':
    case 'past_due':
    case 'canceled':
    case 'incomplete':
    case 'unpaid':
      return status
    case 'incomplete_expired':
      // The customer never completed payment and the window closed.
      return 'canceled'
    case 'paused':
      // A paused subscription is not entitling. Treating it as active would
      // give away the product for free until somebody noticed.
      return 'canceled'
    default:
      console.warn(`[stripe-webhook] unknown subscription status "${status}"; treating as canceled`)
      return 'canceled'
  }
}

function unixToIso(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null
  return new Date(seconds * 1000).toISOString()
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.id
}

/**
 * Read the period window off a subscription.
 *
 * Stripe moved `current_period_start` / `current_period_end` from the
 * subscription down onto its items in the 2025-03-31 API. Both shapes are read,
 * newest first, so a version bump on the Stripe account cannot silently start
 * writing nulls into the column that drives "your plan is active until...".
 */
export function periodWindow(sub: Stripe.Subscription): {
  start: string | null
  end: string | null
} {
  const item = sub.items?.data?.[0] as
    | { current_period_start?: number; current_period_end?: number }
    | undefined
  const legacy = sub as unknown as {
    current_period_start?: number
    current_period_end?: number
  }

  return {
    start: unixToIso(item?.current_period_start ?? legacy.current_period_start),
    end: unixToIso(item?.current_period_end ?? legacy.current_period_end),
  }
}

/** The price id driving a subscription. */
export function priceIdOf(sub: Stripe.Subscription): string | null {
  return idOf(sub.items?.data?.[0]?.price as { id: string } | undefined)
}

/**
 * Resolve the tier a subscription grants.
 *
 * Price id first, because that is what the customer is actually being charged
 * for. Metadata only as a fallback, for a price that exists in Stripe but not
 * in this deployment's environment variables — a real situation during a price
 * migration. If neither resolves, the subscription is left alone rather than
 * downgraded: an unrecognised price on a paying customer is a configuration
 * problem, and cancelling their plan is the wrong way to report it.
 */
export function resolveTier(
  sub: Stripe.Subscription,
  planFor: PlanResolver
): { tier: Exclude<Tier, 'free'>; interval: BillingInterval } | null {
  const fromPrice = planFor(priceIdOf(sub))
  if (fromPrice) return fromPrice

  const metaTier = sub.metadata?.tier
  const metaInterval = sub.metadata?.billing_interval
  if (isTier(metaTier) && metaTier !== 'free') {
    return {
      tier: metaTier,
      interval: metaInterval === 'year' ? 'year' : 'month',
    }
  }

  const recurring = sub.items?.data?.[0]?.price?.recurring?.interval
  console.warn(
    `[stripe-webhook] could not resolve a tier for subscription ${sub.id} (price ${priceIdOf(sub)}, interval ${recurring ?? 'unknown'})`
  )
  return null
}

function householdIdOf(sub: Stripe.Subscription): string | null {
  return sub.metadata?.household_id || null
}

// ---------------------------------------------------------------------------
// The handler
// ---------------------------------------------------------------------------

/**
 * Process one verified Stripe event, exactly once.
 *
 * ORDER OF OPERATIONS. The event is claimed in the ledger BEFORE any side
 * effect and marked completed only after they all succeed. A duplicate delivery
 * therefore cannot re-run the handler, and a handler that dies part-way leaves
 * the event `failed`, which is the one state that may be re-claimed — so
 * Stripe's retry does the work rather than being swallowed by an
 * already-seen check.
 *
 * On failure this re-throws after marking the ledger, so the route can answer
 * non-2xx and Stripe will retry.
 */
export async function handleStripeEvent(
  event: Stripe.Event,
  store: WebhookStore,
  planFor: PlanResolver
): Promise<HandleResult> {
  const eventAt = new Date(event.created * 1000).toISOString()

  const claimed = await store.claimEvent(event.id, event.type, eventAt)
  if (!claimed) return { status: 'duplicate', eventType: event.type }

  try {
    const result = await dispatch(event, store, planFor, eventAt)
    await store.markEventCompleted(event.id)
    return result
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await store.markEventFailed(event.id, message)
    throw err
  }
}

async function dispatch(
  event: Stripe.Event,
  store: WebhookStore,
  planFor: PlanResolver,
  eventAt: string
): Promise<HandleResult> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session

      if (session.mode !== 'subscription') {
        return { status: 'ignored', eventType: event.type, reason: `mode=${session.mode}` }
      }

      const subscriptionId = idOf(session.subscription)
      if (!subscriptionId) {
        return { status: 'ignored', eventType: event.type, reason: 'no subscription on session' }
      }

      // The session carries only the subscription id, and the fields that
      // matter (status, trial_end, the period window) live on the subscription.
      const sub = await store.fetchSubscription(subscriptionId)

      const householdId =
        householdIdOf(sub) || session.client_reference_id || session.metadata?.household_id || null
      if (!householdId) {
        throw new Error(`checkout.session.completed ${session.id}: no household id on session or subscription`)
      }

      return applyFromSubscription(sub, householdId, store, planFor, eventAt, event.type)
    }

    case 'customer.subscription.created':
    case 'customer.subscription.updated': {
      const sub = event.data.object as Stripe.Subscription
      const householdId = await resolveHousehold(sub, store)
      if (!householdId) {
        return { status: 'ignored', eventType: event.type, reason: 'unknown household' }
      }
      return applyFromSubscription(sub, householdId, store, planFor, eventAt, event.type)
    }

    case 'customer.subscription.deleted': {
      const sub = event.data.object as Stripe.Subscription
      const householdId = await resolveHousehold(sub, store)
      if (!householdId) {
        return { status: 'ignored', eventType: event.type, reason: 'unknown household' }
      }

      // Back to free. Tier and status are both written: leaving tier at 'plus'
      // with status 'canceled' would be correct for reporting but relies on
      // every reader remembering to consult status.
      const applied = await store.applySubscription({
        householdId,
        stripeCustomerId: idOf(sub.customer),
        stripeSubscriptionId: sub.id,
        stripePriceId: priceIdOf(sub),
        tier: 'free',
        status: 'canceled',
        billingInterval: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        trialEnd: null,
        cancelAtPeriodEnd: false,
        eventAt,
      })
      return applied
        ? { status: 'processed', eventType: event.type }
        : { status: 'stale', eventType: event.type }
    }

    case 'invoice.payment_failed':
    case 'invoice.paid': {
      const invoice = event.data.object as Stripe.Invoice
      const subscriptionId = invoiceSubscriptionId(invoice)
      if (!subscriptionId) {
        return { status: 'ignored', eventType: event.type, reason: 'invoice has no subscription' }
      }

      // Re-read the subscription rather than inferring the new status from the
      // invoice. Stripe has already decided whether this failure means
      // past_due, unpaid or canceled, and its answer depends on the account's
      // dunning settings — which this code does not know.
      const sub = await store.fetchSubscription(subscriptionId)
      const householdId = await resolveHousehold(sub, store)
      if (!householdId) {
        return { status: 'ignored', eventType: event.type, reason: 'unknown household' }
      }
      return applyFromSubscription(sub, householdId, store, planFor, eventAt, event.type)
    }

    default:
      // PRD FR-3: unhandled types are logged and acknowledged, never 4xx'd —
      // a 4xx makes Stripe retry an event we will never want.
      return { status: 'ignored', eventType: event.type, reason: 'unhandled event type' }
  }
}

async function resolveHousehold(
  sub: Stripe.Subscription,
  store: WebhookStore
): Promise<string | null> {
  const fromMetadata = householdIdOf(sub)
  if (fromMetadata) return fromMetadata

  const customerId = idOf(sub.customer)
  if (!customerId) return null
  return store.householdForCustomer(customerId)
}

async function applyFromSubscription(
  sub: Stripe.Subscription,
  householdId: string,
  store: WebhookStore,
  planFor: PlanResolver,
  eventAt: string,
  eventType: string
): Promise<HandleResult> {
  const plan = resolveTier(sub, planFor)
  if (!plan) {
    // Deliberately not a downgrade. See resolveTier.
    return { status: 'ignored', eventType, reason: 'unrecognised price' }
  }

  const window = periodWindow(sub)

  const applied = await store.applySubscription({
    householdId,
    stripeCustomerId: idOf(sub.customer),
    stripeSubscriptionId: sub.id,
    stripePriceId: priceIdOf(sub),
    tier: plan.tier,
    status: mapStripeStatus(sub.status),
    billingInterval: plan.interval,
    currentPeriodStart: window.start,
    currentPeriodEnd: window.end,
    trialEnd: unixToIso(sub.trial_end),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    eventAt,
  })

  return applied ? { status: 'processed', eventType } : { status: 'stale', eventType }
}

/**
 * Find the subscription an invoice belongs to.
 *
 * `invoice.subscription` was moved under `invoice.parent.subscription_details`
 * in the 2025-04 API. Both shapes are read so the handler survives an API
 * version change on the Stripe account — the failure mode of getting this
 * wrong is that every payment failure is silently ignored.
 */
export function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const legacy = (invoice as unknown as { subscription?: string | { id: string } }).subscription
  if (legacy) return idOf(legacy)

  const parent = (
    invoice as unknown as {
      parent?: { subscription_details?: { subscription?: string | { id: string } } }
    }
  ).parent
  return idOf(parent?.subscription_details?.subscription)
}
