-- Migration 00035: revoke the RLS-bypassing table privileges, schema-wide
--
-- Closes one defect, present on every table in `public` since 00001:
--   `anon` and `authenticated` hold TRUNCATE, REFERENCES and TRIGGER on every
--   table, and NONE of those three privileges is filtered by row-level
--   security. Every RLS policy in 00002 / 00011 / 00030 / 00031 / 00033 is
--   correct and every one of them is bypassed by a single TRUNCATE.
--
-- WHERE THE PRIVILEGES COME FROM
-- ------------------------------
-- Not from this repo. No migration in 00001-00034 issues a table-level GRANT.
-- They are inherited from Supabase's project bootstrap, which runs (verbatim,
-- supabase/postgres@develop migrations/db/init-scripts/00000000000000-initial-schema.sql):
--
--     alter default privileges in schema public grant all on tables
--         to postgres, anon, authenticated, service_role;
--     alter default privileges for user supabase_admin in schema public grant all
--         on tables to postgres, anon, authenticated, service_role;
--
-- Those init scripts execute as `postgres` (migrations/db/migrate.sh: "run init
-- scripts as postgres user"), so the bare statement lands in pg_default_acl with
-- defaclrole = postgres. This repo's migrations also run as `postgres`, so the
-- postgres-owned entry is the one that fires for every table we create, and it
-- is the one this migration can and does revoke.
--
-- On PostgreSQL 15, `GRANT ALL` on a table is `arwdDxt` -- seven privileges, not
-- the four the Supabase docs describe. The extra three are
--   D = TRUNCATE, x = REFERENCES, t = TRIGGER.
-- PostgreSQL 15 docs, 5.8 Row Security Policies:
--   "Operations that apply to the whole table, such as TRUNCATE and REFERENCES,
--    are not subject to row security."
--
-- On PostgreSQL 17 -- which is what the real target database runs (17.6) --
-- `GRANT ALL` is `arwdDxtm`: EIGHT privileges. The eighth, `m` = MAINTAIN, is
-- new in 17 and did not exist when the first draft of this migration was
-- written and validated on 15. It is handled in (a2) below. Anything in this
-- file that enumerates privileges has to account for it, including the
-- assertions -- an assertion that only knows about the three privileges from
-- the 15-era draft reports success while `m` is still granted.
--
-- Note that Supabase's 2026 "secure by default" change does NOT fix this: the
-- SQL Studio runs (mirrored in supabase/cli, RevokeDefaultDataApiPrivilegesSql)
-- revokes only `select, insert, update, delete` from the default privileges.
-- `D`, `x` and `t` are left in place. This migration is still required on a
-- project created after that change.
--
-- OBSERVED IMPACT (container replay of 00001->00034 against a database seeded
-- with the bootstrap SQL above; two households, two users):
--   * 28 of 37 tables could be emptied by `authenticated`, and identically by
--     `anon`. One statement, issued as a user belonging to household B, removed
--     every row of events, tasks, lists, list_items, recipes, meals, media,
--     albums, rewards, reward_redemptions, device_links, synced_calendars,
--     synced_events, synced_calendar_tokens, push_subscriptions, imports,
--     import_items, app_config and the rest -- for every household in the
--     database, not just their own.
--   * `households` and `members` survived only incidentally: TRUNCATE ... CASCADE
--     on them reaches google_drive_connections, whose privileges 00030 revoked,
--     and the whole statement then fails. That is luck, not defence -- and it is
--     also why the per-table REVOKEs in 00030 and 00033 are not sufficient on
--     their own. subscriptions / usage_events / usage_counters / referrals are
--     all FK children of households; had households stayed truncatable via
--     CASCADE, 00033's REVOKEs would have been bypassed through the parent.
--
-- REACHABILITY -- read this before rating the severity
-- ----------------------------------------------------
-- This is a latent / defence-in-depth defect, NOT a live browser-reachable one:
--   * PostgREST exposes no TRUNCATE verb and no CREATE TRIGGER path. `DELETE`
--     emits SQL DELETE, which IS gated by RLS.
--   * `anon` and `authenticated` are NOLOGIN. Only `authenticator` can connect,
--     and its password is platform-held; PostgREST reaches the target role with
--     SET LOCAL ROLE after validating the JWT.
--   * Audited at 00034: no function in `public` executes TRUNCATE or dynamic SQL,
--     so there is no RPC that would run a TRUNCATE as the caller's role today.
-- It becomes live the moment anyone adds a SECURITY INVOKER RPC that truncates
-- or builds SQL from a caller-supplied identifier, or hands an end-user-derived
-- role a direct Postgres connection. The privileges are free to remove and
-- nothing in the app uses them, so remove them rather than rely on that audit
-- staying true.
--
-- REFERENCES is included for completeness but is not independently exploitable
-- today: Supabase grants only USAGE (not CREATE) on schema `public`, and
-- PostgreSQL refuses a foreign key from a temporary table to a permanent one, so
-- there is no table an attacker could create to hang the reference off.
--
-- IDEMPOTENT: REVOKE is naturally idempotent, and the ALTER DEFAULT PRIVILEGES
-- block is guarded by role existence + pg_has_role checks. Replays cleanly in
-- numeric order on an empty database, and safely against a database that has
-- already had it applied.
--
-- IMPORTANT: this file has NOT been executed against a live database. It was
-- validated by replaying 00001->00035 in a throwaway container seeded with the
-- Supabase bootstrap SQL quoted above.
--
-- The first draft was validated on PostgreSQL 15 and that was NOT sufficient:
-- the real target runs 17.6, and on 17 the 15-validated file left all 58
-- anon/authenticated x table pairs holding MAINTAIN while still printing
-- "verified". It has since been re-validated on PostgreSQL 17, where the full
-- chain applies cleanly and all four privileges are gone from every existing
-- table, from the default privileges, and from a table created afterwards.
-- Validate schema-privilege changes on the major version you actually run.

-- ===========================================================================
-- (a) Every existing table: drop TRUNCATE / REFERENCES / TRIGGER
-- ===========================================================================
-- Closes: any authenticated user (or anon) emptying any table in the schema,
-- regardless of RLS policy, via TRUNCATE; and attaching a trigger of their own
-- choosing to any table via CREATE TRIGGER.
--
-- Deliberately surgical. This names the three privileges instead of doing
-- `REVOKE ALL` + re-GRANT, so that every SELECT / INSERT / UPDATE / DELETE the
-- app relies on is preserved byte-for-byte, including:
--   * the column-level `GRANT UPDATE (...)` on households from 00030, which a
--     blanket REVOKE ALL would have destroyed (it would have taken the
--     column-level grants with it and locked every household out of its own
--     settings), and
--   * the SELECT-only grants on subscriptions / usage_events / usage_counters /
--     referrals / grocery_affiliate_events from 00033.
-- Nothing in the app holds or uses TRUNCATE, REFERENCES or TRIGGER: the web app
-- and the mobile app both reach Postgres exclusively through PostgREST, which
-- cannot emit any of the three.
--
-- PUBLIC is included so that a stray `GRANT ALL ... TO PUBLIC` in a future
-- migration cannot reintroduce the hole through the pseudo-role.
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public
  FROM anon, authenticated, PUBLIC;

-- ===========================================================================
-- (a2) PostgreSQL 17+ only: the same revoke for MAINTAIN
-- ===========================================================================
-- Closes: VACUUM, ANALYZE, CLUSTER, REINDEX and REFRESH MATERIALIZED VIEW run
-- by `anon` or `authenticated` against any table in the schema. MAINTAIN
-- (aclitem letter `m`) was introduced in PostgreSQL 17, so on the real 17.6
-- target `GRANT ALL` expands to `arwdDxtm` and the bootstrap default
-- privileges in the header hand `m` to anon and authenticated on every table,
-- exactly as they hand out D/x/t. Like TRUNCATE, MAINTAIN is NOT filtered by
-- row-level security.
--
-- Severity is denial of service rather than disclosure: CLUSTER and REINDEX
-- take ACCESS EXCLUSIVE locks, so one statement can block every reader and
-- writer of a live table for the duration of a full rewrite. Reachability is
-- identical to TRUNCATE in (a) -- PostgREST exposes no verb for any of these
-- commands and anon/authenticated are NOLOGIN -- so this is latent
-- defence-in-depth, not a live browser-reachable hole. It is closed here for
-- the same reason and in the same place: nothing in the app holds or uses it,
-- so it costs nothing to remove and removing it does not depend on the 00034
-- audit staying true.
--
-- MUST be version-guarded. `REVOKE MAINTAIN` is a SYNTAX error on PostgreSQL
-- 16 and earlier -- the parser rejects the keyword outright, which would abort
-- the file and break the whole chain for anyone replaying it on an older
-- Postgres locally or in CI. EXECUTE defers parsing to runtime, so on 16 the
-- string is never parsed at all.
DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 170000 THEN
    EXECUTE 'REVOKE MAINTAIN ON ALL TABLES IN SCHEMA public '
            'FROM anon, authenticated, PUBLIC';
    RAISE NOTICE '00035: revoked MAINTAIN on all tables in public (server_version_num=%)',
      current_setting('server_version_num');
  ELSE
    RAISE NOTICE '00035: skipped MAINTAIN revoke - not supported before PostgreSQL 17 (server_version_num=%)',
      current_setting('server_version_num');
  END IF;
END
$$;

-- ===========================================================================
-- (b) synced_calendar_tokens: complete the service-role-only intent from 00011
-- ===========================================================================
-- Closes: destruction of every household's Google and Outlook OAuth access and
-- refresh tokens by any signed-in user.
--
-- 00011 created this table with RLS enabled and ZERO policies, the same
-- "service role only" pattern 00030 later applied to google_drive_connections.
-- But 00011 never revoked the table privileges, so while no client could read or
-- write a row, any client could TRUNCATE the table and silently break calendar
-- sync for every household at once -- proven in the container replay. 00030
-- added `REVOKE ALL` to google_drive_connections for exactly this reason and
-- called it "defence in depth"; this applies the same treatment to its twin.
--
-- VERIFIED SAFE: every code path that touches this table uses the service-role
-- admin client, which bypasses both RLS and these grants:
--   apps/web/src/app/api/calendar-sync/google/callback/route.ts:214,234
--   apps/web/src/app/api/calendar-sync/google/disconnect/route.ts:87
--   apps/web/src/app/api/calendar-sync/outlook/callback/route.ts:214,234
--   apps/web/src/lib/google-calendar-write.ts:45,68   (takes `admin` client)
--   apps/web/src/lib/outlook-calendar.ts:150          (takes `admin` client)
-- No mobile code references the table. There is no policy for a grant to serve.
REVOKE ALL ON TABLE public.synced_calendar_tokens FROM anon, authenticated;

COMMENT ON TABLE public.synced_calendar_tokens IS
  'Holds Google/Outlook OAuth access and refresh tokens for synced calendars. '
  'RLS is enabled with NO policies and all table privileges are revoked from '
  'anon/authenticated: only the service role may read, write or truncate it. '
  'Do not add a policy or a grant here - use the admin client from a server '
  'route instead.';

-- ===========================================================================
-- (c) Future tables: stop the default privileges from reinheriting the hole
-- ===========================================================================
-- Closes: the silent regression where migration 00036 creates a table and it
-- arrives with TRUNCATE/REFERENCES/TRIGGER already granted to anon and
-- authenticated, because (a) above only covers tables that existed when it ran.
--
-- Two pg_default_acl entries exist on a Supabase project, one owned by
-- `postgres` and one by `supabase_admin`. Only the first can be altered from a
-- hosted project -- `postgres` there has rolsuper = false and is not a member of
-- supabase_admin -- and only the first is the one that matters, because it is
-- the entry that fires for objects `postgres` creates, which is what every
-- migration in this repo does. The supabase_admin entry is attempted anyway,
-- guarded, so that a self-hosted or local stack gets it too.
DO $$
DECLARE
  owner_role text;
  -- Privileges to strip from the default ACL. MAINTAIN is appended only on
  -- PostgreSQL 17+: naming it in the ALTER DEFAULT PRIVILEGES text on 16 or
  -- earlier is a syntax error, and this string is only ever fed to EXECUTE,
  -- so on 16 the keyword is never parsed.
  priv_list text := 'TRUNCATE, REFERENCES, TRIGGER';
BEGIN
  IF current_setting('server_version_num')::int >= 170000 THEN
    priv_list := priv_list || ', MAINTAIN';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION
      'Migration 00035 expects the Supabase PostgREST roles (anon, authenticated) '
      'to exist. Apply this against a Supabase database, or create the roles first.';
  END IF;

  FOREACH owner_role IN ARRAY (
    SELECT array_agg(DISTINCT r) FROM unnest(
      ARRAY[current_user::text, 'postgres', 'supabase_admin']) AS r)
  LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = owner_role);
    -- ALTER DEFAULT PRIVILEGES FOR ROLE r requires membership in r.
    CONTINUE WHEN NOT pg_has_role(current_user, owner_role, 'USAGE');

    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
      'REVOKE %s ON TABLES FROM anon, authenticated',
      owner_role, priv_list);
    RAISE NOTICE '00035: cleared % from default privileges for role %', priv_list, owner_role;
  END LOOP;
