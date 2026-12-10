-- Migration 00041: partial index for the event-reminder cron query
--
-- WHY THIS EXISTS
--
-- The notifications cron (apps/web/src/app/api/cron/notifications/route.ts)
-- runs this query through PostgREST on every dispatch:
--
--   .from('events')
--   .select('id, title, start_time, reminder_minutes, member_id, household_id')
--   .not('reminder_minutes', 'is', null)
--   .gt('start_time', now)
--   .lte('start_time', now + 60 minutes)
--
-- i.e.  WHERE reminder_minutes IS NOT NULL
--         AND start_time >  $1
--         AND start_time <= $2
--
-- No index on public.events leads with start_time. The existing ones are
-- (household_id, start_time) and a partial (household_id) for recurring
-- events, so this query is a sequential scan of the whole table on every run.
--
-- The index below matches that query exactly: its key is start_time, the only
-- range column, and its predicate is the query's own IS NOT NULL filter.
-- PostgREST renders `not.is.null` as NOT (reminder_minutes IS NULL), which the
-- planner normalises to reminder_minutes IS NOT NULL, so the partial predicate
-- is provable and the index is usable. Only rows that carry a reminder are
-- indexed, so the index stays small and the write cost falls only on
-- reminder-bearing events.
--
-- PRODUCTION: build it by hand first, without locking writes to events:
--
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_events_reminder_start
--     ON public.events (start_time)
--     WHERE reminder_minutes IS NOT NULL;
--
-- (see docs/ops/supabase-io-runbook.md). A migration runs inside a transaction,
-- where CONCURRENTLY is not allowed, so this file uses the plain form. Once the
-- index exists, the statement below is a no-op.
--
-- ROLLBACK:  DROP INDEX CONCURRENTLY IF EXISTS public.idx_events_reminder_start;

CREATE INDEX IF NOT EXISTS idx_events_reminder_start
  ON public.events (start_time)
  WHERE reminder_minutes IS NOT NULL;


-- Assertions. Checks only, no changes.
--
-- IF NOT EXISTS only checks the name. A CREATE INDEX CONCURRENTLY that failed
-- part-way leaves an INVALID index behind under that name, which the planner
-- never uses and which IF NOT EXISTS would happily accept. Fail loudly instead.
DO $$
DECLARE
  v_valid boolean;
  v_def   text;
BEGIN
  SELECT i.indisvalid, pg_get_indexdef(i.indexrelid)
    INTO v_valid, v_def
    FROM pg_index i
   WHERE i.indexrelid = to_regclass('public.idx_events_reminder_start');

  IF v_def IS NULL THEN
    RAISE EXCEPTION '00041: public.idx_events_reminder_start does not exist';
  END IF;

  IF NOT v_valid THEN
    RAISE EXCEPTION '00041: public.idx_events_reminder_start exists but is '
                    'INVALID (a failed CREATE INDEX CONCURRENTLY). Run '
                    '"DROP INDEX CONCURRENTLY public.idx_events_reminder_start;" '
                    'and build it again.';
  END IF;

  -- A WARNING, not an exception: this compares deparsed text, and a correct
  -- index should never fail the migration over formatting.
  IF v_def NOT LIKE '%events USING btree (start_time) WHERE (reminder_minutes IS NOT NULL)' THEN
    RAISE WARNING '00041: public.idx_events_reminder_start has an unexpected '
                  'definition, check it by hand: %', v_def;
  END IF;
END
$$;
