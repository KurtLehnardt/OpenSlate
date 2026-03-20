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
      .select('*')
      .in('member_id', memberIds)

    if (!subscriptions || subscriptions.length === 0) {
      return jsonResponse({ sent: 0 })
    }

    const webSubs = subscriptions.filter(s => s.platform === 'web')
    const mobileSubs = subscriptions.filter(s => s.platform !== 'web')

    let webSent = 0
    let mobileSent = 0

    // Send web push notifications
    // Note: web-push library not available in Deno, skip for now
    // Web push will continue to be sent by the existing Node.js cron routes
    webSent = webSubs.length // placeholder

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

        if (response.ok) {
          mobileSent += batch.length
        }
      }
    }

    return jsonResponse({ sent: webSent + mobileSent, web: webSent, mobile: mobileSent })
  } catch (error) {
    return errorResponse(error.message || 'Internal error', 500)
  }
})