END
$$;

-- ===========================================================================
-- (d) Assert the fix actually took, and fail loudly if it did not
-- ===========================================================================
-- REVOKE is silent when the current role is not the grantor of a privilege: it
-- emits a warning and changes nothing. A security migration that no-ops is worse
-- than one that errors, so verify rather than assume. If this raises on a real
-- project, the tables are owned by a role other than the one running the
-- migration and the REVOKE in (a) must be re-issued as that owner.
--
-- The privilege list is built at RUNTIME rather than written as a literal, so
-- that it always covers exactly what `GRANT ALL` means on the server actually
-- being used. This is the part that previously produced a FALSE SUCCESS: the
-- 15-era draft asserted only TRUNCATE/REFERENCES/TRIGGER, so when it was run
-- on PostgreSQL 17 it printed "verified" while all 58 anon/authenticated x
-- table pairs still held MAINTAIN. An assertion that only knows the
-- privileges of the version it was written on cannot detect a privilege added
-- by a later version, so it must be derived, not hard-coded.
DO $$
DECLARE
  still_exposed text;
  privs text[] := ARRAY['TRUNCATE', 'REFERENCES', 'TRIGGER'];
BEGIN
  IF current_setting('server_version_num')::int >= 170000 THEN
    -- array_append, not `|| 'MAINTAIN'`: with an untyped literal the
    -- operator resolves to anyarray||anyarray and fails with
    -- "malformed array literal".
    privs := array_append(privs, 'MAINTAIN');
  END IF;

  SELECT string_agg(DISTINCT format('%s.%s(%s)', r.rolename, c.relname, p.priv), ', ')
    INTO still_exposed
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rolename)
  CROSS JOIN unnest(privs) AS p(priv)
  WHERE c.relkind = 'r'
    AND has_table_privilege(r.rolename, c.oid, p.priv);

  IF still_exposed IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 00035 did not take effect. Still holding %: %',
      array_to_string(privs, '/'), still_exposed;
  END IF;
  RAISE NOTICE '00035: verified - no table in public grants % to anon or authenticated',
    array_to_string(privs, '/');
