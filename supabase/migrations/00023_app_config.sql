-- Server-managed app configuration
-- Used for: minimum app version enforcement, feature flags
-- Readable by all authenticated users, writable only by service role

CREATE TABLE app_config (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz DEFAULT now()
);

-- Seed initial config
INSERT INTO app_config (key, value) VALUES
  ('min_app_version', '{"ios": "1.0.0", "android": "1.0.0"}'::jsonb),
  ('feature_flags', '{}'::jsonb);

-- Enable RLS
ALTER TABLE app_config ENABLE ROW LEVEL SECURITY;

-- Anyone (even unauthenticated for version check) can read
CREATE POLICY "Anyone can read app_config"
  ON app_config FOR SELECT
  USING (true);

-- Only service role can write (no user-facing write policy)
-- This is enforced by not creating INSERT/UPDATE/DELETE policies
-- Service role bypasses RLS

-- Auto-update timestamp
CREATE TRIGGER set_app_config_updated_at
  BEFORE UPDATE ON app_config
  FOR EACH ROW
  EXECUTE FUNCTION handle_updated_at();
