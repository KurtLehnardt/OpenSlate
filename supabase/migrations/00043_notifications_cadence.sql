-- Migration 00043: run the notifications cron every 5 minutes instead of every minute
--
-- WHY THIS EXISTS
--
-- 00039 scheduled skylite-notifications at `* * * * *`: 1,440 runs a day, each
-- one a cron.job_run_details row, a public.cron_job_runs row, a pg_net request
-- and response, and a query against public.events. It was the busiest of the
-- four jobs by a factor of five. `*/5 * * * *` cuts it to 288 runs a day.
--
-- WHY NO REMINDER IS SKIPPED OR DUPLICATED
--
-- The route (apps/web/src/app/api/cron/notifications/route.ts) does not match
-- reminders to an exact minute. On every run it selects every event that has a
-- reminder, has not started, and whose reminder time has passed, and it skips
-- any (event, member) pair already recorded in public.sent_notifications
-- (UNIQUE on event_id, member_id, notification_type). A reminder is therefore
-- caught up by the first run inside its window and never sent twice.
--
-- The window is as wide as the reminder offset. The UI offers 5, 10, 15, 30
-- and 60 minutes, so the narrowest window equalled the new cadence, with no
-- room for dispatch latency. The same change set therefore widens every window
-- to at least one cadence plus one minute (apps/web/src/lib/reminder-window.ts).
-- Deploy that app change before or together with this migration; see
-- docs/ops/supabase-io-runbook.md for the order.
--
-- Cost: a reminder can arrive up to about 5 minutes after its nominal time,
-- and a 5-minute reminder can arrive up to 6 minutes before the event. The push
-- text now states the real time left.
--
-- NOTE: re-running 00039 resets this job to `* * * * *` (00039 upserts the
-- schedule and asserts the old cadence). Re-run this file after it.
--
-- IDEMPOTENT: cron.schedule() upserts on (jobname, username). The job is only
-- rescheduled when a lookup finds it; otherwise this raises a NOTICE and does
-- nothing, so it never creates a job 00039 did not.
--
-- ROLLBACK (restore the every-minute schedule):
--   SELECT cron.schedule('skylite-notifications', '* * * * *',
--     $q$SELECT public.cron_dispatch('notifications', '/api/cron/notifications')$q$)
--    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'skylite-notifications');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE WARNING '00043: pg_cron is not installed; nothing to reschedule. '
                  'Expected on a local replay; NOT expected on Supabase.';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'skylite-notifications') THEN
    RAISE NOTICE '00043: skylite-notifications is not registered (run 00039 '
                 'first); nothing to reschedule.';
    RETURN;
  END IF;

  -- Same command as 00039; only the schedule changes.
  PERFORM cron.schedule(
    'skylite-notifications',
    '*/5 * * * *',
    $q$SELECT public.cron_dispatch('notifications', '/api/cron/notifications')$q$
  );
END
$$;


-- Assertions. Checks only, no changes.
DO $$
DECLARE
  v_bad text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    SELECT string_agg(jobname || ' = ' || schedule || CASE WHEN active THEN '' ELSE ' (inactive)' END, ', ')
      INTO v_bad
      FROM cron.job
     WHERE jobname = 'skylite-notifications'
       AND (schedule <> '*/5 * * * *' OR NOT active);
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION '00043: unexpected notifications schedule: %', v_bad;
    END IF;
  END IF;
END
$$;
