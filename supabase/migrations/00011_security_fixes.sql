-- 00011_security_fixes.sql
-- Security improvements: token isolation, RLS fix, PIN salt, atomic star deduction

-- (a) Separate OAuth token storage table
CREATE TABLE public.synced_calendar_tokens (
  synced_calendar_id uuid PRIMARY KEY REFERENCES public.synced_calendars(id) ON DELETE CASCADE,
  oauth_token text,
  oauth_refresh_token text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Migrate existing data
INSERT INTO public.synced_calendar_tokens (synced_calendar_id, oauth_token, oauth_refresh_token)
SELECT id, oauth_token, oauth_refresh_token FROM public.synced_calendars WHERE oauth_token IS NOT NULL;

-- Remove token columns from synced_calendars
ALTER TABLE public.synced_calendars DROP COLUMN oauth_token;
ALTER TABLE public.synced_calendars DROP COLUMN oauth_refresh_token;

-- RLS: only service_role can access tokens
ALTER TABLE public.synced_calendar_tokens ENABLE ROW LEVEL SECURITY;
-- No SELECT policy for anon/authenticated = only service_role (admin client) can read

-- (b) Fix household_invites RLS — drop overly permissive policy
DROP POLICY IF EXISTS "Anyone can read invite by token" ON public.household_invites;
-- The invite acceptance flow already uses admin client, so no replacement needed

-- (c) Add PIN salt column
ALTER TABLE public.households ADD COLUMN IF NOT EXISTS parental_lock_pin_salt text;

-- (d) Atomic star deduction RPC
CREATE OR REPLACE FUNCTION public.deduct_stars(
  p_member_id uuid,
  p_reward_id uuid,
  p_stars_cost integer
) RETURNS boolean AS $$
DECLARE
  v_earned integer;
  v_spent integer;
  v_balance integer;
BEGIN
  SELECT COALESCE(SUM(stars_earned), 0) INTO v_earned
  FROM public.task_completions WHERE member_id = p_member_id;

  SELECT COALESCE(SUM(r.stars_spent), 0) INTO v_spent
  FROM public.reward_redemptions r
  WHERE r.member_id = p_member_id AND r.status IN ('pending', 'approved');

  v_balance := v_earned - v_spent;

  IF v_balance < p_stars_cost THEN
    RETURN false;
  END IF;

  -- Mark reward as redeemed by creating a pending redemption
  INSERT INTO public.reward_redemptions (reward_id, member_id, stars_spent, status)
  VALUES (p_reward_id, p_member_id, p_stars_cost, 'pending');

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
