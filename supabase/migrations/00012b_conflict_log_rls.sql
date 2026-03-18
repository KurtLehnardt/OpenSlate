-- B1: sync_conflict_log RLS policy
-- RLS is enabled but had no policies, meaning only service_role could access.
-- Add SELECT-only policy so household members can audit conflicts via dashboard.
COMMENT ON TABLE public.sync_conflict_log IS 'RLS enabled. Members can SELECT; mutations are service-role only.';

CREATE POLICY "Members can view sync conflicts" ON public.sync_conflict_log
  FOR SELECT USING (
    synced_calendar_id IN (
      SELECT id FROM public.synced_calendars
      WHERE household_id IN (SELECT public.get_user_household_ids())
    )
  );
