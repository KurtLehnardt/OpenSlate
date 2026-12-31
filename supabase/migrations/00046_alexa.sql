-- Migration 00046: alexa_links and alexa_commands, for the Alexa skill
--
-- WHY THIS EXISTS
--
-- Alexa waits only a few seconds for an answer, and the iPad on the wall may be
-- off or show another app. So the app leaves a short copy of what can be asked
-- for (open groceries, dinner, chores), and takes what was said to Alexa when it
-- is open (issue 554, docs/specs/smart-home.md 10.5).
--
-- WHAT IS IN IT
--
-- alexa_links: one row for each Amazon account that opened the skill.
--   user_hash, token_hash, code_hash: HMAC-SHA256 with the server's key, never
--   the value. snapshot: AES-256-GCM with the server's key.
-- alexa_commands: what was said and has not reached the app yet, sealed the same
--   way. The app deletes each one when it has done it.
--
-- ACCESS: row level security is on and there is no policy, and anon and
-- authenticated have no grant either. Only the service role reads and writes, in
-- apps/web/src/lib/alexa.
--
-- COMPATIBILITY: new tables, nothing else changes. Without them the two routes
-- in apps/web/src/app/api/alexa answer with an error and the rest works.
--
-- Re-runnable.

CREATE TABLE IF NOT EXISTS public.alexa_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_hash text NOT NULL UNIQUE,
  token_hash text UNIQUE,
  code_hash text,
  code_expires_at timestamptz,
  code_tries integer NOT NULL DEFAULT 0,
  snapshot text,
  seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.alexa_commands (
  id uuid PRIMARY KEY,
  link_id uuid NOT NULL REFERENCES public.alexa_links(id) ON DELETE CASCADE,
  body text NOT NULL,
  said_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS alexa_commands_link_said_idx ON public.alexa_commands (link_id, said_at);

ALTER TABLE public.alexa_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alexa_commands ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.alexa_links FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.alexa_commands FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alexa_links TO service_role;
GRANT ALL ON public.alexa_commands TO service_role;

-- ROLLBACK (by hand):
--   DROP TABLE IF EXISTS public.alexa_commands;
--   DROP TABLE IF EXISTS public.alexa_links;
