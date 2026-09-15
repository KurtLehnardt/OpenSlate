import { describe, it, expect, beforeEach, vi } from 'vitest'
import Stripe from 'stripe'

import {
  HANDLED_EVENT_TYPES,
  WebhookSignatureError,
  handleStripeEvent,
  invoiceSubscriptionId,
  mapStripeStatus,
  periodWindow,
  priceIdOf,
  resolveTier,
  verifyStripeSignature,
  type PlanResolver,
  type SubscriptionUpsert,
  type WebhookStore,
} from '@/lib/billing/webhook'

/**
 * These tests drive the real code paths, not re-implementations of them.
 *
 * Signature tests use Stripe's own `generateTestHeaderString` to produce
 * genuine signatures and then call the real `verifyStripeSignature`, which
 * calls the real `stripe.webhooks.constructEvent`. If the verification were
 * removed, or handed a re-serialised body, these fail.
 *
 * Handler tests run the real `handleStripeEvent` against an in-memory store
 * that COUNTS its writes, so "idempotent" is asserted as "the second delivery
 * performed zero additional writes" rather than as "a mock was called once".
 */

const SECRET = 'whsec_test_secret_do_not_use_in_production'

// Constructing a Stripe client performs no network I/O; the key is never used
// by constructEvent, which is pure HMAC over the payload.
const stripe = new Stripe('sk_test_dummy_key_for_signature_verification_only')

