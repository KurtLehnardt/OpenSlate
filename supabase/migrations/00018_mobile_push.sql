-- Extend push_subscriptions for mobile platforms (iOS/Android)
-- Existing web subscriptions use endpoint/p256dh/auth fields
-- Mobile subscriptions use expo_push_token instead

ALTER TABLE push_subscriptions
  ADD COLUMN platform text DEFAULT 'web'
  CHECK (platform IN ('web', 'ios', 'android'));

ALTER TABLE push_subscriptions
  ADD COLUMN expo_push_token text;

ALTER TABLE push_subscriptions
  ADD COLUMN device_id text;

-- Make endpoint nullable (mobile subscriptions don't have web-push endpoints)
-- The existing UNIQUE constraint on endpoint allows multiple NULLs in PostgreSQL
ALTER TABLE push_subscriptions
  ALTER COLUMN endpoint DROP NOT NULL;

-- Backfill: all existing rows are web platform
UPDATE push_subscriptions SET platform = 'web' WHERE platform IS NULL;

-- Index for querying by platform
CREATE INDEX idx_push_subscriptions_platform ON push_subscriptions(platform);

-- Index for mobile tokens
CREATE INDEX idx_push_subscriptions_expo_token ON push_subscriptions(expo_push_token)
  WHERE expo_push_token IS NOT NULL;
