import { verifyAuth } from '../_shared/auth.ts'
import { checkRateLimit } from '../_shared/rate-limit.ts'
import { corsHeaders, jsonResponse, errorResponse } from '../_shared/cors.ts'

// 15-minute in-memory cache
const cache = new Map<string, { data: unknown; expiresAt: number }>()

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { householdId } = await verifyAuth(req)

    const { allowed } = checkRateLimit(`weather:${householdId}`, 60, 60 * 60 * 1000)
    if (!allowed) {
      return errorResponse('Rate limit exceeded', 429)
    }

    const url = new URL(req.url)
    const location = url.searchParams.get('location')
    if (!location) {
      return errorResponse('location parameter required')
    }

    // Check cache
    const cacheKey = location.toLowerCase()
    const cached = cache.get(cacheKey)
    if (cached && Date.now() < cached.expiresAt) {
      return jsonResponse(cached.data)
    }

    const apiKey = Deno.env.get('OPENWEATHERMAP_API_KEY')
    if (!apiKey) {
      return errorResponse('Weather service not configured', 503)
    }

    const weatherUrl = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(location)}&appid=${apiKey}&units=imperial`
    const response = await fetch(weatherUrl)
    const data = await response.json()

    if (!response.ok) {
      return errorResponse(data.message || 'Weather API error', response.status)
    }

    // Cache for 15 minutes
    cache.set(cacheKey, { data, expiresAt: Date.now() + 15 * 60 * 1000 })

    return jsonResponse(data)
  } catch (error) {
    if (error.message === 'Missing Authorization header' || error.message === 'Invalid token') {
      return errorResponse(error.message, 401)
    }
    return errorResponse(error.message || 'Internal error', 500)
  }
})