function sign(payload: string, opts: { secret?: string; timestamp?: number } = {}) {
  return stripe.webhooks.generateTestHeaderString({
    payload,
    secret: opts.secret ?? SECRET,
    timestamp: opts.timestamp,
  })
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const PRICE_PLUS_MONTHLY = 'price_plus_monthly_123'
const PRICE_PRO_YEARLY = 'price_pro_yearly_456'

const planFor: PlanResolver = (priceId) => {
  if (priceId === PRICE_PLUS_MONTHLY) return { tier: 'plus', interval: 'month' }
  if (priceId === PRICE_PRO_YEARLY) return { tier: 'pro', interval: 'year' }
  return null
}

const JAN_1 = Math.floor(Date.UTC(2026, 0, 1) / 1000)
const FEB_1 = Math.floor(Date.UTC(2026, 1, 1) / 1000)

function subscription(overrides: Record<string, unknown> = {}): Stripe.Subscription {
  return {
    id: 'sub_123',
    object: 'subscription',
    customer: 'cus_123',
    status: 'trialing',
    cancel_at_period_end: false,
    trial_end: FEB_1,
    metadata: { household_id: 'hh_1' },
    items: {
      object: 'list',
      data: [
        {
          id: 'si_1',
          price: { id: PRICE_PLUS_MONTHLY, recurring: { interval: 'month' } },
          current_period_start: JAN_1,
          current_period_end: FEB_1,
        },
      ],
    },
    ...overrides,
  } as unknown as Stripe.Subscription
}

function event(
  type: string,
  object: unknown,
  overrides: { id?: string; created?: number } = {}
): Stripe.Event {
  return {
    id: overrides.id ?? 'evt_1',
    object: 'event',
    type,
    created: overrides.created ?? JAN_1,
    data: { object },
  } as unknown as Stripe.Event
}

// ---------------------------------------------------------------------------
// In-memory store
// ---------------------------------------------------------------------------

interface LedgerRow {
  status: 'processing' | 'completed' | 'failed'
  attempts: number
}

function makeStore(opts: { sub?: Stripe.Subscription; households?: Record<string, string> } = {}) {
  const ledger = new Map<string, LedgerRow>()
  const applied: SubscriptionUpsert[] = []
  /** Last event time applied per household, so ordering can be enforced. */
  const appliedAt = new Map<string, string>()
  let fetchCount = 0

  const store: WebhookStore = {
    async claimEvent(eventId) {
      const existing = ledger.get(eventId)
      if (!existing) {
        ledger.set(eventId, { status: 'processing', attempts: 1 })
        return true
      }
      if (existing.status === 'failed') {
        ledger.set(eventId, { status: 'processing', attempts: existing.attempts + 1 })
        return true
      }
      return false
    },
    async markEventCompleted(eventId) {
      const row = ledger.get(eventId)
      if (row) row.status = 'completed'
    },
    async markEventFailed(eventId) {
      const row = ledger.get(eventId)
      if (row) row.status = 'failed'
    },
    async householdForCustomer(customerId) {
      return opts.households?.[customerId] ?? null
    },
    async fetchSubscription() {
      fetchCount++
      if (!opts.sub) throw new Error('no subscription fixture configured')
      return opts.sub
    },
    async applySubscription(upsert) {
      const last = appliedAt.get(upsert.householdId)
      if (last && upsert.eventAt < last) return false
      appliedAt.set(upsert.householdId, upsert.eventAt)
      applied.push(upsert)
      return true
    },
  }

  return { store, ledger, applied, get fetchCount() { return fetchCount } }
}

// ===========================================================================
// Signature verification — PRD FR-4 / NFR-3
// ===========================================================================

describe('verifyStripeSignature', () => {
  const payload = JSON.stringify({ id: 'evt_sig', type: 'ping', data: { object: {} } })

  it('accepts a correctly signed payload and returns the parsed event', () => {
    const parsed = verifyStripeSignature(stripe, payload, sign(payload), SECRET)
    expect(parsed.id).toBe('evt_sig')
    expect(parsed.type).toBe('ping')
  })

  it('rejects a missing Stripe-Signature header', () => {
    expect(() => verifyStripeSignature(stripe, payload, null, SECRET)).toThrow(
      WebhookSignatureError
    )
    expect(() => verifyStripeSignature(stripe, payload, null, SECRET)).toThrow(/Missing/)
  })

  it('rejects an empty signature header', () => {
    expect(() => verifyStripeSignature(stripe, payload, '', SECRET)).toThrow(
      WebhookSignatureError
    )
  })

  it('rejects a signature produced with a different secret', () => {
    const header = sign(payload, { secret: 'whsec_some_other_secret' })
    expect(() => verifyStripeSignature(stripe, payload, header, SECRET)).toThrow(
      WebhookSignatureError
    )
  })

  it('rejects a garbage signature header', () => {
    expect(() =>
      verifyStripeSignature(stripe, payload, 't=123,v1=deadbeef', SECRET)
    ).toThrow(WebhookSignatureError)
  })

  it('rejects when the body was modified after signing', () => {
    const header = sign(payload)
    const tampered = payload.replace('"ping"', '"checkout.session.completed"')
    expect(tampered).not.toBe(payload)
    expect(() => verifyStripeSignature(stripe, tampered, header, SECRET)).toThrow(
      WebhookSignatureError
    )
  })

  it('rejects a body that was merely re-serialised — the raw bytes are what is signed', () => {
    // This is the failure mode of calling request.json() and re-stringifying:
    // semantically identical JSON, different bytes, invalid signature.
    const header = sign(payload)
    const reserialised = JSON.stringify(JSON.parse(payload), null, 2)
    expect(JSON.parse(reserialised)).toEqual(JSON.parse(payload))
    expect(() => verifyStripeSignature(stripe, reserialised, header, SECRET)).toThrow(
      WebhookSignatureError
    )
  })

  it('rejects a captured request replayed outside the timestamp tolerance', () => {
    const sixMinutesAgo = Math.floor(Date.now() / 1000) - 360
    const header = sign(payload, { timestamp: sixMinutesAgo })

    // The signature itself is valid — only the age is wrong.
    expect(() => verifyStripeSignature(stripe, payload, header, SECRET, 300)).toThrow(
      WebhookSignatureError
    )

    // Proof that the rejection is about age and not about the signature: widen
    // the tolerance and the very same header verifies.
    expect(
      verifyStripeSignature(stripe, payload, header, SECRET, 3600).id
    ).toBe('evt_sig')
  })

  it('rejects when no webhook secret is configured', () => {
    expect(() => verifyStripeSignature(stripe, payload, sign(payload), '')).toThrow(
      /not configured/
    )
  })
})

// ===========================================================================
// Idempotency — PRD FR-3 / NFR-9
// ===========================================================================

describe('handleStripeEvent idempotency', () => {
  let ctx: ReturnType<typeof makeStore>

  beforeEach(() => {
    ctx = makeStore({ sub: subscription() })
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('processes a subscription event once and writes exactly one row', async () => {
    const result = await handleStripeEvent(
      event('customer.subscription.updated', subscription()),
      ctx.store,
      planFor
    )

    expect(result.status).toBe('processed')
    expect(ctx.applied).toHaveLength(1)
    expect(ctx.applied[0].tier).toBe('plus')
    expect(ctx.applied[0].status).toBe('trialing')
    expect(ctx.ledger.get('evt_1')?.status).toBe('completed')
  })

  it('performs ZERO additional writes when Stripe redelivers the same event', async () => {
    const e = event('customer.subscription.updated', subscription())

    await handleStripeEvent(e, ctx.store, planFor)
    expect(ctx.applied).toHaveLength(1)

    const replay = await handleStripeEvent(e, ctx.store, planFor)

    expect(replay.status).toBe('duplicate')
    expect(ctx.applied).toHaveLength(1)
    expect(ctx.ledger.get('evt_1')?.attempts).toBe(1)
  })

  it('treats two different event ids carrying the same change as two events', async () => {
    // Idempotency is keyed on the Stripe event id, which is the only thing
    // Stripe guarantees is stable across a retry.
    await handleStripeEvent(
      event('customer.subscription.updated', subscription(), { id: 'evt_a' }),
      ctx.store,
      planFor
    )
    await handleStripeEvent(
      event('customer.subscription.updated', subscription(), { id: 'evt_b', created: JAN_1 + 10 }),
      ctx.store,
      planFor
    )
    expect(ctx.applied).toHaveLength(2)
  })

  it('marks the ledger failed and rethrows when a handler blows up, so Stripe retries', async () => {
    const failing = makeStore({ sub: subscription() })
    failing.store.applySubscription = async () => {
      throw new Error('database is on fire')
    }

    await expect(
      handleStripeEvent(event('customer.subscription.updated', subscription()), failing.store, planFor)
    ).rejects.toThrow('database is on fire')

    expect(failing.ledger.get('evt_1')?.status).toBe('failed')
  })

  it('re-claims a failed event on retry so the failure is not swallowed', async () => {
    const flaky = makeStore({ sub: subscription() })
    let calls = 0
    const realApply = flaky.store.applySubscription
    flaky.store.applySubscription = async (u) => {
      calls++
      if (calls === 1) throw new Error('transient')
      return realApply(u)
    }

    const e = event('customer.subscription.updated', subscription())
    await expect(handleStripeEvent(e, flaky.store, planFor)).rejects.toThrow('transient')

    const retry = await handleStripeEvent(e, flaky.store, planFor)
    expect(retry.status).toBe('processed')
    expect(flaky.ledger.get('evt_1')?.attempts).toBe(2)
    expect(flaky.applied).toHaveLength(1)
  })
})

// ===========================================================================
// Event handlers
// ===========================================================================

describe('handleStripeEvent handlers', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('checkout.session.completed fetches the subscription and grants the tier', async () => {
    const ctx = makeStore({ sub: subscription() })

    const result = await handleStripeEvent(
      event('checkout.session.completed', {
        id: 'cs_1',
        mode: 'subscription',
        subscription: 'sub_123',
        customer: 'cus_123',
        client_reference_id: 'hh_1',
      }),
      ctx.store,
      planFor
    )

    expect(result.status).toBe('processed')
    expect(ctx.fetchCount).toBe(1)
    expect(ctx.applied[0]).toMatchObject({
      householdId: 'hh_1',
      tier: 'plus',
      billingInterval: 'month',
      status: 'trialing',
      stripeSubscriptionId: 'sub_123',
      stripeCustomerId: 'cus_123',
      cancelAtPeriodEnd: false,
    })
    expect(ctx.applied[0].currentPeriodEnd).toBe(new Date(FEB_1 * 1000).toISOString())
  })

  it('checkout.session.completed falls back to client_reference_id when metadata is absent', async () => {
    const ctx = makeStore({ sub: subscription({ metadata: {} }) })

    await handleStripeEvent(
      event('checkout.session.completed', {
        id: 'cs_1',
        mode: 'subscription',
        subscription: 'sub_123',
        client_reference_id: 'hh_from_session',
      }),
      ctx.store,
      planFor
    )

    expect(ctx.applied[0].householdId).toBe('hh_from_session')
  })

  it('checkout.session.completed throws when no household can be identified', async () => {
    const ctx = makeStore({ sub: subscription({ metadata: {} }) })

    await expect(
      handleStripeEvent(
        event('checkout.session.completed', {
          id: 'cs_1',
          mode: 'subscription',
          subscription: 'sub_123',
        }),
        ctx.store,
        planFor
      )
    ).rejects.toThrow(/no household id/)
  })

  it('ignores a one-off payment checkout session', async () => {
    const ctx = makeStore({ sub: subscription() })
    const result = await handleStripeEvent(
      event('checkout.session.completed', { id: 'cs_1', mode: 'payment' }),
      ctx.store,
      planFor
    )
    expect(result.status).toBe('ignored')
    expect(ctx.applied).toHaveLength(0)
  })

  it('customer.subscription.deleted drops the household to free', async () => {
    const ctx = makeStore()

    const result = await handleStripeEvent(
      event('customer.subscription.deleted', subscription({ status: 'canceled' })),
      ctx.store,
      planFor
    )

    expect(result.status).toBe('processed')
    expect(ctx.applied[0]).toMatchObject({
      householdId: 'hh_1',
      tier: 'free',
      status: 'canceled',
      currentPeriodEnd: null,
      trialEnd: null,
    })
  })

  it('resolves the household from the Stripe customer when metadata is missing', async () => {
    const ctx = makeStore({ households: { cus_999: 'hh_from_customer' } })

    await handleStripeEvent(
      event(
        'customer.subscription.deleted',
        subscription({ customer: 'cus_999', metadata: {}, status: 'canceled' })
      ),
      ctx.store,
      planFor
    )

    expect(ctx.applied[0].householdId).toBe('hh_from_customer')
  })

  it('ignores an event whose household cannot be resolved at all', async () => {
    const ctx = makeStore()
    const result = await handleStripeEvent(
      event('customer.subscription.updated', subscription({ metadata: {}, customer: 'cus_unknown' })),
      ctx.store,
      planFor
    )
    expect(result.status).toBe('ignored')
    expect(ctx.applied).toHaveLength(0)
  })

  it('invoice.payment_failed re-reads the subscription and records past_due', async () => {
    const ctx = makeStore({ sub: subscription({ status: 'past_due' }) })

    const result = await handleStripeEvent(
      event('invoice.payment_failed', { id: 'in_1', subscription: 'sub_123' }),
      ctx.store,
      planFor
    )

    expect(result.status).toBe('processed')
    expect(ctx.applied[0].status).toBe('past_due')
    // past_due keeps the tier: cutting a family off mid-dunning turns a failed
    // card into a cancellation.
    expect(ctx.applied[0].tier).toBe('plus')
  })

  it('invoice.paid moves a trialing subscription to active', async () => {
    const ctx = makeStore({ sub: subscription({ status: 'active', trial_end: null }) })

    await handleStripeEvent(
      event('invoice.paid', { id: 'in_2', subscription: 'sub_123' }),
      ctx.store,
      planFor
    )

    expect(ctx.applied[0].status).toBe('active')
    expect(ctx.applied[0].trialEnd).toBeNull()
  })

  it('ignores an invoice with no subscription attached', async () => {
    const ctx = makeStore()
    const result = await handleStripeEvent(
      event('invoice.paid', { id: 'in_3' }),
      ctx.store,
      planFor
    )
    expect(result.status).toBe('ignored')
  })

  it('does NOT downgrade a paying customer when the price id is unrecognised', async () => {
    const ctx = makeStore()

    const result = await handleStripeEvent(
      event(
        'customer.subscription.updated',
        subscription({
          metadata: { household_id: 'hh_1' },
          items: { data: [{ id: 'si_x', price: { id: 'price_unknown', recurring: { interval: 'month' } } }] },
        })
      ),
      ctx.store,
      planFor
    )

    expect(result.status).toBe('ignored')
    expect(ctx.applied).toHaveLength(0)
  })

  it('acknowledges an unhandled event type without touching the subscription', async () => {
    const ctx = makeStore()
    const result = await handleStripeEvent(
      event('customer.discount.created', { id: 'di_1' }),
      ctx.store,
      planFor
    )
    expect(result.status).toBe('ignored')
    expect(ctx.applied).toHaveLength(0)
  })

  it('drops an out-of-order event rather than resurrecting a cancelled plan', async () => {
    const ctx = makeStore({ sub: subscription() })

    // Cancellation happens at T+100.
    await handleStripeEvent(
      event('customer.subscription.deleted', subscription({ status: 'canceled' }), {
        id: 'evt_del',
        created: JAN_1 + 100,
      }),
      ctx.store,
      planFor
    )
    expect(ctx.applied).toHaveLength(1)
    expect(ctx.applied[0].tier).toBe('free')

    // A delayed update created at T+50 arrives afterwards.
    const late = await handleStripeEvent(
      event('customer.subscription.updated', subscription({ status: 'active' }), {
        id: 'evt_late',
        created: JAN_1 + 50,
      }),
      ctx.store,
      planFor
    )

    expect(late.status).toBe('stale')
    expect(ctx.applied).toHaveLength(1)
  })

  it('upgrades plus -> pro from the price id alone', async () => {
    const ctx = makeStore()

    await handleStripeEvent(
      event(
        'customer.subscription.updated',
        subscription({
          status: 'active',
          items: { data: [{ id: 'si_2', price: { id: PRICE_PRO_YEARLY, recurring: { interval: 'year' } } }] },
        })
      ),
      ctx.store,
      planFor
    )

    expect(ctx.applied[0]).toMatchObject({ tier: 'pro', billingInterval: 'year' })
  })

  it('records a pending cancellation without removing access', async () => {
    const ctx = makeStore()

    await handleStripeEvent(
      event(
        'customer.subscription.updated',
        subscription({ status: 'active', cancel_at_period_end: true })
      ),
      ctx.store,
      planFor
    )

    expect(ctx.applied[0]).toMatchObject({
      tier: 'plus',
      status: 'active',
      cancelAtPeriodEnd: true,
    })
  })
})

// ===========================================================================
// Stripe object readers
// ===========================================================================

describe('mapStripeStatus', () => {
  it.each([
    ['active', 'active'],
    ['trialing', 'trialing'],
    ['past_due', 'past_due'],
    ['canceled', 'canceled'],
    ['incomplete', 'incomplete'],
    ['unpaid', 'unpaid'],
  ])('passes %s through unchanged', (input, expected) => {
    expect(mapStripeStatus(input)).toBe(expected)
  })

  it('maps incomplete_expired to canceled', () => {
    expect(mapStripeStatus('incomplete_expired')).toBe('canceled')
  })

  it('maps paused to canceled, so a paused plan is not entitling', () => {
    expect(mapStripeStatus('paused')).toBe('canceled')
  })

  it('maps an unknown status to canceled rather than guessing', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(mapStripeStatus('quantum_superposition')).toBe('canceled')
  })
})

describe('periodWindow', () => {
  it('reads the window from the subscription item (2025-03-31 API and later)', () => {
    expect(periodWindow(subscription())).toEqual({
      start: new Date(JAN_1 * 1000).toISOString(),
      end: new Date(FEB_1 * 1000).toISOString(),
    })
  })

  it('falls back to the legacy top-level fields', () => {
    const legacy = subscription({
      items: { data: [{ id: 'si_1', price: { id: PRICE_PLUS_MONTHLY } }] },
      current_period_start: JAN_1,
      current_period_end: FEB_1,
    })
    expect(periodWindow(legacy)).toEqual({
      start: new Date(JAN_1 * 1000).toISOString(),
      end: new Date(FEB_1 * 1000).toISOString(),
    })
  })

  it('returns nulls rather than Invalid Date when neither shape is present', () => {
    const bare = subscription({ items: { data: [{ id: 'si_1', price: { id: 'p' } }] } })
    expect(periodWindow(bare)).toEqual({ start: null, end: null })
  })
})

describe('resolveTier', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('prefers the price id, because that is what the customer is charged for', () => {
    const sub = subscription({ metadata: { household_id: 'hh_1', tier: 'pro' } })
    expect(resolveTier(sub, planFor)).toEqual({ tier: 'plus', interval: 'month' })
  })

  it('falls back to metadata when the price is not configured locally', () => {
    const sub = subscription({
      metadata: { household_id: 'hh_1', tier: 'pro', billing_interval: 'year' },
      items: { data: [{ id: 'si_1', price: { id: 'price_unconfigured' } }] },
    })
    expect(resolveTier(sub, planFor)).toEqual({ tier: 'pro', interval: 'year' })
  })

  it('never resolves to free from metadata', () => {
    const sub = subscription({
      metadata: { household_id: 'hh_1', tier: 'free' },
      items: { data: [{ id: 'si_1', price: { id: 'price_unconfigured' } }] },
    })
    expect(resolveTier(sub, planFor)).toBeNull()
  })

  it('returns null when nothing resolves', () => {
    const sub = subscription({
      metadata: {},
      items: { data: [{ id: 'si_1', price: { id: 'price_unconfigured' } }] },
    })
    expect(resolveTier(sub, planFor)).toBeNull()
  })
})

