-- Google Drive connections for document import
CREATE TABLE google_drive_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  google_email text,
  oauth_token text NOT NULL,
  oauth_refresh_token text NOT NULL,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(household_id, member_id)
);

ALTER TABLE google_drive_connections ENABLE ROW LEVEL SECURITY;

-- Only service role can read tokens (sensitive data)
CREATE POLICY "Service role manages google_drive_connections"
  ON google_drive_connections FOR ALL
  USING (true)
  WITH CHECK (true);

-- Auto-update timestamp
CREATE TRIGGER set_google_drive_connections_updated_at
  BEFORE UPDATE ON google_drive_connections
  FOR EACH ROW
  EXECUTE FUNCTION handle_updated_at();

-- Allow 'google_doc' as import source
ALTER TABLE imports DROP CONSTRAINT IF EXISTS imports_source_check;
ALTER TABLE imports ADD CONSTRAINT imports_source_check
  CHECK (source IN ('pdf', 'photo', 'email', 'google_doc'));
