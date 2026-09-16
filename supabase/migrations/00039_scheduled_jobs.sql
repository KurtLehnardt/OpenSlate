-- Migration 00039: the three cron schedules move out of Vercel and into Postgres
--
-- WHY THIS EXISTS
--
-- `vercel.json` declared three crons -- /api/cron/notifications at `* * * * *`,
-- /api/cron/task-digest at `*/5 * * * *` and /api/cron/calendar-sync at
-- `*/15 * * * *`. The account is on the Hobby plan, which allows at most one
-- invocation per day per cron, so Vercel rejected the *deployment itself*:
--
--   Error: Hobby accounts are limited to daily cron jobs. This cron expression
--   (* * * * *) would run more than once per day. Upgrade to the Pro plan...
--
-- That check runs before the build, so nothing shipped for 168 days. Removing
-- the `crons` blocks unblocks deploys; this migration is where the schedules
-- go instead. pg_cron does per-minute natively, so no cadence is degraded.
--
-- Note that those crons had never actually run even when deployments worked:
-- `lib/supabase/middleware.ts` redirected the cookie-less Vercel invocation to
-- /login until PR #20 added `/api/cron` to the public paths. Two independent
-- causes for the same dead feature; both are now closed.
--
-- HOW IT WORKS
--
--   pg_cron  -- the schedule. One row in cron.job per endpoint.
--   pg_net   -- the outbound HTTP GET, asynchronous, from a background worker.
--   vault    -- CRON_SECRET and the base URL, encrypted at rest, never in git.
--
--   cron.job --> public.cron_dispatch(job, path)
--                  reads vault -> net.http_get(url, Authorization: Bearer ...)
--                  logs the pg_net request id into public.cron_job_runs
--
--   cron.job --> public.cron_settle_runs()      [every 5 minutes]
--                  joins net._http_response back onto public.cron_job_runs,
--                  RAISEs WARNING on every non-2xx, prunes after 7 days
--
--   public.cron_job_health                       one row per job; read this
--
-- The route handlers are untouched. They still authenticate
-- `Authorization: Bearer $CRON_SECRET` with crypto.timingSafeEqual, which is
-- exactly the header pg_net sends.
--
-- IDEMPOTENT: CREATE EXTENSION IF NOT EXISTS, CREATE TABLE IF NOT EXISTS,
-- CREATE OR REPLACE FUNCTION/VIEW, and cron.schedule(), which upserts on
-- (jobname, username) -- cron.job carries a UNIQUE constraint on that pair and
-- pg_cron >= 1.4 turns a repeat schedule into an UPDATE rather than a second
-- row. Verified by re-running this file and re-checking cron.job.jobid.
--
-- REPLAYABLE WITHOUT THE EXTENSIONS: pg_cron and pg_net are Supabase-provided
-- and do not exist on a stock Postgres image. Every step that needs them is
-- guarded on pg_available_extensions / pg_extension / pg_namespace and degrades
-- to a WARNING, so `00001 -> 00039` still completes against a bare Postgres 17
-- container. The table, the functions and the view are always created; locally
-- the functions simply have nothing to call. plpgsql does not resolve
-- referenced objects at CREATE FUNCTION time, so the bodies compile with no
-- `net` or `vault` schema present.


-- ===========================================================================
-- (a) Extensions
-- ===========================================================================
-- pg_net is placed in `extensions` to match the Supabase convention, but its
-- objects live in the `net` schema either way -- the extension is not
-- relocatable and its script creates `net` itself. pg_cron installs into
-- pg_catalog and creates the `cron` schema; it only runs jobs in the database
-- named by `cron.database_name` (`postgres` on Supabase, where this runs).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net') THEN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
      EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions';
    ELSE
      EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_net';
    END IF;
  ELSE
    RAISE WARNING '00039: pg_net is not available on this server. The cron '
                  'dispatch functions are being created but cannot send HTTP. '
                  'Expected on a local replay; NOT expected on Supabase.';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron';
  ELSE
    RAISE WARNING '00039: pg_cron is not available on this server. No jobs will '
                  'be scheduled. Expected on a local replay; NOT expected on '
                  'Supabase.';
  END IF;
