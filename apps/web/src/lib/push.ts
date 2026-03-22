import webpush from 'web-push'
import { createAdminClient } from '@/lib/supabase/admin'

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
 * Returns { gone: true } if the subscription is expired (410),
 * so the caller can delete it.
 */
export async function sendPushNotification(
  subscription: PushSubscriptionKeys,
  payload: PushPayload
): Promise<{ gone: boolean }> {
  ensureVapidConfigured()
  try {
    await webpush.sendNotification(subscription, JSON.stringify(payload))
    return { gone: false }
  } catch (err: unknown) {
    const error = err as { statusCode?: number }
    if (error.statusCode === 410) {
      return { gone: true }
    }
    console.error('Push notification error:', error)
    throw err
  }
}

/**
 * Send a push notification to all subscriptions for a given member.
 * Automatically deletes expired (410) subscriptions.
 */
export async function sendToMember(
  memberId: string,
  payload: PushPayload
): Promise<void> {
  const admin = createAdminClient()

  const { data: subscriptions, error } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('member_id', memberId)

  if (error) {
    console.error('Failed to fetch push subscriptions for member:', error)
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

/**
 * Send a push notification to all subscribed members in a household.
 * Automatically deletes expired (410) subscriptions.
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
