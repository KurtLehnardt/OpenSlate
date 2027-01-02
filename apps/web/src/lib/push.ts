import webpush from 'web-push'
import { createAdminClient } from '@/lib/supabase/admin'
import { isPushServiceEndpoint } from '@/lib/push-endpoint'

/** Socket inactivity limit for one push request. */
const PUSH_TIMEOUT_MS = 10_000

let vapidConfigured = false

function ensureVapidConfigured() {
  if (vapidConfigured) return
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@skylite.app'
  if (!publicKey || !privateKey) {
    throw new Error('VAPID keys not configured. Set NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY env vars.')
  }
  webpush.setVapidDetails(subject, publicKey, privateKey)
  vapidConfigured = true
}

interface PushSubscriptionKeys {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

interface PushPayload {
  title: string
  body: string
  url?: string
  icon?: string
  tag?: string
}

/**
 * Send a push notification to a single subscription.
 * Returns { gone: true } if the push service says the endpoint no longer
 * exists (404 or 410), so the caller can delete it. Any other error is
 * rethrown and the subscription is kept. Returns { skipped: true }, with
 * nothing sent, for an endpoint that is not at a browser push service: it can
 * never be delivered, so it is not an error to retry either.
 */
export async function sendPushNotification(
  subscription: PushSubscriptionKeys,
  payload: PushPayload
): Promise<{ gone: boolean; skipped?: boolean }> {
  if (!isPushServiceEndpoint(subscription.endpoint)) return { gone: false, skipped: true }
  ensureVapidConfigured()
  try {
    await webpush.sendNotification(subscription, JSON.stringify(payload), { timeout: PUSH_TIMEOUT_MS })
    return { gone: false }
  } catch (err: unknown) {
    const error = err as { statusCode?: number }
    if (error.statusCode === 404 || error.statusCode === 410) {
      return { gone: true }
    }
    console.error('Push notification error:', error)
    throw err
  }
}

/** What happened when pushing to one member's subscriptions. */
export interface MemberSendResult {
  /** The subscription lookup itself failed; nothing was attempted. */
  lookupFailed: boolean
  /** Pushes the push service accepted. */
  delivered: number
  /** Pushes that errored (not counting expired 404/410 subscriptions). */
  failed: number
}

/**
 * Send a push notification to all subscriptions for a given member.
 * Only web subscriptions with an endpoint are used: mobile rows (platform
 * ios/android) have a NULL endpoint and are delivered through Expo instead.
 * Automatically deletes expired (404/410) subscriptions.
 *
 * Never rejects. Callers that must not record a delivery that did not happen
 * (the reminder cron) inspect the returned counts.
 */
export async function sendToMember(
  memberId: string,
  payload: PushPayload
): Promise<MemberSendResult> {
  const admin = createAdminClient()

  const { data: subscriptions, error } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('member_id', memberId)
    .eq('platform', 'web')
    .not('endpoint', 'is', null)

  if (error) {
    console.error('Failed to fetch push subscriptions for member:', error)
    return { lookupFailed: true, delivered: 0, failed: 0 }
  }

  if (!subscriptions || subscriptions.length === 0) {
    return { lookupFailed: false, delivered: 0, failed: 0 }
  }

  const expiredIds: string[] = []
  let delivered = 0
  let failed = 0

  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        const result = await sendPushNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload
        )
        if (result.gone) {
          expiredIds.push(sub.id)
        } else if (!result.skipped) {
          delivered++
        }
      } catch {
        // Push-service errors are logged by sendPushNotification; a missing
        // VAPID configuration also lands here. Either way the caller sees it
        // in `failed`.
        failed++
      }
    })
  )

  if (expiredIds.length > 0) {
    await admin
      .from('push_subscriptions')
      .delete()
      .in('id', expiredIds)
  }

  return { lookupFailed: false, delivered, failed }
}

/**
 * Send a push notification to all subscribed members in a household.
 * Only web subscriptions with an endpoint are used. Automatically deletes
 * expired (404/410) subscriptions.
 */
export async function sendToHousehold(
  householdId: string,
  payload: PushPayload
): Promise<void> {
  const admin = createAdminClient()

  const { data: subscriptions, error } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('household_id', householdId)
    .eq('platform', 'web')
    .not('endpoint', 'is', null)

  if (error) {
    console.error('Failed to fetch push subscriptions for household:', error)
    return
  }

  if (!subscriptions || subscriptions.length === 0) return

  const expiredIds: string[] = []

  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      const result = await sendPushNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload
      )
      if (result.gone) {
        expiredIds.push(sub.id)
      }
    })
  )

  if (expiredIds.length > 0) {
    await admin
      .from('push_subscriptions')
      .delete()
      .in('id', expiredIds)
  }
}
