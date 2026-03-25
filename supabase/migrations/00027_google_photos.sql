-- Add google_photos columns to existing google_drive_connections table
-- Reuse the same table since it's the same Google account
ALTER TABLE google_drive_connections
  ADD COLUMN IF NOT EXISTS photos_oauth_token text,
  ADD COLUMN IF NOT EXISTS photos_oauth_refresh_token text,
  ADD COLUMN IF NOT EXISTS photos_connected boolean DEFAULT false;
