-- Migration 00014: Rename Instacart to Walmart
-- Renames tables, columns, indexes, and RLS policies created by 00013.
--
-- PROVENANCE / CHAIN REPAIR
-- -------------------------
-- This file originally landed only on the branch `fix/push-notifications-and-meal-plan`
-- (commit 95bca54) and was never merged to `main`. `main` nevertheless contains
-- 00017 and 00018, which ALTER `public.walmart_connections`, and all application code
-- (`lists/grocery-actions.ts`, `api/grocery/kroger/callback/route.ts`,
-- `supabase/functions/kroger-proxy/index.ts`, `packages/shared/src/types/database.ts`)
-- queries `walmart_connections` / `walmart_exports` exclusively.
--
-- Without this file a fresh replay of the chain fails at 00017 with
-- `42P01: relation "public.walmart_connections" does not exist`, and — if 00017/00018
-- were skipped — the app would 42P01 on every grocery query. Restored verbatim from
-- 95bca54, with added DROP POLICY IF EXISTS / conditional-rename guards so the file is
-- safe to re-run. See supabase/migrations/README.md.
--
-- NOTE: the enum type is intentionally left named `instacart_export_status`. The
-- original migration did not rename it and `packages/shared/src/types/database.ts`
-- still spells it that way; renaming it here would break the generated types.

-- Rename tables (guarded so the migration is replayable)
DO $$
BEGIN
  IF to_regclass('public.instacart_connections') IS NOT NULL
     AND to_regclass('public.walmart_connections') IS NULL THEN
    ALTER TABLE public.instacart_connections RENAME TO walmart_connections;
  END IF;

  IF to_regclass('public.instacart_exports') IS NOT NULL
     AND to_regclass('public.walmart_exports') IS NULL THEN
    ALTER TABLE public.instacart_exports RENAME TO walmart_exports;
  END IF;
END $$;

-- Rename column
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'walmart_exports'
      AND column_name = 'instacart_order_url'
  ) THEN
    ALTER TABLE public.walmart_exports RENAME COLUMN instacart_order_url TO walmart_order_url;
  END IF;
END $$;

-- Rename indexes
ALTER INDEX IF EXISTS idx_instacart_connections_household RENAME TO idx_walmart_connections_household;
ALTER INDEX IF EXISTS idx_instacart_connections_member RENAME TO idx_walmart_connections_member;
ALTER INDEX IF EXISTS idx_instacart_connections_household_member RENAME TO idx_walmart_connections_household_member;
ALTER INDEX IF EXISTS idx_instacart_exports_household RENAME TO idx_walmart_exports_household;
ALTER INDEX IF EXISTS idx_instacart_exports_list RENAME TO idx_walmart_exports_list;
ALTER INDEX IF EXISTS idx_instacart_exports_exported_by RENAME TO idx_walmart_exports_exported_by;

-- Drop old RLS policies on renamed tables (table is already renamed, so use new table name)
-- walmart_connections policies (formerly instacart_connections)
DROP POLICY IF EXISTS "Members can view own household instacart connections" ON public.walmart_connections;
DROP POLICY IF EXISTS "Members can insert own instacart connection" ON public.walmart_connections;
DROP POLICY IF EXISTS "Members can update own instacart connection" ON public.walmart_connections;
DROP POLICY IF EXISTS "Members can delete own instacart connection" ON public.walmart_connections;

-- walmart_exports policies (formerly instacart_exports)
DROP POLICY IF EXISTS "Members can view own household instacart exports" ON public.walmart_exports;
DROP POLICY IF EXISTS "Members can insert instacart exports for own household" ON public.walmart_exports;
DROP POLICY IF EXISTS "Members can update own instacart exports" ON public.walmart_exports;

-- Recreate RLS policies with new names on walmart_connections
-- (these are hardened further in 00031 — see the household_id / member_id mismatch fix)
DROP POLICY IF EXISTS "Members can view own household walmart connections" ON public.walmart_connections;
CREATE POLICY "Members can view own household walmart connections"
  ON public.walmart_connections FOR SELECT
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Members can insert own walmart connection" ON public.walmart_connections;
CREATE POLICY "Members can insert own walmart connection"
  ON public.walmart_connections FOR INSERT
  WITH CHECK (
    member_id IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Members can update own walmart connection" ON public.walmart_connections;
CREATE POLICY "Members can update own walmart connection"
  ON public.walmart_connections FOR UPDATE
  USING (
    member_id IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Members can delete own walmart connection" ON public.walmart_connections;
CREATE POLICY "Members can delete own walmart connection"
  ON public.walmart_connections FOR DELETE
  USING (
    member_id IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );

-- Recreate RLS policies with new names on walmart_exports
DROP POLICY IF EXISTS "Members can view own household walmart exports" ON public.walmart_exports;
CREATE POLICY "Members can view own household walmart exports"
  ON public.walmart_exports FOR SELECT
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Members can insert walmart exports for own household" ON public.walmart_exports;
CREATE POLICY "Members can insert walmart exports for own household"
  ON public.walmart_exports FOR INSERT
  WITH CHECK (
    exported_by IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Members can update own walmart exports" ON public.walmart_exports;
CREATE POLICY "Members can update own walmart exports"
  ON public.walmart_exports FOR UPDATE
  USING (
    exported_by IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );
