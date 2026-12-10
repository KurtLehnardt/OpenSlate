import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, jsonResponse, errorResponse } from '../_shared/cors.ts'

// This function is called by cron jobs, not directly by clients
// Auth is via CRON_SECRET or service role

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // Verify internal caller (cron secret or service role)
    const authHeader = req.headers.get('Authorization')
    const cronSecret = Deno.env.get('CRON_SECRET')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

    const token = authHeader?.replace('Bearer ', '')
    if (token !== cronSecret && token !== serviceRoleKey) {
      return errorResponse('Unauthorized', 401)
    }

    const { memberIds, title, body, data } = await req.json()

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    // Fetch push subscriptions for target members
    const { data: subscriptions } = await supabase
      .from('push_subscriptions')
      .select('platform, expo_push_token')
      .in('member_id', memberIds)

    if (!subscriptions || subscriptions.length === 0) {
      return jsonResponse({ sent: 0 })
    }

    const webSubs = subscriptions.filter(s => s.platform === 'web')
    const mobileSubs = subscriptions.filter(s => s.platform !== 'web')

    let mobileSent = 0
    let mobileFailed = 0

    // Web push is NOT sent from here: the web-push library is unavailable in
    // Deno, and the Node.js cron routes remain the delivery path for it.
    // This used to report `webSent = webSubs.length` as a placeholder, i.e. it
    // claimed successes for notifications it had never attempted. Report the
    // number of subscriptions it deliberately skipped instead.
    const webSkipped = webSubs.length

    // Expo tokens that the push service says are permanently dead.
    const deadTokens: string[] = []

    // Send mobile push via Expo Push API
    if (mobileSubs.length > 0) {
      const expoPushTokens = mobileSubs
        .map(s => s.expo_push_token)
        .filter(Boolean)

      // Batch into groups of 100
      for (let i = 0; i < expoPushTokens.length; i += 100) {
        const batch = expoPushTokens.slice(i, i + 100)
        const messages = batch.map(token => ({
          to: token,
          title,
          body,
          data: data || {},
          sound: 'default',
          badge: 1,
        }))

        const response = await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(messages),
        })

        if (!response.ok) {
          mobileFailed += batch.length
          console.error(`Expo push batch failed: HTTP ${response.status}`)
          continue
        }

        // A 200 from Expo does NOT mean the messages were delivered. The body
        // carries a per-message ticket, and this code previously never parsed
        // it — so failures were counted as successes and tokens that Expo had
        // already reported as dead were retried 1,440x/day forever.
        const payload = await response.json().catch(() => null)
        const tickets = Array.isArray(payload?.data) ? payload.data : []

        tickets.forEach((ticket: any, idx: number) => {
          if (ticket?.status === 'ok') {
            mobileSent++
            return
          }

          mobileFailed++
          const errorCode = ticket?.details?.error
          console.error(
            `Expo push ticket error for token ${batch[idx]}: ${ticket?.message ?? 'unknown'} (${errorCode ?? 'no code'})`
          )
          // DeviceNotRegistered is permanent — the app was uninstalled or the
          // token was revoked. Prune it so we stop paying to retry it.
          if (errorCode === 'DeviceNotRegistered') {
            deadTokens.push(batch[idx])
          }
        })

        // Expo returned fewer tickets than messages — count the shortfall.
        if (tickets.length < batch.length) {
          mobileFailed += batch.length - tickets.length
        }
      }
    }

    if (deadTokens.length > 0) {
      const { error: pruneError } = await supabase
        .from('push_subscriptions')
        .delete()
        .in('expo_push_token', deadTokens)

      if (pruneError) {
        console.error('Failed to prune dead Expo tokens:', pruneError)
      } else {
        console.info(`Pruned ${deadTokens.length} unregistered Expo token(s)`)
      }
    }

    return jsonResponse({
      sent: mobileSent,
      mobile: mobileSent,
      failed: mobileFailed,
      pruned: deadTokens.length,
      webSkipped,
    })
  } catch (error) {
    return errorResponse(error.message || 'Internal error', 500)
  }
})
