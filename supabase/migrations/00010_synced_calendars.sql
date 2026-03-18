-- Migration: 00010_synced_calendars
-- Synced external calendars (Google, ICS) and their events

-- synced_calendars table
CREATE TABLE synced_calendars (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households ON DELETE CASCADE,
  member_id uuid REFERENCES members ON DELETE SET NULL,
  provider text NOT NULL CHECK (provider IN ('google', 'ics')),
  external_id text,
  display_name text NOT NULL,
  color text,
  oauth_token text,
  oauth_refresh_token text,
  last_synced_at timestamptz,
  sync_interval_minutes integer NOT NULL DEFAULT 15,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- synced_events table
CREATE TABLE synced_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  synced_calendar_id uuid NOT NULL REFERENCES synced_calendars ON DELETE CASCADE,
  external_event_id text NOT NULL,
  household_id uuid NOT NULL REFERENCES households ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  location text,
  start_time timestamptz NOT NULL,
  end_time timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  recurrence_rule text,
  provider_color text,
  raw_data jsonb,
  last_updated timestamptz NOT NULL DEFAULT now(),
  UNIQUE(synced_calendar_id, external_event_id)
);

-- Indexes
CREATE INDEX idx_synced_calendars_household_id ON synced_calendars(household_id);
CREATE INDEX idx_synced_events_synced_calendar_id ON synced_events(synced_calendar_id);
CREATE INDEX idx_synced_events_household_start ON synced_events(household_id, start_time);

-- updated_at trigger for synced_calendars
CREATE TRIGGER set_synced_calendars_updated_at
  BEFORE UPDATE ON synced_calendars
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- RLS
ALTER TABLE synced_calendars ENABLE ROW LEVEL SECURITY;
ALTER TABLE synced_events ENABLE ROW LEVEL SECURITY;

-- synced_calendars policies
CREATE POLICY "Users can view synced calendars in their household"
  ON synced_calendars FOR SELECT
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert synced calendars in their household"
  ON synced_calendars FOR INSERT
  WITH CHECK (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update synced calendars in their household"
  ON synced_calendars FOR UPDATE
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete synced calendars in their household"
  ON synced_calendars FOR DELETE
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

-- synced_events policies
CREATE POLICY "Users can view synced events in their household"
  ON synced_events FOR SELECT
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert synced events in their household"
  ON synced_events FOR INSERT
  WITH CHECK (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update synced events in their household"
  ON synced_events FOR UPDATE
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete synced events in their household"
  ON synced_events FOR DELETE
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

-- Service role bypass for server-side sync operations
CREATE POLICY "Service role full access to synced_calendars"
  ON synced_calendars FOR ALL
  USING (auth.role() = 'service_role');

CREATE POLICY "Service role full access to synced_events"
  ON synced_events FOR ALL
  USING (auth.role() = 'service_role');
