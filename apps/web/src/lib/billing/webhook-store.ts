import 'server-only'

import type Stripe from 'stripe'

import { createAdminClient } from '@/lib/supabase/admin'
import { getStripe } from './stripe'
import type { SubscriptionUpsert, WebhookStore } from './webhook'

/**
 * The Supabase-backed WebhookStore.
 *
 * SERVICE ROLE ONLY, and not by preference — by necessity. A webhook request
 * carries a Stripe signature, not a user session, so there is no cookie to
 * build an RLS-scoped client from. Migration 00033 revokes every write on
 * `subscriptions` and `usage_counters` from `anon` and `authenticated`, and
 * 00030 revoked column-level UPDATE on `households.is_premium`, so this module
 * is the only writer of either. That is the design: before 00030, any household
 * admin could self-grant premium from the browser console.
 */
export function createWebhookStore(): WebhookStore {
  const admin = createAdminClient()

  return {
    async claimEvent(eventId, eventType, stripeCreatedAt) {
      const { data, error } = await admin.rpc('claim_stripe_webhook_event', {
        p_event_id: eventId,
        p_event_type: eventType,
        p_stripe_created_at: stripeCreatedAt,
      } as never)

      if (error) {
        // Fail closed by throwing: the route answers 500 and Stripe retries.
        // Processing without a claim would defeat the whole idempotency story.
        throw new Error(`failed to claim webhook event ${eventId}: ${error.message}`)
      }
      return data === true
    },

    async markEventCompleted(eventId) {
      const { error } = await admin
        .from('stripe_webhook_events')
        .update({ status: 'completed', processed_at: new Date().toISOString(), last_error: null })
        .eq('id', eventId)
      if (error) {
        // The work is already done; a failure to bookkeep should not un-do it.
        // Worst case Stripe retries and the handler runs again — which is why
        // every handler is written to be replay-safe on its own.
        console.error(`[stripe-webhook] could not mark ${eventId} completed:`, error.message)
      }
    },

    async markEventFailed(eventId, message) {
      const { error } = await admin
        .from('stripe_webhook_events')
        .update({ status: 'failed', last_error: message.slice(0, 2000) })
        .eq('id', eventId)
      if (error) {
        console.error(`[stripe-webhook] could not mark ${eventId} failed:`, error.message)
      }
    },

    async householdForCustomer(customerId) {
      const { data } = await admin
        .from('subscriptions')
        .select('household_id')
        .eq('stripe_customer_id', customerId)
        .maybeSingle()
      return (data as { household_id?: string } | null)?.household_id ?? null
    },

    async fetchSubscription(subscriptionId): Promise<Stripe.Subscription> {
      return getStripe().subscriptions.retrieve(subscriptionId)
    },

    async applySubscription(upsert: SubscriptionUpsert): Promise<boolean> {
      const row = {
        household_id: upsert.householdId,
        stripe_customer_id: upsert.stripeCustomerId,
        stripe_subscription_id: upsert.stripeSubscriptionId,
        stripe_price_id: upsert.stripePriceId,
        tier: upsert.tier,
        status: upsert.status,
        billing_interval: upsert.billingInterval,
        current_period_start: upsert.currentPeriodStart,
        current_period_end: upsert.currentPeriodEnd,
        trial_end: upsert.trialEnd,
        cancel_at_period_end: upsert.cancelAtPeriodEnd,
        last_stripe_event_at: upsert.eventAt,
      }

      // Ordering guard, enforced in the WHERE clause rather than by reading the
      // row first. Stripe does not promise delivery order, and a delayed
      // `customer.subscription.updated` arriving after a `deleted` would
      // otherwise resurrect a cancelled plan.
      const { data: updated, error: updateError } = await admin
        .from('subscriptions')
        .update(row as never)
        .eq('household_id', upsert.householdId)
        .or(`last_stripe_event_at.is.null,last_stripe_event_at.lte.${upsert.eventAt}`)
        .select('id')

      if (updateError) {
        throw new Error(`failed to update subscription for ${upsert.householdId}: ${updateError.message}`)
      }

      if (!updated || updated.length === 0) {
        // Either the row does not exist yet, or this event is older than what
        // has already been applied. Distinguish the two.
        const { data: existing } = await admin
          .from('subscriptions')
          .select('id, last_stripe_event_at')
          .eq('household_id', upsert.householdId)
          .maybeSingle()

        if (existing) {
          console.warn(
            `[stripe-webhook] dropped out-of-order event for household ${upsert.householdId} (event ${upsert.eventAt} is older than applied ${(existing as { last_stripe_event_at?: string }).last_stripe_event_at})`
          )
          return false
        }

        const { error: insertError } = await admin.from('subscriptions').insert(row as never)
        if (insertError) {
          throw new Error(
            `failed to insert subscription for ${upsert.householdId}: ${insertError.message}`
          )
        }
      }

      await syncPremiumCache(admin, upsert.householdId, upsert.tier !== 'free')
      return true
    },
  }
}

/**
 * Keep `households.is_premium` in step with the subscription (PRD FR-8).
 *
 * The column is a denormalised cache, not a second source of truth: it exists
 * because photos/actions.ts and photos/page.tsx still read it, and because a
 * boolean is cheap to consult from SQL. `subscriptions` wins any disagreement.
 *
 * A failure here is logged, not thrown. The authoritative row is already
 * written, and failing the whole webhook over a cache write would make Stripe
 * retry an event whose real work succeeded.
 */
async function syncPremiumCache(
  admin: ReturnType<typeof createAdminClient>,
  householdId: string,
  isPremium: boolean
): Promise<void> {
  const { error } = await admin
    .from('households')
    .update({ is_premium: isPremium } as never)
    .eq('id', householdId)

  if (error) {
    console.error(
      `[stripe-webhook] subscription written but is_premium cache not updated for ${householdId}:`,
      error.message
    )
  }
}