END
$$;


-- ===========================================================================
-- (b) A known pg_net exposure this migration CANNOT close
-- ===========================================================================
-- pg_net ships `GRANT ALL ... TO PUBLIC` on its two tables, and USAGE on schema
-- `net` to PUBLIC plus anon/authenticated explicitly:
--
--   net                    | {supabase_admin=UC/...,=U/...,anon=U/...,authenticated=U/...}
--   net.http_request_queue | {supabase_admin=arwdDxtm/...,=arwdDxtm/...}
--   net._http_response     | {supabase_admin=arwdDxtm/...,=arwdDxtm/...}
--
-- `net.http_request_queue` holds the *request* headers, so it transiently holds
-- `Authorization: Bearer $CRON_SECRET` between the http_get() call and the
-- background worker picking the row up -- the worker deletes each row as it
-- dispatches it, so this is a sub-second window in an UNLOGGED table.
-- `net._http_response` holds only response headers and bodies.
--
-- Both are owned by `supabase_admin`, and the migration role (`postgres`) is
-- neither the owner nor a member of it: `pg_has_role('postgres',
-- 'supabase_admin', 'USAGE')` is false. REVOKE issued as `postgres` therefore
-- emits `WARNING: no privileges could be revoked` and changes nothing --
-- confirmed against the live project. There is no way to close this from a
-- migration, from the Supabase SQL editor, or from any role a Supabase customer
-- can reach, so this migration does not pretend to.
--
-- It is not reachable today: PostgREST exposes only `public` and
-- `graphql_public`, `anon` has no direct database login, and nothing in
-- `public` selects from `net`. It becomes reachable if someone adds `net` to
-- the exposed schemas, or creates a `public` view over `net.*` without
-- `security_invoker`. Anyone doing either must rotate CRON_SECRET.
--
-- This is inherent to pg_net on Supabase and applies equally to Supabase's own
-- documented database-webhook pattern. It is the main security cost of this
-- approach relative to Vercel-native crons, and it is why the secret is read
-- from vault at dispatch time rather than baked into `cron.job.command`: that
-- column is plainly readable and would hold the secret permanently rather than
-- for milliseconds.


-- ===========================================================================
-- (c) The dispatch log
-- ===========================================================================
-- pg_net is fire-and-forget: http_get() returns a request id immediately and
-- the response lands in net._http_response later, keyed by that id and garbage
-- collected after net.ttl (6h by default). Nothing correlates a response with
-- the job that caused it, and nothing survives the TTL. A cron that silently
-- stops working is the exact bug this codebase keeps re-producing, so the
-- correlation and the durable record are built here rather than assumed.

CREATE TABLE IF NOT EXISTS public.cron_job_runs (
  -- pg_net's request id. PK, so a settle pass cannot double-record a run.
  request_id   bigint      PRIMARY KEY,
  job_name     text        NOT NULL,
  url          text        NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  -- NULL until cron_settle_runs() has matched a pg_net response (or given up).
  settled_at   timestamptz,
  status_code  integer,
  error_msg    text,
  -- First 500 chars of the body. The cron routes answer with small JSON
  -- ({"sent":0} / {"synced":0,...}) or a short error, so in practice this is
  -- the whole payload, and it is what makes a 500 diagnosable without a
  -- redeploy.
  response     text
);

COMMENT ON TABLE public.cron_job_runs IS
  'One row per pg_net dispatch from a pg_cron job. Written by '
  'public.cron_dispatch(), completed by public.cron_settle_runs(). '
  'Prefer public.cron_job_health for day-to-day checks.';

CREATE INDEX IF NOT EXISTS cron_job_runs_job_requested_idx
  ON public.cron_job_runs (job_name, requested_at DESC);

-- The settle pass reads exactly this predicate every 5 minutes.
CREATE INDEX IF NOT EXISTS cron_job_runs_unsettled_idx
  ON public.cron_job_runs (requested_at)
  WHERE settled_at IS NULL;

