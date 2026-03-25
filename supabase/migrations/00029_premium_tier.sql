-- Premium tier flag for households.
-- Photo uploads require premium. Google Photos references are free.
ALTER TABLE households ADD COLUMN IF NOT EXISTS is_premium boolean DEFAULT false;

-- Future: subscription_id, plan_type, trial_ends_at, etc.
-- For now, just a boolean that can be toggled via admin panel.
