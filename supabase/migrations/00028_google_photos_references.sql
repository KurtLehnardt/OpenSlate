-- Store Google Photos references instead of copying files to Supabase Storage.
-- This saves storage costs and bandwidth.
-- baseUrls expire after ~1 hour, so they must be refreshed on demand.

ALTER TABLE media ADD COLUMN IF NOT EXISTS google_photos_id text;
ALTER TABLE media ADD COLUMN IF NOT EXISTS google_photos_base_url text;
ALTER TABLE media ADD COLUMN IF NOT EXISTS google_photos_url_expires_at timestamptz;
ALTER TABLE media ADD COLUMN IF NOT EXISTS external_url text; -- for any external reference (Drive, etc.)

CREATE INDEX IF NOT EXISTS idx_media_google_photos_id ON media(google_photos_id) WHERE google_photos_id IS NOT NULL;
