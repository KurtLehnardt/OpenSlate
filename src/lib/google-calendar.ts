import { randomUUID } from 'crypto'
import { encrypt, decrypt } from '@/lib/crypto'
import { updateEventOnGoogle } from '@/lib/google-calendar-write'
import type { SyncedCalendar, Event } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'

interface GoogleTokenRefreshResponse {
  access_token: string
  expires_in: number
  token_type: string
  scope: string
  refresh_token?: string
}

interface GoogleEventDateTime {
  dateTime?: string
  date?: string
  timeZone?: string
}

interface GoogleEvent {
  id: string
  summary?: string
  description?: string
  location?: string
  start: GoogleEventDateTime
  end: GoogleEventDateTime
  recurrence?: string[]
  colorId?: string
  status?: string
  updated?: string
}

interface GoogleEventsListResponse {
  items: GoogleEvent[]
  nextPageToken?: string
}

/**
 * Refresh a Google OAuth2 access token using an encrypted refresh token.
 * Returns the new encrypted access token and optionally a new encrypted refresh token
 * if Google rotated it.
 */
export async function refreshAccessToken(
  encryptedRefreshToken: string
): Promise<{ accessToken: string; encryptedAccessToken: string; newEncryptedRefreshToken?: string }> {
  const refreshToken = decrypt(encryptedRefreshToken)

  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET

  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth credentials not configured')
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })

  if (!res.ok) {
    const errBody = await res.text()
    throw new Error(`Failed to refresh access token: ${errBody}`)
  }

  const data: GoogleTokenRefreshResponse = await res.json()

  const result: {
    accessToken: string
    encryptedAccessToken: string
    newEncryptedRefreshToken?: string
  } = {
    accessToken: data.access_token,
    encryptedAccessToken: encrypt(data.access_token),
  }

  // Google may rotate refresh tokens
  if (data.refresh_token) {
    result.newEncryptedRefreshToken = encrypt(data.refresh_token)
  }

  return result
}

/**
 * Fetch events from Google Calendar API with pagination.
 */
export async function fetchGoogleEvents(
  accessToken: string,
  calendarId: string,
  timeMin: string,
  timeMax: string
): Promise<GoogleEvent[]> {
  const allEvents: GoogleEvent[] = []
  let pageToken: string | undefined

  do {
    const params = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
    })

    if (pageToken) {
      params.set('pageToken', pageToken)
    }

    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    )

    if (!res.ok) {
      const errBody = await res.text()
      throw new Error(
        `Failed to fetch events for calendar ${calendarId}: ${errBody}`
      )
    }

    const data: GoogleEventsListResponse = await res.json()
    const events = (data.items || []).filter(
      (e) => e.status !== 'cancelled'
    )
    allEvents.push(...events)
    pageToken = data.nextPageToken
  } while (pageToken)

  return allEvents
}

/**
 * Orchestrate a full sync for a single synced calendar:
 * 1. Read tokens from synced_calendar_tokens
 * 2. Refresh the access token
 * 3. Fetch events for the next 90 days
 * 4. Upsert events into synced_events
 * 5. Update last_synced_at
 */
