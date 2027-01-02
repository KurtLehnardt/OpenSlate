import type { VEvent, ParameterValue } from 'node-ical'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, SyncedCalendar } from '@/types/database'
import { fetchLinkedFile, type LinkFetchOptions, type LinkedFileKind } from '@/lib/recipe-link-fetch'

export interface ParsedICSEvent {
  uid: string
  title: string
  description?: string
  location?: string
  start: Date
  end: Date
  allDay: boolean
  recurrence?: string
}

function extractParameterValue(value: ParameterValue | undefined): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return value
  if (typeof value === 'object' && 'val' in value) return value.val
  return String(value)
}

/** A busy shared calendar with years of events is a few MB. */
export const MAX_FEED_BYTES = 10 * 1024 * 1024

const CALENDAR_FEED: LinkedFileKind = {
  accept: 'text/calendar, */*;q=0.5',
  userAgent: 'OpenSlate/1.0 (calendar feed; +https://github.com/KurtLehnardt/OpenSlate)',
}

/**
 * Fetch an ICS URL and parse all VEVENT items into a flat array. Throws when
 * the answer is not a calendar, so a sync never mistakes an error page for a
 * calendar without events.
 */
export async function fetchAndParseICS(url: string, options: LinkFetchOptions = {}): Promise<ParsedICSEvent[]> {
  const feed = await fetchLinkedFile(url, CALENDAR_FEED, { maxBytes: MAX_FEED_BYTES, ...options })
  if (!feed.ok) {
    throw new Error(`Calendar feed not read: ${feed.error}`)
  }
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(feed.html)) {
    throw new Error('Calendar feed not read: not a calendar')
  }

  const ical = await import('node-ical')
  const data = await ical.async.parseICS(feed.html)
  const events: ParsedICSEvent[] = []

  for (const key of Object.keys(data)) {
    const component = data[key]
    if (!component || component.type !== 'VEVENT') continue
    const vevent = component as VEvent

    const title = extractParameterValue(vevent.summary)
    if (!title) continue

    const start = vevent.start
    const end = vevent.end ?? vevent.start
    const allDay = vevent.datetype === 'date'

    events.push({
      uid: vevent.uid,
      title,
      description: extractParameterValue(vevent.description) || undefined,
      location: extractParameterValue(vevent.location) || undefined,
      start: new Date(start),
      end: new Date(end),
      allDay,
      recurrence: vevent.rrule ? vevent.rrule.toString() : undefined,
    })
  }

  return events
}

/**
 * Sync an ICS calendar: fetch + parse events, upsert into synced_events,
 * and update last_synced_at on the synced_calendars row.
 */
export async function syncICSCalendar(
  syncedCalendar: SyncedCalendar,
  admin: SupabaseClient<Database>
): Promise<void> {
  const url = syncedCalendar.external_id
  if (!url) {
    throw new Error('Synced calendar has no external_id (ICS URL)')
  }

  const parsed = await fetchAndParseICS(url)

  if (parsed.length > 0) {
    // Upsert events — on conflict (synced_calendar_id, external_event_id)
    const rows = parsed.map((e) => ({
      synced_calendar_id: syncedCalendar.id,
      external_event_id: e.uid,
      household_id: syncedCalendar.household_id,
      title: e.title,
      description: e.description ?? null,
      location: e.location ?? null,
      start_time: e.start.toISOString(),
      end_time: e.end.toISOString(),
      all_day: e.allDay,
      recurrence_rule: e.recurrence ?? null,
      last_updated: new Date().toISOString(),
    }))

    const { error: upsertError } = await admin
      .from('synced_events')
      .upsert(rows, {
        onConflict: 'synced_calendar_id,external_event_id',
      })

    if (upsertError) {
      throw new Error(`Failed to upsert synced events: ${upsertError.message}`)
    }
  }

  // Delete stale synced events no longer in the ICS feed
  const parsedUids = parsed.map((e) => e.uid)
  if (parsedUids.length > 0) {
    // Fetch all synced event IDs for this calendar and compute stale set in JS
    const { data: existingSyncedEvents } = await admin
      .from('synced_events')
      .select('id, external_event_id')
      .eq('synced_calendar_id', syncedCalendar.id)

    const parsedUidSet = new Set(parsedUids)
    const staleIds = (existingSyncedEvents ?? [])
      .filter((e) => !parsedUidSet.has(e.external_event_id))
      .map((e) => e.id)

    if (staleIds.length > 0) {
      const { error: deleteError } = await admin
        .from('synced_events')
        .delete()
        .in('id', staleIds)

      if (deleteError) {
        console.error(
          `Failed to delete stale ICS events for calendar ${syncedCalendar.id}:`,
          deleteError
        )
      }
    }
  } else {
    // No events parsed — remove all synced events for this calendar
    const { error: deleteAllError } = await admin
      .from('synced_events')
      .delete()
      .eq('synced_calendar_id', syncedCalendar.id)

    if (deleteAllError) {
      console.error(
        `Failed to delete all ICS events for calendar ${syncedCalendar.id}:`,
        deleteAllError
      )
    }
  }

  // Update last_synced_at
  const { error: updateError } = await admin
    .from('synced_calendars')
    .update({ last_synced_at: new Date().toISOString() })
    .eq('id', syncedCalendar.id)

  if (updateError) {
    throw new Error(`Failed to update last_synced_at: ${updateError.message}`)
  }
}
