-- Migration 00044: make the encrypted grocery OAuth tokens unreadable from PostgREST
--
-- WHY THIS EXISTS
--
-- walmart_connections holds each member's grocery-service OAuth tokens in
-- oauth_token and oauth_refresh_token (encrypted with the app's ENCRYPTION_KEY,
-- see lib/crypto.ts). `authenticated` holds table-level SELECT on the table,
-- and the SELECT policy from 00014 lets any member of a household read every
-- connection row in it. So any signed-in household member could fetch the
-- other members' token ciphertext directly from PostgREST with the publishable
-- key and their own session, no app code involved. The ciphertext is only as
-- safe as ENCRYPTION_KEY; it has no business leaving the database.
--
-- NO CLIENT READS THESE COLUMNS. Checked before writing this:
--   - apps/web: every walmart_connections query runs through the service-role
--     client (lists/grocery-actions.ts, api/grocery/kroger/callback/route.ts),
--     which is unaffected by grants.
--   - apps/mobile, packages/shared: no reference to walmart_connections.
--   - supabase/functions/kroger-proxy: service-role client (_shared/auth.ts).
-- The column grant below keeps every non-token column readable, so the RLS
-- policies and any future member-facing "is it connected?" read keep working.
--
-- PATTERN: exactly 00037's. A column-level REVOKE is a no-op while the role
-- still holds table-level SELECT, so SELECT is revoked at the table level and
-- re-granted column by column, minus the two token columns.
--
-- COLUMN LIST, from the migration chain: 00013 created id, household_id,
-- member_id, oauth_token, oauth_refresh_token, is_active, created_at; 00014
-- renamed the table; 00017 added service_type. Nothing else adds a column.
-- A column added later is NOT covered by this grant and needs its own.
--
-- `anon` IS NAMED IN THE REVOKE AND ABSENT FROM THE GRANT, ON PURPOSE. Every
-- walmart_connections policy is scoped TO authenticated, and nothing reads
-- this table before sign-in.
--
-- CONSEQUENCE FOR CALLERS: `select('*')` on walmart_connections now fails for
-- authenticated with 42501, because `*` expands to every column including the
-- revoked ones. There are no such callers (see above).
--
-- INSERT, UPDATE and DELETE are left as they are. Writing a token does not
-- read anyone else's, and the RLS policies from 00031 already pin writes to
-- the caller's own member row.
--
-- ROLLBACK:
--   GRANT SELECT ON TABLE public.walmart_connections TO authenticated;
-- (restores the table-level grant; the column grants below then become
-- redundant and can be left in place)

REVOKE SELECT ON TABLE public.walmart_connections FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id,
  household_id,
  member_id,
  is_active,
  service_type,
  created_at
) ON TABLE public.walmart_connections TO authenticated;

COMMENT ON COLUMN public.walmart_connections.oauth_token IS
  'Encrypted grocery-service access token. SELECT revoked from anon and '
  'authenticated at the column level (00044); read only via the service role.';
COMMENT ON COLUMN public.walmart_connections.oauth_refresh_token IS
  'Encrypted grocery-service refresh token. SELECT revoked from anon and '
  'authenticated at the column level (00044); read only via the service role.';


-- ---------------------------------------------------------------------------
-- Assertions: the end state, re-read from the catalogue
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_anon_cols text;
BEGIN
  IF has_column_privilege('authenticated', 'public.walmart_connections', 'oauth_token', 'SELECT')
     OR has_column_privilege('authenticated', 'public.walmart_connections', 'oauth_refresh_token', 'SELECT')
     OR has_column_privilege('anon', 'public.walmart_connections', 'oauth_token', 'SELECT')
     OR has_column_privilege('anon', 'public.walmart_connections', 'oauth_refresh_token', 'SELECT') THEN
    RAISE EXCEPTION '00044: the grocery OAuth tokens are still readable from PostgREST';
  END IF;

  SELECT string_agg(DISTINCT column_name, ',' ORDER BY column_name)
    INTO v_anon_cols
  FROM information_schema.column_privileges
  WHERE table_schema = 'public' AND table_name = 'walmart_connections'
    AND grantee = 'anon' AND privilege_type = 'SELECT';

  IF v_anon_cols IS NOT NULL THEN
    RAISE EXCEPTION '00044: anon can still SELECT walmart_connections columns: %', v_anon_cols;
  END IF;

  -- ...while authenticated can still read the non-secret columns.
  IF NOT has_column_privilege('authenticated', 'public.walmart_connections', 'is_active', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.walmart_connections', 'service_type', 'SELECT') THEN
    RAISE EXCEPTION '00044: authenticated lost SELECT on the non-secret walmart_connections columns';
  END IF;

  RAISE NOTICE '00044: all assertions passed';
END
$$;