export async function syncGoogleCalendar(
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<void> {
  // 1. Read tokens from synced_calendar_tokens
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
    await refreshAccessToken(tokenRow.oauth_refresh_token)

  // Update stored tokens in synced_calendar_tokens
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

  // 2. Fetch events for next 90 days
  const now = new Date()
  const ninetyDaysFromNow = new Date(
    now.getTime() + 90 * 24 * 60 * 60 * 1000
  )

  const calendarId = syncedCalendar.external_id || 'primary'
  const events = await fetchGoogleEvents(
    accessToken,
    calendarId,
    now.toISOString(),
    ninetyDaysFromNow.toISOString()
  )

  // 3. Upsert events into synced_events
  if (events.length > 0) {
    const rows = events.map((event) => {
      const startDateTime = event.start.dateTime || event.start.date || ''
      const endDateTime = event.end.dateTime || event.end.date || ''
      const allDay = !event.start.dateTime

      return {
        synced_calendar_id: syncedCalendar.id,
        external_event_id: event.id,
        household_id: syncedCalendar.household_id,
        title: event.summary || '(No title)',
        description: event.description || null,
        location: event.location || null,
        start_time: startDateTime,
        end_time: endDateTime,
        all_day: allDay,
        recurrence_rule: event.recurrence?.[0] || null,
        provider_color: event.colorId || null,
        raw_data: event as unknown as Record<string, unknown>,
        last_updated: new Date().toISOString(),
      }
    })

    // Batch upsert (Supabase handles arrays)
    const { error } = await admin
      .from('synced_events')
      .upsert(rows, {
        onConflict: 'synced_calendar_id,external_event_id',
      })

    if (error) {
      console.error(
        `Failed to upsert events for calendar ${syncedCalendar.id}:`,
        error
      )
      throw error
    }
  }

  // 3b. Two-way conflict resolution for events linked via google_event_id
  if (events.length > 0) {
    const googleEventIds = events.map((e) => e.id)

    // Find local events that are two-way linked to any of the fetched Google events
    const { data: linkedEvents } = await admin
      .from('events')
      .select('*')
      .in('google_event_id', googleEventIds)
      .eq('household_id', syncedCalendar.household_id)

    if (linkedEvents && linkedEvents.length > 0) {
      const googleEventMap = new Map(events.map((e) => [e.id, e]))

      for (const localEvent of linkedEvents as Event[]) {
        const googleEvent = googleEventMap.get(localEvent.google_event_id!)
        if (!googleEvent || !googleEvent.updated) continue

        const googleUpdated = new Date(googleEvent.updated).getTime()
        const localUpdated = new Date(localEvent.updated_at).getTime()

        const localData = {
          title: localEvent.title,
          description: localEvent.description,
          location: localEvent.location,
          start_time: localEvent.start_time,
          end_time: localEvent.end_time,
          all_day: localEvent.all_day,
        }

        const remoteData = {
          title: googleEvent.summary || '(No title)',
          description: googleEvent.description || null,
          location: googleEvent.location || null,
          start_time: googleEvent.start.dateTime || googleEvent.start.date || '',
          end_time: googleEvent.end.dateTime || googleEvent.end.date || '',
          all_day: !googleEvent.start.dateTime,
        }

        if (googleUpdated > localUpdated) {
          // Remote wins — update local event
          await admin
            .from('events')
            .update({
              title: remoteData.title,
              description: remoteData.description,
              location: remoteData.location,
              start_time: remoteData.start_time,
              end_time: remoteData.end_time,
              all_day: remoteData.all_day,
              recurrence_rule: googleEvent.recurrence?.[0] || null,
            })
            .eq('id', localEvent.id)

          await admin.from('sync_conflict_log').insert({
            event_id: localEvent.id,
            synced_calendar_id: syncedCalendar.id,
            local_data: localData as unknown as Record<string, unknown>,
            remote_data: remoteData as unknown as Record<string, unknown>,
            winner: 'remote',
          })
        } else if (localUpdated > googleUpdated) {
          // Local wins — push local version to Google
          try {
            await updateEventOnGoogle(
              localEvent,
              localEvent.google_event_id!,
              syncedCalendar,
              admin
            )
          } catch (err) {
            console.error(
              `Failed to push local event ${localEvent.id} to Google:`,
              err
            )
          }

          await admin.from('sync_conflict_log').insert({
            event_id: localEvent.id,
            synced_calendar_id: syncedCalendar.id,
            local_data: localData as unknown as Record<string, unknown>,
            remote_data: remoteData as unknown as Record<string, unknown>,
            winner: 'local',
          })
        }
        // If timestamps are equal, no conflict — skip
      }
    }
  }

  // 4. Delete stale synced events no longer present in Google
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
          `Failed to delete stale events for calendar ${syncedCalendar.id}:`,
          deleteError
        )
      }
    }
  } else {
    // No events fetched — remove all synced events for this calendar
    const { error: deleteAllError } = await admin
      .from('synced_events')
      .delete()
      .eq('synced_calendar_id', syncedCalendar.id)

    if (deleteAllError) {
      console.error(
        `Failed to delete all events for calendar ${syncedCalendar.id}:`,
        deleteAllError
      )
    }
  }

  // 5. Update last_synced_at
  await admin
    .from('synced_calendars')
    .update({ last_synced_at: new Date().toISOString() })
    .eq('id', syncedCalendar.id)
}

