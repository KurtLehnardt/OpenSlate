-- Migration 00042: drop the duplicate recipes(household_id) index, if it is one
--
-- WHY THIS EXISTS
--
-- 00006 created idx_recipes_household ON recipes(household_id). 00024 created
-- idx_recipes_household_id with the same definition. 00031 already drops the
-- second one, but there is no migration-tracking table, and re-running 00024
-- after 00031 brings it back (CREATE INDEX IF NOT EXISTS). Two identical
-- indexes double the index maintenance on every recipes write and buy nothing
-- on reads: the planner uses one of them.
--
-- This migration keeps idx_recipes_household (the original, from 00006) and
-- drops idx_recipes_household_id, but ONLY when the live definitions are
-- identical. It compares pg_indexes.indexdef with each index's own name
-- replaced by a placeholder, so two indexes that differ only by name compare
-- equal and anything else (columns, opclass, collation, ordering, predicate,
-- expressions, access method, uniqueness) compares different. It also refuses
-- when either index is INVALID or backs a constraint. In every skip case it
-- raises a NOTICE and changes nothing.
--
-- PRODUCTION: run the read-only check (Q7 in docs/ops/supabase-io-runbook.md)
-- and then drop the index by hand without blocking recipes writes:
--
--   DROP INDEX CONCURRENTLY IF EXISTS public.idx_recipes_household_id;
--
-- A migration runs inside a transaction, where CONCURRENTLY is not allowed, so
-- this file uses the plain form inside a guarded block. Once the index is gone,
-- this migration finds it missing and skips with a NOTICE.
--
-- ROLLBACK:
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_recipes_household_id
--     ON public.recipes (household_id);

DO $$
DECLARE
  v_keep_def  text;
  v_drop_def  text;
  v_keep_norm text;
  v_drop_norm text;
BEGIN
  SELECT indexdef INTO v_keep_def
    FROM pg_indexes
   WHERE schemaname = 'public' AND indexname = 'idx_recipes_household';

  SELECT indexdef INTO v_drop_def
    FROM pg_indexes
   WHERE schemaname = 'public' AND indexname = 'idx_recipes_household_id';

  IF v_keep_def IS NULL OR v_drop_def IS NULL THEN
    RAISE NOTICE '00042: skipped. idx_recipes_household % and '
                 'idx_recipes_household_id %, so there is no duplicate to drop.',
      CASE WHEN v_keep_def IS NULL THEN 'is missing' ELSE 'exists' END,
      CASE WHEN v_drop_def IS NULL THEN 'is missing' ELSE 'exists' END;
    RETURN;
  END IF;

  -- Replace each index's own name with a placeholder. quote_ident matches how
  -- pg_get_indexdef prints the name, and the surrounding "INDEX ... ON" keeps
  -- the replacement from touching a column that happens to share the name.
  v_keep_norm := replace(v_keep_def,
                         'INDEX ' || quote_ident('idx_recipes_household') || ' ON ',
                         'INDEX <idx> ON ');
  v_drop_norm := replace(v_drop_def,
                         'INDEX ' || quote_ident('idx_recipes_household_id') || ' ON ',
                         'INDEX <idx> ON ');

  IF v_keep_norm IS DISTINCT FROM v_drop_norm THEN
    RAISE NOTICE '00042: skipped. The two recipes indexes differ: % | %',
      v_keep_def, v_drop_def;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_index i
     WHERE i.indexrelid IN (to_regclass('public.idx_recipes_household'),
                            to_regclass('public.idx_recipes_household_id'))
       AND NOT i.indisvalid
  ) THEN
    RAISE NOTICE '00042: skipped. One of the two recipes indexes is INVALID; '
                 'dropping the other could leave recipes with no usable index.';
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint c
     WHERE c.conindid IN (to_regclass('public.idx_recipes_household'),
                          to_regclass('public.idx_recipes_household_id'))
  ) THEN
    RAISE NOTICE '00042: skipped. One of the two recipes indexes backs a '
                 'constraint.';
    RETURN;
  END IF;

  -- DROP INDEX takes an ACCESS EXCLUSIVE lock on recipes. Give up after 5
  -- seconds rather than queue every recipes read and write behind a
  -- long-running transaction; re-run later, or use the CONCURRENTLY form.
  PERFORM set_config('lock_timeout', '5s', true);
  DROP INDEX IF EXISTS public.idx_recipes_household_id;
  RAISE NOTICE '00042: dropped public.idx_recipes_household_id (identical to '
               'public.idx_recipes_household, which is kept).';
END
$$;