-- Service-role-only, the same shape as synced_calendar_tokens (00011) and
-- google_drive_connections (00030): RLS on with NO policies, plus revoked table
-- privileges. RLS alone would not be enough -- a table in `public` is a
-- PostgREST endpoint, and the URL column names the deployment. There is no
-- reason for a browser to see any of this.
ALTER TABLE public.cron_job_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cron_job_runs FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.cron_job_runs FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.cron_job_runs FROM authenticated';
  END IF;
END
$$;


-- ===========================================================================
-- (d) The dispatcher
-- ===========================================================================
-- Called by pg_cron, which runs each job as the role that scheduled it
-- (`postgres` here -- cron.job.username is CURRENT_USER at schedule time).
--
-- SECURITY INVOKER, deliberately. A SECURITY DEFINER function in `public` is
-- exposed by PostgREST as an RPC to anon unless EXECUTE is revoked (see the
-- deduct_stars story in 00030), and one that reads vault and then makes an
-- outbound request is the worst possible thing to leave callable. As an invoker
-- function it is inert for any role that cannot read vault.decrypted_secrets,
-- which anon and authenticated cannot -- has_table_privilege is false for both
-- on the live project. EXECUTE is revoked from them as well; neither guard is
-- load-bearing alone.

CREATE OR REPLACE FUNCTION public.cron_dispatch(p_job_name text, p_path text)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_base_url   text;
  v_secret     text;
  v_url        text;
  v_request_id bigint;
BEGIN
  SELECT decrypted_secret INTO v_base_url
    FROM vault.decrypted_secrets
   WHERE name = 'skylite_cron_base_url';

  SELECT decrypted_secret INTO v_secret
    FROM vault.decrypted_secrets
   WHERE name = 'skylite_cron_secret';

  -- Fail loudly rather than firing an unauthenticated request at an unknown
  -- host. pg_cron records the exception in cron.job_run_details with
  -- status = 'failed' and the message below, which is where an operator who
  -- skipped the vault setup will find out.
  IF v_base_url IS NULL OR btrim(v_base_url) = '' THEN
    RAISE EXCEPTION
      'cron_dispatch(%): vault secret "skylite_cron_base_url" is unset. See '
      'supabase/migrations/README.md, "Scheduled jobs (00039)".', p_job_name;
  END IF;

  IF v_secret IS NULL OR btrim(v_secret) = '' THEN
    RAISE EXCEPTION
      'cron_dispatch(%): vault secret "skylite_cron_secret" is unset. It must '
      'equal CRON_SECRET in the Vercel environment. See '
      'supabase/migrations/README.md, "Scheduled jobs (00039)".', p_job_name;
  END IF;

  v_url := rtrim(btrim(v_base_url), '/') || p_path;

  -- 30s: Vercel's function ceiling on Hobby is 60s, and a request still in
  -- flight when the next minute ticks would otherwise stack up on the
  -- per-minute job. pg_net records a timeout as a response row with error_msg
  -- set, so it surfaces through cron_job_health like any other failure rather
  -- than vanishing.
  SELECT net.http_get(
           url                  => v_url,
           headers              => jsonb_build_object(
                                     'Authorization', 'Bearer ' || v_secret,
                                     'User-Agent',    'pg_net/skylite-cron'),
           timeout_milliseconds => 30000
         )
    INTO v_request_id;

  INSERT INTO public.cron_job_runs (request_id, job_name, url)
  VALUES (v_request_id, p_job_name, v_url);

  RETURN v_request_id;
END;
$$;

COMMENT ON FUNCTION public.cron_dispatch(text, text) IS
  'Fires one authenticated GET at a /api/cron/* route via pg_net and records '
  'the request id. Called only by pg_cron. Not callable by anon/authenticated.';


