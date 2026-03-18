-- Migration 00012: Two-way sync support
-- Add write-back tracking, push notification fields, outlook provider, conflict log

-- Add write-back tracking to events
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS google_event_id text;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS synced_calendar_id uuid REFERENCES public.synced_calendars(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_events_google_event_id ON public.events(google_event_id);

-- Add write-back + push notification fields to synced_calendars
ALTER TABLE public.synced_calendars ADD COLUMN IF NOT EXISTS write_back_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.synced_calendars ADD COLUMN IF NOT EXISTS push_channel_id text;
ALTER TABLE public.synced_calendars ADD COLUMN IF NOT EXISTS push_resource_id text;
ALTER TABLE public.synced_calendars ADD COLUMN IF NOT EXISTS push_channel_expiry timestamptz;

-- Expand provider CHECK to include outlook
ALTER TABLE public.synced_calendars DROP CONSTRAINT IF EXISTS synced_calendars_provider_check;
ALTER TABLE public.synced_calendars ADD CONSTRAINT synced_calendars_provider_check CHECK (provider IN ('google', 'ics', 'outlook'));

-- Conflict log
CREATE TABLE public.sync_conflict_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid REFERENCES public.events(id) ON DELETE CASCADE,
  synced_calendar_id uuid REFERENCES public.synced_calendars(id) ON DELETE CASCADE,
  local_data jsonb,
  remote_data jsonb,
  winner text NOT NULL CHECK (winner IN ('local', 'remote')),
  resolved_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sync_conflict_log ENABLE ROW LEVEL SECURITY;