describe('priceIdOf', () => {
  it('reads the first item price', () => {
    expect(priceIdOf(subscription())).toBe(PRICE_PLUS_MONTHLY)
  })

  it('returns null for a subscription with no items', () => {
    expect(priceIdOf(subscription({ items: { data: [] } }))).toBeNull()
  })
})

describe('invoiceSubscriptionId', () => {
  it('reads the legacy top-level field', () => {
    expect(invoiceSubscriptionId({ subscription: 'sub_legacy' } as never)).toBe('sub_legacy')
  })

  it('reads the 2025-04 parent.subscription_details shape', () => {
    expect(
      invoiceSubscriptionId({
        parent: { subscription_details: { subscription: 'sub_new' } },
      } as never)
    ).toBe('sub_new')
  })

  it('unwraps an expanded subscription object', () => {
    expect(invoiceSubscriptionId({ subscription: { id: 'sub_expanded' } } as never)).toBe(
      'sub_expanded'
    )
  })

  it('returns null when the invoice is not subscription-related', () => {
    expect(invoiceSubscriptionId({ id: 'in_1' } as never)).toBeNull()
  })
})

describe('HANDLED_EVENT_TYPES', () => {
  it('covers every event type PRD FR-3 requires', () => {
    for (const required of [
      'checkout.session.completed',
      'customer.subscription.updated',
      'customer.subscription.deleted',
      'invoice.payment_failed',
      'invoice.paid',
    ]) {
      expect(HANDLED_EVENT_TYPES).toContain(required)
    }
  })
})