-- ===========================================================================
-- (e) The settle pass -- this is the failure visibility
-- ===========================================================================
-- Runs every 5 minutes as its own pg_cron job. Three jobs:
--
--   1. Match pg_net responses onto dispatches and RAISE WARNING on each
--      failure. WARNING goes to the Postgres log -- Supabase Dashboard ->
--      Logs -> Postgres -- which is what an alert would be built on.
--   2. Close out dispatches pg_net never answered at all. That is what a
--      stopped pg_net background worker looks like, and it would otherwise be
--      indistinguishable from "no runs happened".
--   3. Prune. The per-minute job alone is 1440 rows/day.
--
-- "Failure" here is NOT just a non-2xx status, because the single most likely
-- way for these three crons to break is a 2xx that means nothing was done.
-- pg_net follows redirects, so the middleware bug PR #20 fixed -- a cookie-less
-- /api/cron request bounced to /login -- arrives here as
-- `200 text/html <!DOCTYPE html>...`. That is what the first live dispatch from
-- this migration actually returned against the stale production deployment.
-- A health check that only looked at the status code would have called it
-- green, which is precisely the bug class this table exists to catch. All three
-- routes answer `application/json`, so a 2xx with any other content-type is
-- recorded as a failure with the content-type named.

CREATE OR REPLACE FUNCTION public.cron_settle_runs()
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_settled integer := 0;
  r         record;
BEGIN
  -- (1) Attach responses. A row is a failure if status_code is missing or
  -- non-2xx, OR if error_msg ends up non-NULL -- which covers both pg_net's own
  -- transport errors and the "2xx that isn't JSON" case below.
  FOR r IN
    UPDATE public.cron_job_runs run
       SET status_code = resp.status_code,
           error_msg   =
             CASE
               WHEN resp.error_msg IS NOT NULL THEN resp.error_msg
               WHEN resp.status_code BETWEEN 200 AND 299
                    AND COALESCE(resp.content_type, '') NOT LIKE 'application/json%'
                 THEN 'HTTP ' || resp.status_code || ' but content-type is '
                      || COALESCE(resp.content_type, '(none)')
                      || ' -- these routes always answer application/json, so '
                      || 'this is a redirect or an edge/platform page, not a run'
               ELSE NULL
             END,
           response    = left(resp.content, 500),
           settled_at  = now()
      FROM net._http_response resp
     WHERE resp.id = run.request_id
       AND run.settled_at IS NULL
    RETURNING run.job_name, run.url, run.status_code, run.error_msg
  LOOP
    v_settled := v_settled + 1;
    IF r.status_code IS NULL
       OR r.status_code NOT BETWEEN 200 AND 299
       OR r.error_msg IS NOT NULL THEN
      RAISE WARNING 'skylite cron "%" failed: HTTP % on % -- %',
        r.job_name,
        COALESCE(r.status_code::text, 'none'),
        r.url,
        COALESCE(r.error_msg, 'no error message');
    END IF;
  END LOOP;

  -- (2) Give up on dispatches with no response after an hour. pg_net keeps
  -- responses for net.ttl (6h by default), so an hour is well inside the
  -- window: a missing row here means the request was never processed, not that
  -- the answer expired before we looked.
  FOR r IN
    UPDATE public.cron_job_runs run
       SET settled_at = now(),
           error_msg  = 'no pg_net response after 1h -- background worker '
                        'likely down (check net.check_worker_is_up())'
     WHERE run.settled_at IS NULL
       AND run.requested_at < now() - interval '1 hour'
    RETURNING run.job_name, run.url
  LOOP
    v_settled := v_settled + 1;
    RAISE WARNING 'skylite cron "%": no pg_net response for %', r.job_name, r.url;
  END LOOP;

  -- (3) Retain a week. Long enough to answer "when did this start failing?",
  -- short enough that the table stays trivial.
  DELETE FROM public.cron_job_runs
   WHERE settled_at IS NOT NULL
     AND requested_at < now() - interval '7 days';

  RETURN v_settled;
END;
$$;

COMMENT ON FUNCTION public.cron_settle_runs() IS
  'Completes public.cron_job_runs from net._http_response, WARNs on failures '
  'so they reach the Postgres log, and prunes rows after 7 days.';


