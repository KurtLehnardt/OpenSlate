-- Add UNIQUE constraint required by the upsert in Google callback
ALTER TABLE public.synced_calendars
  ADD CONSTRAINT synced_calendars_household_provider_external
  UNIQUE (household_id, provider, external_id);
