import { refreshAccessToken } from '@/lib/google-calendar'
import type { SyncedCalendar, Event } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'

interface GoogleEventBody {
  summary: string
  description?: string | null
  location?: string | null
  start: { dateTime?: string; date?: string }
  end: { dateTime?: string; date?: string }
  recurrence?: string[]
}

/**
 * Build a Google Calendar event body from a local event.
 */
function buildGoogleEventBody(event: Event): GoogleEventBody {
  const body: GoogleEventBody = {
    summary: event.title,
    description: event.description,
    location: event.location,
    start: event.all_day
      ? { date: event.start_time.slice(0, 10) }
      : { dateTime: event.start_time },
    end: event.all_day
      ? { date: (event.end_time ?? event.start_time).slice(0, 10) }
      : { dateTime: event.end_time ?? event.start_time },
  }

  if (event.recurrence_rule) {
    body.recurrence = [event.recurrence_rule]
  }

  return body
}

/**
 * Get a fresh access token for a synced calendar.
 */
async function getAccessToken(
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<string> {
  const { data: tokenRow } = await admin
    .from('synced_calendar_tokens')
    .select('oauth_refresh_token')
    .eq('synced_calendar_id', syncedCalendar.id)
    .single()

  if (!tokenRow?.oauth_refresh_token) {
    throw new Error(
      `No refresh token for synced calendar ${syncedCalendar.id}`
    )
  }

  const { accessToken, encryptedAccessToken, newEncryptedRefreshToken } =
    await refreshAccessToken(tokenRow.oauth_refresh_token)

  // Persist refreshed tokens
  const tokenUpdate: Record<string, string> = {
    oauth_token: encryptedAccessToken,
    updated_at: new Date().toISOString(),
  }
  if (newEncryptedRefreshToken) {
    tokenUpdate.oauth_refresh_token = newEncryptedRefreshToken
  }
  await admin
    .from('synced_calendar_tokens')
    .update(tokenUpdate)
    .eq('synced_calendar_id', syncedCalendar.id)

  return accessToken
}

/**
 * Handle standard error codes from Google Calendar API.
 * Returns true if the error was handled (caller should stop), false to re-throw.
 */
async function handleGoogleError(
  res: Response,
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient,
  eventId?: string
): Promise<void> {
  if (res.status === 401) {
    // Token invalid / revoked — mark calendar for re-auth
    await admin
      .from('synced_calendars')
      .update({ is_active: false })
      .eq('id', syncedCalendar.id)
    console.error(
      `Google Calendar 401 for calendar ${syncedCalendar.id} — marked inactive (needs_reauth)`
    )
    return
  }

  if (res.status === 404 && eventId) {
    // Event deleted externally — clear the link
    await admin
      .from('events')
      .update({ google_event_id: null })
      .eq('google_event_id', eventId)
    console.error(
      `Google Calendar 404 for event ${eventId} — cleared google_event_id`
    )
    return
  }

  const errBody = await res.text()
  throw new Error(`Google Calendar API error ${res.status}: ${errBody}`)
}

/**
 * Push a newly created local event to Google Calendar.
 * Stores the returned Google event ID on the local events row.
 */
export async function pushEventToGoogle(
  event: Event,
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<void> {
  const accessToken = await getAccessToken(syncedCalendar, admin)
  const calendarId = syncedCalendar.external_id || 'primary'
  const body = buildGoogleEventBody(event)

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  )

  if (!res.ok) {
    await handleGoogleError(res, syncedCalendar, admin)
    return
  }

  const data = await res.json()

  // Store the Google event ID on the local event
  await admin
    .from('events')
    .update({
      google_event_id: data.id as string,
      synced_calendar_id: syncedCalendar.id,
    })
    .eq('id', event.id)
}

/**
 * Update an existing Google Calendar event to match local changes.
 */
export async function updateEventOnGoogle(
  event: Event,
  googleEventId: string,
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<void> {
  const accessToken = await getAccessToken(syncedCalendar, admin)
  const calendarId = syncedCalendar.external_id || 'primary'
  const body = buildGoogleEventBody(event)

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(googleEventId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  )

  if (!res.ok) {
    await handleGoogleError(res, syncedCalendar, admin, googleEventId)
    return
  }
}

/**
 * Delete an event from Google Calendar.
 */
export async function deleteEventOnGoogle(
  googleEventId: string,
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<void> {
  const accessToken = await getAccessToken(syncedCalendar, admin)
  const calendarId = syncedCalendar.external_id || 'primary'

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(googleEventId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  )

  // 410 Gone is also fine for delete — event already removed
  if (res.status === 410 || res.status === 204 || res.ok) {
    return
  }

  await handleGoogleError(res, syncedCalendar, admin, googleEventId)
}
