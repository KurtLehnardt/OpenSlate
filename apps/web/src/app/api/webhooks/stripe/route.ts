import { NextResponse } from 'next/server'

import { getStripe, getWebhookSecret, planForPriceId } from '@/lib/billing/stripe'
import { createWebhookStore } from '@/lib/billing/webhook-store'
import {
  WebhookSignatureError,
  handleStripeEvent,
  verifyStripeSignature,
} from '@/lib/billing/webhook'

/**
 * POST /api/webhooks/stripe
 *
 * A Route Handler, not a server action: server actions require a session and a
 * CSRF-bearing form post, neither of which Stripe has.
 *
 * `nodejs` runtime because `stripe.webhooks.constructEvent` uses Node's crypto
 * for its synchronous HMAC. On the edge runtime it would have to be
 * `constructEventAsync`, and the synchronous call silently... does not exist.
 * Pinning the runtime keeps that from becoming a deploy-time surprise.
 *
 * `force-dynamic` because a cached billing webhook is a webhook that runs once.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  // ==========================================================================
  // THE RAW BODY
  // ==========================================================================
  // `request.text()` returns the body exactly as it arrived. Signature
  // verification recomputes an HMAC over those bytes, so anything that parses
  // and re-serialises first — `request.json()`, a logging round trip — changes
  // key order and whitespace and makes every signature fail.
  //
  // Next.js App Router Route Handlers do NOT pre-parse the body (that was the
  // Pages Router's `bodyParser`, and its `export const config = { api: { ... } }`
  // escape hatch does not exist here and would be silently ignored if copied
  // in). The body is an untouched stream until something reads it, and the
  // first and only thing that reads it here is this line. The string then goes
  // straight into verifyStripeSignature, whose signature accepts `string` and
  // nothing else, so no later refactor can hand it a parsed object.
  //
  // The event is parsed ONLY as the return value of constructEvent — this
  // handler never calls JSON.parse on the payload itself.
  const rawBody = await request.text()
  const signature = request.headers.get('stripe-signature')

  let stripe: ReturnType<typeof getStripe>
  let secret: string
  try {
    stripe = getStripe()
    secret = getWebhookSecret()
  } catch (err) {
    console.error('[stripe-webhook] not configured:', err)
    return NextResponse.json({ error: 'Stripe is not configured' }, { status: 500 })
  }

  let event
  try {
    event = verifyStripeSignature(stripe, rawBody, signature, secret)
  } catch (err) {
    // PRD FR-4: invalid or missing signature -> 400, nothing processed. A 400
    // also tells Stripe not to retry, which is right: a bad signature will
    // never become a good one.
    const message = err instanceof WebhookSignatureError ? err.message : 'Invalid signature'
    console.warn('[stripe-webhook] rejected:', message)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  try {
    const result = await handleStripeEvent(event, createWebhookStore(), planForPriceId)

    if (result.status === 'ignored') {
      console.info(`[stripe-webhook] ${event.id} ${event.type} ignored: ${result.reason}`)
    } else {
      console.info(`[stripe-webhook] ${event.id} ${event.type} -> ${result.status}`)
    }

    // Everything non-throwing is a 200, including duplicates and ignored types
    // (PRD FR-3). Answering 4xx to an event we simply do not care about makes
    // Stripe retry it for three days and eventually disable the endpoint.
    return NextResponse.json({ received: true, status: result.status })
  } catch (err) {
    // 500 so Stripe retries. The ledger row is already marked `failed`, which
    // is the only state a retry can re-claim.
    console.error(`[stripe-webhook] ${event.id} ${event.type} failed:`, err)
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 })
  }
}
