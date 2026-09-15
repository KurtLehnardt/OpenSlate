-- 00037_parental_lock_web.sql
--
-- Make the WEB parental lock a real access-control boundary.
--
-- NO NEW FUNCTIONS ARE DEFINED HERE. 00032 already ships
-- `public.verify_parental_pin` and `public.set_parental_pin` as SECURITY
-- DEFINER, search_path-pinned, bcrypt-backed, throttled RPCs, and they are
-- sufficient for the web app exactly as written — apps/web now calls the same
-- two functions apps/mobile calls. Duplicating them would have meant two
-- implementations of one security check, which is how they drift.
--
-- What 00032 did NOT cover is the storage layer around those functions, and
-- that is what this migration closes:
--
--   (a) The web hashed PINs client-side with PBKDF2 (apps/web/src/lib/pin.ts)
--       and wrote the digest straight into `parental_lock_pin_hash`. Those
--       rows cannot be verified by `verify_parental_pin` (pgcrypto has no
--       PBKDF2), which raises 22023 on them. They have to go.
--
--   (b) Nothing stopped the next client-side hash from being written. A CHECK
--       constraint now makes the column bcrypt-or-null, so the defect cannot
--       reappear even through the service-role client.
--
--   (c) THE ACTUAL LEAK. `authenticated` and `anon` hold table-level SELECT on
--       `households`, which implies SELECT on every column, which means any
--       household member — including the child the lock exists to restrict —
--       could read the hash straight out of PostgREST with the anon key that
--       ships in the browser bundle:
--
--           supabase.from('households').select('parental_lock_pin_hash')
--
--       and brute-force a 4-digit PIN offline in 10,000 guesses, with no RPC
--       call to throttle. Removing the hash from the server-rendered payload
--       (which this PR also does) fixes nothing while this path is open.
--
--   (d) `authenticated` also held column-level UPDATE on the hash (granted by
--       00030), so a member could overwrite the household PIN with one of
--       their own choosing WITHOUT knowing the current PIN — a complete
--       bypass, one PostgREST call, no brute force required.
--
-- Column-level privileges are checked before RLS and cannot be policy-
-- bypassed, so this is the right tool for (c) and (d) — the same reasoning and
-- the same REVOKE-then-GRANT shape 00030 used for `is_premium`.

-- ---------------------------------------------------------------------------
-- (a) Retire PINs hashed by the old client-side PBKDF2 path
-- ---------------------------------------------------------------------------
--
-- DECISION: force a reset rather than re-hash-on-next-verify.
--
-- Re-hash-on-verify would require verifying PBKDF2 first, and the server
-- cannot do that in the database (no PBKDF2 in pgcrypto). The only way to run
-- the old comparison is in JavaScript, which means reading the hash AND the
-- salt out of the row — i.e. keeping alive, in a server action, the exact
-- primitive whose exposure is the bug, plus a second PIN code path and a
-- second storage format, permanently, as a migration aid.
--
-- The live database holds zero households, so the compatibility window this
-- would buy is worth nothing today. A parent who had set a web PIN sees the
-- lock reported as disabled and re-sets it from Household Settings; the reset
-- is not silent, because `parental_lock_enabled` goes false and the settings
-- page renders "Parental lock is disabled" with a "Set PIN" button.
--
-- Fail-open on reset is deliberate and is the safe direction here: the lock
-- guards a family wall display, so a lock that silently refuses every PIN
-- would strand the parent out of their own calendar with no recovery path.
--
-- Scoped to non-bcrypt digests so this is a no-op against any row already
-- written by `set_parental_pin` — the mobile path is untouched.
UPDATE public.households
SET parental_lock_pin_hash = NULL,
    parental_lock_pin_salt = NULL
WHERE parental_lock_pin_hash IS NOT NULL
  AND left(parental_lock_pin_hash, 4) NOT IN ('$2a$', '$2b$', '$2y$');

-- `parental_lock_pin_salt` is dead under bcrypt, which carries its salt inside
-- the digest. It is NOT dropped: 00032's `set_parental_pin` body still assigns
-- `parental_lock_pin_salt = NULL`, and plpgsql resolves column references at
-- execution time, so dropping the column would make every mobile PIN change
-- fail with 42703. Blanked and documented instead.
UPDATE public.households
SET parental_lock_pin_salt = NULL
WHERE parental_lock_pin_salt IS NOT NULL;

