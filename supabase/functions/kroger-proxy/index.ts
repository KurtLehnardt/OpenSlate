import { verifyAuth } from '../_shared/auth.ts'
import { checkRateLimit } from '../_shared/rate-limit.ts'
import { corsHeaders, jsonResponse, errorResponse } from '../_shared/cors.ts'

async function getKrogerAccessToken(supabase: any, householdId: string): Promise<string> {
  // Get stored connection
  const { data: connection } = await supabase
    .from('walmart_connections')
    .select('*')
    .eq('household_id', householdId)
    .eq('service_type', 'kroger')
    .eq('is_active', true)
    .single()

  if (!connection) {
    throw new Error('No Kroger connection found')
  }

  // Try refresh if token might be expired
  const clientId = Deno.env.get('KROGER_CLIENT_ID')!
  const clientSecret = Deno.env.get('KROGER_CLIENT_SECRET')!
  const credentials = btoa(`${clientId}:${clientSecret}`)

  const refreshResponse = await fetch('https://api.kroger.com/v1/connect/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Authorization': `Basic ${credentials}`,
    },
    body: `grant_type=refresh_token&refresh_token=${connection.oauth_refresh_token}`,
  })

  if (refreshResponse.ok) {
    const tokens = await refreshResponse.json()
    // Update stored tokens
    await supabase
      .from('walmart_connections')
      .update({
        oauth_token: tokens.access_token,
        oauth_refresh_token: tokens.refresh_token || connection.oauth_refresh_token,
      })
      .eq('id', connection.id)

    return tokens.access_token
  }

  return connection.oauth_token
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { householdId, supabase } = await verifyAuth(req)

    const url = new URL(req.url)
    const action = url.searchParams.get('action') // 'search' or 'cart'

    if (action === 'search') {
      const { allowed } = checkRateLimit(`kroger-search:${householdId}`, 100, 24 * 60 * 60 * 1000)
      if (!allowed) {
        return errorResponse('Rate limit exceeded: 100 searches per day', 429)
      }

      const query = url.searchParams.get('q')
      if (!query) {
        return errorResponse('q parameter required')
      }

      const token = await getKrogerAccessToken(supabase, householdId)
      const searchUrl = `https://api.kroger.com/v1/products?filter.term=${encodeURIComponent(query)}&filter.limit=10`
      const response = await fetch(searchUrl, {
        headers: { 'Authorization': `Bearer ${token}` },
      })

      const data = await response.json()
      return jsonResponse(data)
    }

    if (action === 'cart') {
      const body = await req.json()
      const { items } = body // Array of { upc, quantity }

      const token = await getKrogerAccessToken(supabase, householdId)
      const response = await fetch('https://api.kroger.com/v1/cart/add', {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ items }),
      })

      if (!response.ok) {
        const error = await response.text()
        return errorResponse(`Kroger API error: ${error}`, response.status)
      }

      return jsonResponse({ success: true })
    }

    return errorResponse('action parameter required (search or cart)')
  } catch (error) {
    if (error.message === 'Missing Authorization header' || error.message === 'Invalid token') {
      return errorResponse(error.message, 401)
    }
    return errorResponse(error.message || 'Internal error', 500)
  }
})