// ---------------------------------------------------------------------------
// Push-notification (webhook) channel management
// ---------------------------------------------------------------------------

interface WatchResponse {
  kind: string
  id: string
  resourceId: string
  resourceUri: string
  expiration: string
}

/**
 * Register a push channel for a Google Calendar so that Google sends change
 * notifications to our webhook endpoint.
 */
export async function registerPushChannel(
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<void> {
  // 1. Get a fresh access token
  const { data: tokenRow } = await admin
    .from('synced_calendar_tokens')
    .select('oauth_refresh_token')
    .eq('synced_calendar_id', syncedCalendar.id)
    .single()

  if (!tokenRow?.oauth_refresh_token) {
    throw new Error(`No refresh token for synced calendar ${syncedCalendar.id}`)
  }

  const { accessToken } = await refreshAccessToken(tokenRow.oauth_refresh_token)

  const appUrl = process.env.NEXT_PUBLIC_APP_URL
  if (!appUrl) {
    throw new Error('NEXT_PUBLIC_APP_URL is not configured')
  }

  const calendarId = syncedCalendar.external_id || 'primary'
  const channelId = randomUUID()
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000
  const expiration = Date.now() + sevenDaysMs

  // 2. POST to Google watch endpoint
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/watch`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: channelId,
        type: 'web_hook',
        address: `${appUrl}/api/calendar-sync/google/webhook`,
        expiration,
      }),
    }
  )

  if (!res.ok) {
    const errBody = await res.text()
    throw new Error(`Failed to register push channel for calendar ${syncedCalendar.id}: ${errBody}`)
  }

  const data: WatchResponse = await res.json()

  // 3. Persist channel details on synced_calendars
  await admin
    .from('synced_calendars')
    .update({
      push_channel_id: data.id,
      push_resource_id: data.resourceId,
      push_channel_expiry: new Date(Number(data.expiration)).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', syncedCalendar.id)
}

/**
 * Stop (unsubscribe) an existing push channel.
 */
export async function stopPushChannel(
  channelId: string,
  resourceId: string,
  accessToken: string
): Promise<void> {
  const res = await fetch(
    'https://www.googleapis.com/calendar/v3/channels/stop',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: channelId, resourceId }),
    }
  )

  // 404 means channel already expired / gone — treat as success
  if (!res.ok && res.status !== 404) {
    const errBody = await res.text()
    throw new Error(`Failed to stop push channel ${channelId}: ${errBody}`)
  }
}

/**
 * Renew a push channel: stop the old one and register a new one.
 */
export async function renewPushChannel(
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient
): Promise<void> {
  // Stop the old channel if we have the ids
  if (syncedCalendar.push_channel_id && syncedCalendar.push_resource_id) {
    const { data: tokenRow } = await admin
      .from('synced_calendar_tokens')
      .select('oauth_refresh_token')
      .eq('synced_calendar_id', syncedCalendar.id)
      .single()

    if (tokenRow?.oauth_refresh_token) {
      const { accessToken } = await refreshAccessToken(tokenRow.oauth_refresh_token)
      try {
        await stopPushChannel(
          syncedCalendar.push_channel_id,
          syncedCalendar.push_resource_id,
          accessToken
        )
      } catch (err) {
        console.warn(`Failed to stop old push channel for calendar ${syncedCalendar.id}:`, err)
      }
    }
  }

  // Register a new channel
  await registerPushChannel(syncedCalendar, admin)
}