COMMENT ON COLUMN public.households.parental_lock_pin_salt IS
  'DEPRECATED and always NULL (00037). Held the PBKDF2 salt for the old '
  'client-side web hash. bcrypt embeds its own salt, so nothing reads this. '
  'Retained only because public.set_parental_pin still assigns to it.';

-- ---------------------------------------------------------------------------
-- (b) The column is bcrypt-or-nothing from here on
-- ---------------------------------------------------------------------------
--
-- Matches what `extensions.crypt(pin, extensions.gen_salt('bf', 10))` emits:
-- a 4-char prefix, a 2-digit cost, then 22 chars of salt + 31 of digest in
-- bcrypt's alphabet. This is the backstop that (c) and (d) cannot provide:
-- the web writes households through the SERVICE-ROLE client, which holds every
-- column privilege, so grants alone would not stop a future
-- `.update({ parental_lock_pin_hash: clientComputedHash })` from a server
-- action. A CHECK binds service_role too.
ALTER TABLE public.households
  DROP CONSTRAINT IF EXISTS households_parental_lock_pin_hash_is_bcrypt;

ALTER TABLE public.households
  ADD CONSTRAINT households_parental_lock_pin_hash_is_bcrypt
  CHECK (
    parental_lock_pin_hash IS NULL
    OR parental_lock_pin_hash ~ '^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$'
  );

COMMENT ON COLUMN public.households.parental_lock_pin_hash IS
  'bcrypt digest of the parental-lock PIN, written ONLY by '
  'public.set_parental_pin. Enforced bcrypt-or-null by '
  'households_parental_lock_pin_hash_is_bcrypt (00037). SELECT and UPDATE are '
  'revoked from anon/authenticated at the column level, so the digest is not '
  'readable by any browser client and cannot be reset without the current PIN.';

-- ---------------------------------------------------------------------------
-- (c) + (d) Column-level privileges
-- ---------------------------------------------------------------------------
--
-- A column-level REVOKE is a NO-OP while the role still holds the table-level
-- privilege — Postgres treats a table grant as covering every column,
-- including ones added later. So each privilege has to be revoked at the table
-- level and re-granted column by column. Verified against the live catalogue:
-- `REVOKE SELECT (parental_lock_pin_hash) ... FROM authenticated` left
-- has_column_privilege() returning true, while the REVOKE-then-GRANT below
-- flipped it to false.
--
-- COLUMN LIST — enumerated from the live post-00035 catalogue, not from
-- migration text. households has exactly 13 columns: 00001 gave id, name,
-- timezone, location_zip, location_name, sleep_start, sleep_end,
-- parental_lock_pin_hash, settings, created_at, updated_at; 00011 added
-- parental_lock_pin_salt; 00029 added is_premium. The lists below are that set
-- minus the two PIN columns.
--
-- CONSEQUENCE FOR CALLERS: `select('*')` on households now fails for
-- authenticated with 42501, because Postgres expands `*` at parse time to
-- every column including the revoked ones. There was exactly one such caller,
-- apps/mobile/contexts/HouseholdContext.tsx, and this PR changes it to an
-- explicit column list. Everything else reads households either through the
-- service-role client (unaffected by grants) or with a named column list.
--
-- `anon` IS NAMED IN THE REVOKE AND ABSENT FROM THE GRANT, ON PURPOSE.
-- 00036(c) revoked SELECT and DELETE on this table from `anon` outright, having
-- verified that no pre-session surface reads households: device pairing runs
-- entirely through the service-role client, and invite preview/acceptance go
-- through SECURITY DEFINER functions granted TO authenticated. Re-granting
-- `anon` eleven columns here — which an earlier draft of this migration did,
-- and which was caught by replaying against 00036 rather than by the clean
-- textual merge — would have quietly restored exactly the read 00036 removed.
-- A column grant does not show up in `information_schema.role_table_grants`,
-- so it would not even have been visible in the ACL 00036's own assertion
-- inspects.
REVOKE SELECT ON TABLE public.households FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id,
  name,
  timezone,
  location_zip,
  location_name,
  sleep_start,
  sleep_end,
  settings,
  created_at,
  updated_at,
  is_premium
) ON TABLE public.households TO authenticated;

-- 00030 revoked table-level UPDATE and re-granted a column list that included
-- both PIN columns. Same list, minus those two, so the only writer left is
-- `set_parental_pin` — which is SECURITY DEFINER and therefore runs as the
-- table owner, unaffected by this revoke, and which requires
-- `is_household_admin` before it writes.
REVOKE UPDATE ON TABLE public.households FROM PUBLIC, anon, authenticated;

