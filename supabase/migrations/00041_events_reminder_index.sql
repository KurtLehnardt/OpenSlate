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
-- where CONCURRENTLY is not allowed, so this file uses the plain form, and only
-- when no index of that name exists yet. That check matters: even a no-op
-- CREATE INDEX IF NOT EXISTS takes a SHARE lock on events first, which waits
-- behind, and then blocks, writes. With the guard, an existing index means no
-- lock on events at all. If the index does have to be built here, lock_timeout
-- makes the migration fail after 5 seconds rather than queue writes behind a
-- long-running transaction.
--
-- ROLLBACK:  DROP INDEX CONCURRENTLY IF EXISTS public.idx_events_reminder_start;

DO $$
BEGIN
  IF to_regclass('public.idx_events_reminder_start') IS NULL THEN
    PERFORM set_config('lock_timeout', '5s', true);
    CREATE INDEX idx_events_reminder_start
      ON public.events (start_time)
      WHERE reminder_minutes IS NOT NULL;
    RAISE NOTICE '00041: created public.idx_events_reminder_start';
  ELSE
    RAISE NOTICE '00041: public.idx_events_reminder_start already exists; '
                 'not touching public.events';
  END IF;
END
$$;


-- Assertions. Checks only, no changes.
--
-- The guard above only checks the name. A CREATE INDEX CONCURRENTLY that failed
-- part-way leaves an INVALID index behind under that name, which the planner
-- never uses and which the guard would accept. Fail loudly instead.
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
