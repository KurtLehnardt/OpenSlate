-- Support soft delete for account deletion (required by App Store and Play Store)
-- Members are soft-deleted by setting deleted_at timestamp
-- Hard deletion after 30-day grace period (handled by cron)

ALTER TABLE members ADD COLUMN deleted_at timestamptz;

-- Partial index for efficient queries excluding deleted members
CREATE INDEX idx_members_deleted_at ON members(deleted_at)
  WHERE deleted_at IS NOT NULL;

-- Update RLS policies to exclude soft-deleted members
-- The get_user_household_ids() function already filters by user_id
-- We need to ensure soft-deleted members can't access data

CREATE OR REPLACE FUNCTION get_user_household_ids()
RETURNS setof uuid
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT household_id FROM public.members
  WHERE user_id = auth.uid()
  AND deleted_at IS NULL
$$;