GRANT UPDATE (
  name,
  timezone,
  location_zip,
  location_name,
  sleep_start,
  sleep_end,
  settings,
  updated_at
) ON TABLE public.households TO authenticated;

-- INSERT is deliberately left exactly as 00030 set it, PIN columns included.
-- Supplying a PIN hash in an INSERT can only set the PIN on a household the
-- caller is creating from scratch, so it is not a bypass of anyone else's
-- lock; the CHECK above still forces bcrypt format. Narrowing it would be
-- churn with no security gain and a chance of breaking household creation.

COMMENT ON TABLE public.households IS
  'Household root. is_premium is billing-authoritative and service-role-write-only '
  '(00030). parental_lock_pin_hash/_salt are invisible to anon and authenticated '
  'at the column level and writable only via public.set_parental_pin (00037).';


-- ---------------------------------------------------------------------------
-- Assertions — the end state, re-read from the catalogue
-- ---------------------------------------------------------------------------
--
-- Same rationale as 00036's assertion block: these run as the migration role
-- and check catalogue contents, which is meaningful precisely because it does
-- not depend on RLS being enforced for the reading role. The behavioural
-- checks (SET ROLE authenticated, forged request.jwt.claims, the full
-- verify/throttle/set matrix) were run separately; see the PR body.
--
-- NOTE ON 00036's OWN ASSERTION. 00036 ends with
--     IF NOT has_table_privilege('authenticated', 'public.households', 'SELECT')
-- which passes when 00036 runs, because at that point `authenticated` still
-- holds table-level SELECT. This migration deliberately replaces that
-- table-level grant with a column-level one, after which
-- `has_table_privilege(...)` is FALSE and `has_any_column_privilege(...)` is
-- TRUE — verified against the live catalogue, not assumed. In numeric order
-- (00036 then 00037) that is fine and the intent of 00036(c) is preserved:
-- `authenticated` can still read a household, just not two columns of it.
-- But RE-RUNNING 00036 AFTER 00037 WILL FAIL THAT ASSERTION. It is a
-- forward-only migration chain, so that is correct behaviour rather than a
-- latent break; it is recorded here so the failure is self-explanatory if
-- anyone replays out of order.
DO $$
DECLARE
  v_anon_cols text;
BEGIN
  -- The PIN columns are unreadable and unwritable by both browser roles. This
  -- is the whole point of the migration.
  IF has_column_privilege('authenticated', 'public.households', 'parental_lock_pin_hash', 'SELECT')
     OR has_column_privilege('anon', 'public.households', 'parental_lock_pin_hash', 'SELECT') THEN
    RAISE EXCEPTION '00037: the parental PIN digest is still readable from PostgREST';
  END IF;

  IF has_column_privilege('authenticated', 'public.households', 'parental_lock_pin_hash', 'UPDATE')
     OR has_column_privilege('anon', 'public.households', 'parental_lock_pin_hash', 'UPDATE') THEN
    RAISE EXCEPTION '00037: the parental PIN digest is still directly writable — the reset bypass is open';
  END IF;

  -- 00036(c)'s invariant, restated at the column level, because a column grant
  -- is invisible to the table-grant view 00036 checks.
  SELECT string_agg(DISTINCT privilege_type, ',' ORDER BY privilege_type)
    INTO v_anon_cols
  FROM information_schema.column_privileges
  WHERE table_schema = 'public' AND table_name = 'households' AND grantee = 'anon'
    AND privilege_type IN ('SELECT', 'DELETE');

  IF v_anon_cols IS NOT NULL THEN
    RAISE EXCEPTION '00037: anon regained % on households columns, undoing 00036(c)', v_anon_cols;
  END IF;

  -- ...while authenticated must still be able to read a household at all.
  IF NOT has_any_column_privilege('authenticated', 'public.households', 'SELECT') THEN
    RAISE EXCEPTION '00037: authenticated cannot read households at all';
  END IF;

  IF NOT has_column_privilege('authenticated', 'public.households', 'name', 'SELECT') THEN
    RAISE EXCEPTION '00037: authenticated lost SELECT on households.name';
  END IF;

  IF NOT has_column_privilege('authenticated', 'public.households', 'settings', 'UPDATE') THEN
    RAISE EXCEPTION '00037: authenticated lost UPDATE on households.settings';
  END IF;

  RAISE NOTICE '00037: all assertions passed';
END
$$;