-- ===========================================================================
-- (f) One place to look
-- ===========================================================================
--   SELECT * FROM public.cron_job_health;
--
-- Healthy: last_success_at within one cadence of now(), failures_24h = 0.
-- Broken, and how to tell which layer:
--   failures_24h climbing      -> the endpoint answered badly;
--                                 last_failure_detail says how
--   last_dispatch_at is stale  -> pg_cron is not firing at all; check
--                                 cron.job.active and cron.job_run_details
--                                 (a raised exception from cron_dispatch,
--                                 e.g. unset vault secrets, lands there)
--   in_flight stuck above 0    -> the pg_net worker is not draining the queue

-- One definition of "this run failed", shared by the view and the settle pass:
--   status_code IS NULL  OR  status_code NOT BETWEEN 200 AND 299
--   OR error_msg IS NOT NULL    <- transport error, or a 2xx that wasn't JSON
CREATE OR REPLACE VIEW public.cron_job_health
WITH (security_invoker = true) AS
WITH agg AS (
  SELECT
    job_name,
    count(*) FILTER (
      WHERE requested_at > now() - interval '24 hours'
    ) AS runs_24h,
    count(*) FILTER (
      WHERE requested_at > now() - interval '24 hours'
        AND settled_at IS NOT NULL
        AND (status_code IS NULL
             OR status_code NOT BETWEEN 200 AND 299
             OR error_msg IS NOT NULL)
    ) AS failures_24h,
    count(*) FILTER (WHERE settled_at IS NULL) AS in_flight,
    max(requested_at) AS last_dispatch_at,
    max(requested_at) FILTER (
      WHERE status_code BETWEEN 200 AND 299 AND error_msg IS NULL
    ) AS last_success_at,
    max(requested_at) FILTER (
      WHERE settled_at IS NOT NULL
        AND (status_code IS NULL
             OR status_code NOT BETWEEN 200 AND 299
             OR error_msg IS NOT NULL)
    ) AS last_failure_at
  FROM public.cron_job_runs
  GROUP BY job_name
)
SELECT agg.*, lf.last_failure_detail
FROM agg
LEFT JOIN LATERAL (
  SELECT COALESCE(
           x.error_msg,
           'HTTP ' || x.status_code || ': ' || COALESCE(x.response, '')
         ) AS last_failure_detail
    FROM public.cron_job_runs x
   WHERE x.job_name = agg.job_name
     AND x.settled_at IS NOT NULL
     AND (x.status_code IS NULL
          OR x.status_code NOT BETWEEN 200 AND 299
          OR x.error_msg IS NOT NULL)
   ORDER BY x.requested_at DESC
   LIMIT 1
) lf ON true;

-- security_invoker keeps the view from laundering cron_job_runs' RLS, but the
-- grants below are what actually stop a browser: a view in `public` is a
-- PostgREST endpoint regardless of what it selects from.
REVOKE ALL ON public.cron_job_health FROM PUBLIC;

