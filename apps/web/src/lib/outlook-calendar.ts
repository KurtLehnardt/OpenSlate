import { encrypt, decrypt } from '@/lib/crypto'
import type { SyncedCalendar } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'

interface MicrosoftTokenRefreshResponse {
  access_token: string
  expires_in: number
  token_type: string
  scope: string
  refresh_token?: string
}

interface OutlookEventDateTime {
  dateTime: string
  timeZone: string
}

interface OutlookEvent {
  id: string
  subject?: string
  body?: { contentType: string; content: string }
  location?: { displayName?: string }
  start: OutlookEventDateTime
  end: OutlookEventDateTime
  isAllDay?: boolean
  recurrence?: unknown
  isCancelled?: boolean
}

interface OutlookEventsListResponse {
  value: OutlookEvent[]
  '@odata.nextLink'?: string
}

/**
 * Refresh a Microsoft OAuth2 access token using an encrypted refresh token.
 */
export async function refreshOutlookToken(
  encryptedRefreshToken: string
): Promise<{ accessToken: string; encryptedAccessToken: string; newEncryptedRefreshToken?: string }> {
  const refreshToken = decrypt(encryptedRefreshToken)

  const clientId = process.env.MICROSOFT_CLIENT_ID
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET

  if (!clientId || !clientSecret) {
    throw new Error('Microsoft OAuth credentials not configured')
  }

  const res = await fetch(
    'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
        scope: 'Calendars.ReadWrite offline_access',
      }),
    }
  )

  if (!res.ok) {
    const errBody = await res.text()
    throw new Error(`Failed to refresh Outlook access token: ${errBody}`)
  }

  const data: MicrosoftTokenRefreshResponse = await res.json()

  const result: {
    accessToken: string
    encryptedAccessToken: string
    newEncryptedRefreshToken?: string
  } = {
    accessToken: data.access_token,
    encryptedAccessToken: encrypt(data.access_token),
  }

  // Microsoft may rotate refresh tokens
  if (data.refresh_token) {
    result.newEncryptedRefreshToken = encrypt(data.refresh_token)
  }

  return result
}

/**
 * Fetch events from Outlook Calendar via Microsoft Graph API.
 */
export async function fetchOutlookEvents(
  accessToken: string,
  calendarId: string,
  startDate: string,
  endDate: string
): Promise<OutlookEvent[]> {
  const allEvents: OutlookEvent[] = []
  let nextLink: string | undefined

  // Build initial URL with $filter
  const filter = `start/dateTime ge ${startDate} and start/dateTime le ${endDate}`
  const params = new URLSearchParams({
    $filter: filter,
    $top: '250',
    $orderby: 'start/dateTime',
  })

  let url = `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`

  do {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    if (!res.ok) {
      const errBody = await res.text()
      throw new Error(
        `Failed to fetch Outlook events for calendar ${calendarId}: ${errBody}`
      )
    }

    const data: OutlookEventsListResponse = await res.json()
    const events = (data.value || []).filter((e) => !e.isCancelled)
    allEvents.push(...events)
    nextLink = data['@odata.nextLink']
    if (nextLink) {
      url = nextLink
    }
  } while (nextLink)

  return allEvents
}

/**
 * Orchestrate a full sync for a single Outlook synced calendar:
 * 1. Read tokens from synced_calendar_tokens
 * 2. Refresh the access token
 * 3. Fetch events for the next 90 days
 * 4. Upsert events into synced_events
 * 5. Delete stale events
 * 6. Update last_synced_at
 */
