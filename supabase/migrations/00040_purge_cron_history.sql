-- Migration 00040: bound pg_cron's run history to 7 days
--
-- WHY THIS EXISTS
--
-- 00039 registered four pg_cron jobs (about 2,100 runs a day at the 00039
-- cadences). pg_cron writes one row per run into cron.job_run_details, inserts
-- it at start and updates it at completion, and never deletes anything. Nothing
-- in this repository pruned it either: cron_settle_runs() prunes
-- public.cron_job_runs after 7 days, but cron.job_run_details grew without
-- limit. That is steady write I/O, WAL and autovacuum work on a table nobody
-- reads past the last few days. Supabase's own guidance is to purge it on a
-- schedule.
--
-- WHAT IT DOES
--
--   1. One-off purge of run history older than 7 days.
--   2. A daily pg_cron job, skylite-purge-cron-history at 03:17 UTC, that
--      repeats the same delete. 7 days matches the retention of
--      public.cron_job_runs, which is what public.cron_job_health reads, so no
--      operational visibility is lost.
--
-- WHICH ROWS ARE "OLDER THAN 7 DAYS":
--   - Rows are aged by end_time, falling back to start_time for runs that never
--     recorded an end (a crashed or killed run stays 'running' with a NULL
--     end_time forever, and would otherwise never be purged).
--   - A row with neither time (a run stuck in 'starting') has no timestamp at
--     all. runid comes from a sequence, so it orders rows by creation. Such a
--     row is purged when its runid is below the lowest runid of any run that
--     started in the last 7 days, i.e. it was created before every recent run.
--     With runs every few minutes that is 7 days old, give or take one run
--     interval. If nothing started in the last 7 days, the subquery is NULL
--     and no timeless row is purged: the rule never deletes on a guess.
--
-- LARGE TABLES: if cron.job_run_details already holds millions of rows, the
-- one-off delete below generates a burst of I/O and WAL inside the migration's
-- transaction. docs/ops/supabase-io-runbook.md gives a batched version to run
-- by hand first; after that, the delete here finds little or nothing to do.
--
-- ROLLBACK: the purged rows are history only and are not restored. To stop the
-- daily job, see the rollback snippet in the PR or the runbook:
--   SELECT cron.unschedule(jobid) FROM cron.job
--    WHERE jobname = 'skylite-purge-cron-history';
--
-- IDEMPOTENT: the delete is naturally re-runnable, and cron.schedule() upserts
-- on (jobname, username) since pg_cron 1.4, as 00039 already relies on.
--
-- REPLAYABLE WITHOUT pg_cron: guarded on pg_extension and degrades to a
-- WARNING, like 00039, so the chain still completes on a stock Postgres.

DO $$
DECLARE
  v_deleted bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE WARNING '00040: pg_cron is not installed; nothing to purge and no '
                  'job registered. Expected on a local replay; NOT expected '
                  'on Supabase.';
    RETURN;
  END IF;

  -- (1) One-off purge.
  DELETE FROM cron.job_run_details
   WHERE coalesce(end_time, start_time) < now() - interval '7 days'
      OR (start_time IS NULL AND end_time IS NULL
          AND runid < (SELECT min(runid) FROM cron.job_run_details
                        WHERE start_time >= now() - interval '7 days'));
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RAISE NOTICE '00040: purged % cron.job_run_details rows older than 7 days',
    v_deleted;

  -- (2) Daily purge. The command holds no secret and no host, so
  -- cron.job.command stays safe to read (see 00039, section g).
  PERFORM cron.schedule(
    'skylite-purge-cron-history',
    '17 3 * * *',
    $q$DELETE FROM cron.job_run_details WHERE coalesce(end_time, start_time) < now() - interval '7 days' OR (start_time IS NULL AND end_time IS NULL AND runid < (SELECT min(runid) FROM cron.job_run_details WHERE start_time >= now() - interval '7 days'))$q$
  );
END
$$;


-- Assertions. Checks only, no changes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (
      SELECT 1 FROM cron.job
       WHERE jobname = 'skylite-purge-cron-history'
         AND schedule = '17 3 * * *'
         AND active
    ) THEN
      RAISE EXCEPTION '00040: skylite-purge-cron-history is not registered '
                      'and active at 17 3 * * *';
    END IF;
  END IF;
END
$$;