-- EXECUTE defaults to PUBLIC on every new function. Both of these are
-- postgres-only.
REVOKE ALL ON FUNCTION public.cron_dispatch(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cron_settle_runs() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.cron_job_health FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.cron_dispatch(text, text) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.cron_settle_runs() FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public.cron_job_health FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.cron_dispatch(text, text) FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.cron_settle_runs() FROM authenticated';
  END IF;
END
$$;


-- ===========================================================================
-- (g) The schedules
-- ===========================================================================
-- The same three cadences vercel.json declared, plus the settle pass. Each
-- command carries only a job label and a path -- never the secret and never the
-- host, both of which are read from vault at run time. So cron.job.command is
-- safe to read, and the deployment URL can change without rescheduling
-- anything.

DO $$
DECLARE
  v_job record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE WARNING '00039: pg_cron is not installed; skipping job registration.';
    RETURN;
  END IF;

  FOR v_job IN
    SELECT * FROM (VALUES
      -- was vercel.json crons[0]
      ('skylite-notifications', '* * * * *',
       $q$SELECT public.cron_dispatch('notifications', '/api/cron/notifications')$q$),
      -- was vercel.json crons[1]
      ('skylite-task-digest', '*/5 * * * *',
       $q$SELECT public.cron_dispatch('task-digest', '/api/cron/task-digest')$q$),
      -- was vercel.json crons[2]
      ('skylite-calendar-sync', '*/15 * * * *',
       $q$SELECT public.cron_dispatch('calendar-sync', '/api/cron/calendar-sync')$q$),
      -- new: what makes the three above observable
      ('skylite-cron-settle', '*/5 * * * *',
       $q$SELECT public.cron_settle_runs()$q$)
    ) AS t(jobname, schedule, command)
  LOOP
    -- Upserts on (jobname, username). Re-running this file updates the rows in
    -- place -- same jobid, new schedule/command -- it does not add duplicates.
    PERFORM cron.schedule(v_job.jobname, v_job.schedule, v_job.command);
  END LOOP;
END
$$;


-- ===========================================================================
-- (h) Assertions
-- ===========================================================================
-- Checks only, no changes. These fail the migration rather than leaving a
-- half-configured scheduler that looks fine from the outside.

DO $$
DECLARE
  v_count integer;
  v_bad   text;
BEGIN
  -- The four jobs, at the cadences vercel.json used to declare.
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    SELECT count(*) INTO v_count
      FROM cron.job
     WHERE jobname IN ('skylite-notifications', 'skylite-task-digest',
                       'skylite-calendar-sync', 'skylite-cron-settle');
    IF v_count <> 4 THEN
      RAISE EXCEPTION '00039: expected 4 skylite cron jobs, found %', v_count;
    END IF;

    SELECT string_agg(jobname || ' = ' || schedule, ', ') INTO v_bad
      FROM cron.job
     WHERE (jobname = 'skylite-notifications' AND schedule <> '* * * * *')
        OR (jobname = 'skylite-task-digest'   AND schedule <> '*/5 * * * *')
        OR (jobname = 'skylite-calendar-sync' AND schedule <> '*/15 * * * *')
        OR (jobname = 'skylite-cron-settle'   AND schedule <> '*/5 * * * *');
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION '00039: wrong cadence registered: %', v_bad;
    END IF;

    SELECT string_agg(jobname, ', ') INTO v_bad
      FROM cron.job
     WHERE jobname LIKE 'skylite-%' AND NOT active;
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION '00039: jobs registered but inactive: %', v_bad;
    END IF;
  END IF;

  -- Nothing browser-reachable may touch the run log, the health view or either
  -- function. cron_dispatch in particular reads vault and then makes an
  -- outbound request; EXECUTE on it is EXECUTE on an SSRF primitive.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    IF has_table_privilege('anon', 'public.cron_job_runs', 'SELECT')
       OR has_table_privilege('authenticated', 'public.cron_job_runs', 'SELECT')
       OR has_table_privilege('anon', 'public.cron_job_health', 'SELECT')
       OR has_table_privilege('authenticated', 'public.cron_job_health', 'SELECT')
       OR has_function_privilege('anon', 'public.cron_dispatch(text, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.cron_dispatch(text, text)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.cron_settle_runs()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.cron_settle_runs()', 'EXECUTE')
    THEN
      RAISE EXCEPTION '00039: anon/authenticated can still reach the cron objects';
    END IF;
  END IF;

  -- Not fatal: the jobs are registered and correct, they just cannot do
  -- anything until the operator loads the two vault secrets. Said once, here,
  -- rather than discovered as 1440 failed runs tomorrow.
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'vault') THEN
    SELECT count(DISTINCT name) INTO v_count
      FROM vault.decrypted_secrets
     WHERE name IN ('skylite_cron_secret', 'skylite_cron_base_url');
    IF v_count <> 2 THEN
      RAISE WARNING '00039: vault secrets "skylite_cron_secret" and/or '
                    '"skylite_cron_base_url" are not set. The jobs are '
                    'scheduled but every run will fail until both exist. See '
                    'supabase/migrations/README.md, "Scheduled jobs (00039)".';
    END IF;
  END IF;
END
$$;