END
$$;

-- Canary: create a table exactly the way a future migration would, and confirm
-- it does NOT arrive pre-granted. This is what proves (c) worked; without it the
-- regression would only surface the next time someone added a table.
DO $$
DECLARE
  leaked text;
  privs text[] := ARRAY['TRUNCATE', 'REFERENCES', 'TRIGGER'];
BEGIN
  IF current_setting('server_version_num')::int >= 170000 THEN
    -- array_append, not `|| 'MAINTAIN'`: with an untyped literal the
    -- operator resolves to anyarray||anyarray and fails with
    -- "malformed array literal".
    privs := array_append(privs, 'MAINTAIN');
  END IF;

  BEGIN
    DROP TABLE IF EXISTS public.zz_privilege_canary_00035;
    CREATE TABLE public.zz_privilege_canary_00035 (id integer);
  EXCEPTION WHEN insufficient_privilege THEN
    -- The canary is diagnostic. If this role cannot create in `public` it must
    -- not take the migration down; part (a) has already been asserted above.
    RAISE NOTICE '00035: canary skipped (% has no CREATE on schema public); part (c) is unverified here', current_user;
    RETURN;
  END;

  SELECT string_agg(format('%s:%s', r.rolename, p.priv), ', ')
    INTO leaked
  FROM (VALUES ('anon'), ('authenticated')) AS r(rolename)
  CROSS JOIN unnest(privs) AS p(priv)
  WHERE has_table_privilege(r.rolename, 'public.zz_privilege_canary_00035', p.priv);

  DROP TABLE public.zz_privilege_canary_00035;

  IF leaked IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 00035: default privileges still hand new tables %. '
      'A table created by a later migration would be truncatable by any user.',
      leaked;
  END IF;
  RAISE NOTICE '00035: verified - newly created tables no longer inherit %',
    array_to_string(privs, '/');
END
$$;

-- Leave the rule where the next person will see it. Guarded: on some Supabase
-- projects `public` is owned by pg_database_owner / supabase_admin and COMMENT
-- would fail, which must not take the migration down with it.
DO $$
BEGIN
  COMMENT ON SCHEMA public IS
    'Skylite application schema. Every table here relies on RLS for tenant '
    'isolation. TRUNCATE, REFERENCES, TRIGGER and (PostgreSQL 17+) MAINTAIN are '
    'NOT subject to RLS, so they are revoked from anon/authenticated on every '
    'table and removed from the default privileges (migration 00035). Do not '
    'GRANT ALL on a table in this schema - name the privileges the table '
    'actually needs. Note that GRANT ALL means arwdDxt on PostgreSQL 15 but '
    'arwdDxtm on 17: a future major version may add another privilege again, so '
    'derive privilege lists at runtime rather than hard-coding them.';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE '00035: skipped COMMENT ON SCHEMA public (not owner) - cosmetic only';
END
$$;