export async function syncOutlookCalendar(
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<void> {
  // 1. Read tokens
  const { data: tokenRow } = await admin
    .from('synced_calendar_tokens')
    .select('oauth_token, oauth_refresh_token')
    .eq('synced_calendar_id', syncedCalendar.id)
    .single()

  if (!tokenRow?.oauth_refresh_token) {
    throw new Error(
      `No refresh token for synced calendar ${syncedCalendar.id}`
    )
  }

  // 2. Refresh token
  const { accessToken, encryptedAccessToken, newEncryptedRefreshToken } =
    await refreshOutlookToken(tokenRow.oauth_refresh_token)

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

  // 3. Fetch events for next 90 days
  const now = new Date()
  const ninetyDaysFromNow = new Date(
    now.getTime() + 90 * 24 * 60 * 60 * 1000
  )

  const calendarId = syncedCalendar.external_id || 'default'
  const events = await fetchOutlookEvents(
    accessToken,
    calendarId,
    now.toISOString(),
    ninetyDaysFromNow.toISOString()
  )

  // 4. Upsert events into synced_events
  if (events.length > 0) {
    const rows = events.map((event) => {
      const startDateTime = event.start.dateTime
      const endDateTime = event.end.dateTime
      const allDay = event.isAllDay ?? false

      return {
        synced_calendar_id: syncedCalendar.id,
        external_event_id: event.id,
        household_id: syncedCalendar.household_id,
        title: event.subject || '(No title)',
        description: event.body?.content || null,
        location: event.location?.displayName || null,
        start_time: startDateTime,
        end_time: endDateTime,
        all_day: allDay,
        recurrence_rule: null,
        provider_color: null,
        raw_data: event as unknown as Record<string, unknown>,
        last_updated: new Date().toISOString(),
      }
    })

    const { error } = await admin
      .from('synced_events')
      .upsert(rows, {
        onConflict: 'synced_calendar_id,external_event_id',
      })

    if (error) {
      console.error(
        `Failed to upsert events for Outlook calendar ${syncedCalendar.id}:`,
        error
      )
      throw error
    }
  }

  // 5. Delete stale synced events no longer present in Outlook
  const fetchedIds = events.map((e) => e.id)
  if (fetchedIds.length > 0) {
    // Fetch all synced event IDs for this calendar and compute stale set in JS
    const { data: existingSyncedEvents } = await admin
      .from('synced_events')
      .select('id, external_event_id')
      .eq('synced_calendar_id', syncedCalendar.id)

    const fetchedIdSet = new Set(fetchedIds)
    const staleIds = (existingSyncedEvents ?? [])
      .filter((e) => !fetchedIdSet.has(e.external_event_id))
      .map((e) => e.id)

    if (staleIds.length > 0) {
      const { error: deleteError } = await admin
        .from('synced_events')
        .delete()
        .in('id', staleIds)

      if (deleteError) {
        console.error(
          `Failed to delete stale events for Outlook calendar ${syncedCalendar.id}:`,
          deleteError
        )
      }
    }
  } else {
    const { error: deleteAllError } = await admin
      .from('synced_events')
      .delete()
      .eq('synced_calendar_id', syncedCalendar.id)

    if (deleteAllError) {
      console.error(
        `Failed to delete all events for Outlook calendar ${syncedCalendar.id}:`,
        deleteAllError
      )
    }
  }

  // 6. Update last_synced_at
  await admin
    .from('synced_calendars')
    .update({ last_synced_at: new Date().toISOString() })
    .eq('id', syncedCalendar.id)
}

/**
 * Push a new event to Outlook Calendar via Microsoft Graph API.
 */
export async function pushEventToOutlook(
  event: { title: string; description?: string; location?: string; startTime: string; endTime: string; allDay?: boolean },
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<string> {
  const accessToken = await getAccessToken(syncedCalendar, admin)
  const calendarId = syncedCalendar.external_id || 'default'

  const body: Record<string, unknown> = {
    subject: event.title,
    body: event.description ? { contentType: 'text', content: event.description } : undefined,
    location: event.location ? { displayName: event.location } : undefined,
    start: { dateTime: event.startTime, timeZone: 'UTC' },
    end: { dateTime: event.endTime, timeZone: 'UTC' },
    isAllDay: event.allDay ?? false,
  }

  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calendarId)}/events`,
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
    const errBody = await res.text()
    throw new Error(`Failed to create Outlook event: ${errBody}`)
  }

  const created = await res.json()
  return created.id as string
}

/**
 * Update an existing event on Outlook Calendar.
 */
export async function updateEventOnOutlook(
  event: { title?: string; description?: string; location?: string; startTime?: string; endTime?: string; allDay?: boolean },
  outlookEventId: string,
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<void> {
  const accessToken = await getAccessToken(syncedCalendar, admin)

  const body: Record<string, unknown> = {}
  if (event.title !== undefined) body.subject = event.title
  if (event.description !== undefined) body.body = { contentType: 'text', content: event.description }
  if (event.location !== undefined) body.location = { displayName: event.location }
  if (event.startTime !== undefined) body.start = { dateTime: event.startTime, timeZone: 'UTC' }
  if (event.endTime !== undefined) body.end = { dateTime: event.endTime, timeZone: 'UTC' }
  if (event.allDay !== undefined) body.isAllDay = event.allDay

  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(outlookEventId)}`,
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
    const errBody = await res.text()
    throw new Error(`Failed to update Outlook event ${outlookEventId}: ${errBody}`)
  }
}

/**
 * Delete an event from Outlook Calendar.
 */
export async function deleteEventOnOutlook(
  outlookEventId: string,
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<void> {
  const accessToken = await getAccessToken(syncedCalendar, admin)

  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(outlookEventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  )

  if (!res.ok && res.status !== 404) {
    const errBody = await res.text()
    throw new Error(`Failed to delete Outlook event ${outlookEventId}: ${errBody}`)
  }
}

/**
 * Helper: get a fresh access token for a synced calendar.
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
    throw new Error(`No refresh token for synced calendar ${syncedCalendar.id}`)
  }

  const { accessToken, encryptedAccessToken, newEncryptedRefreshToken } =
    await refreshOutlookToken(tokenRow.oauth_refresh_token)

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
