# Supabase disk I/O runbook

This runbook applies the disk I/O changes in migrations `00040`–`00043` and the
matching web app changes to the production Supabase project. It also lists the
read-only checks to run before and after each step, the results to expect, and how
to roll each change back.

None of this has been run against a database. The migrations and the queries in
this document were reviewed by reading, not executed, because there was no database
access when they were written. If a check query errors, the most likely cause is a
column-name difference in a catalog view, and the fix is usually small.

## What changes

| Item | Change | Where |
| --- | --- | --- |
| A | Delete `cron.job_run_details` rows older than 7 days, and schedule `skylite-purge-cron-history` daily at 03:17 UTC to keep it that way | `00040_purge_cron_history.sql` |
| B | Partial index `idx_events_reminder_start ON public.events (start_time) WHERE reminder_minutes IS NOT NULL`, matching the notifications cron query | `00041_events_reminder_index.sql` |
| C | Drop `idx_recipes_household_id`, but only if it is identical to `idx_recipes_household` | `00042_drop_duplicate_recipes_index.sql` |
| D | Stop token columns reaching the browser. Remove the unused `getGroceryConnection` server action, which returned encrypted OAuth tokens; stop the devices page and `getDevices` sending each wall display's `device_token` to the browser; narrow other `select('*')` reads on token tables; and revoke SELECT on the encrypted Walmart/Kroger token columns from `anon` and `authenticated` | web app, two Edge Functions, `00044_walmart_token_columns.sql` |
| E | Run `skylite-notifications` every 5 minutes instead of every minute. The route opens each reminder window 6 minutes before the stated reminder time, so no reminder is late or skipped, and writes a receipt only after a push actually went out | `00043_notifications_cadence.sql` and `apps/web/src/lib/reminder-window.ts` |

## Before you start

1. **Confirm a recent backup.** Supabase keeps daily backups on paid plans (Pro and
   above); the free plan has none. Open Dashboard, then Database, then Backups, and
   confirm a backup from the last 24 hours exists. If it does not, or you are on the
   free plan, take a manual one first, for example with `supabase db dump` or
   `pg_dump` from a machine that holds the connection string. Do not paste the
   connection string or the database password into any shared document.
2. **Pick a quiet period.** Steps 3 to 5 take short locks or cause a burst of I/O.
   Late night in the household time zones is best.
3. **Do not reset `pg_stat_statements`** at any point. The before and after
   comparison depends on it, and see the security note below.
4. **Run one statement at a time in the SQL editor.** The editor runs a multi-statement
   paste as one implicit transaction, and `CREATE INDEX CONCURRENTLY` and
   `DROP INDEX CONCURRENTLY` fail inside a transaction.

### Security note: the SCRAM verifier in `pg_stat_statements`

A platform-maintenance statement captured in `pg_stat_statements` contained a SCRAM
password verifier for a role that Supabase manages. **Contact Supabase Support about
it.** Do not copy the statement text into the ticket or anywhere else; describe it
instead (for example "a role-maintenance statement in `pg_stat_statements` contains a
SCRAM-SHA-256 verifier"). Do not reset `pg_stat_statements` and do not alter that
role yourself. Every query in this runbook that returns query text replaces
credential-bearing statements with a placeholder. When you share query output with
anyone, share only those redacted columns.

## Order of steps

The query numbers (Q0–Q13) refer to the appendix at the end of this document.

### Step 1. Capture the baseline (read-only)

Run and export as CSV: Q0, Q1, Q2, Q3, Q5, Q6, Q8, Q9, Q13, and the `EXPLAIN (ANALYZE,
BUFFERS)` of the notifications query at the end of the appendix. Also note the
Dashboard disk I/O charts (IOPS, throughput, and the Disk I/O budget on smaller
compute sizes) for the last 24 hours.

Expected, if the audit's leads are right:

- Q9: `cron.job_run_details` is large (hundreds of thousands of rows or more) and
  `cron.job` lists four `skylite-*` jobs, with `skylite-notifications` at `* * * * *`.
- Q5: `public.events` has a `seq_scan` count close to the number of minutes since the
  stats reset.
- The `EXPLAIN` shows `Seq Scan on events`.

Write down the `cron.job_run_details` row estimate from Q9. Step 3 depends on it.

### Step 2. Deploy the web app

Merge the PR and let the production deployment finish. This ships D and the route
change that E depends on. Check that `/api/cron/notifications` still answers:
`SELECT * FROM public.cron_job_health;` should show a fresh `last_success_at` for
`notifications` within a few minutes of the deploy.

Deploy the app before step 6. The cadence change alone would leave 5-minute
reminders with no room for dispatch latency; the route change widens those windows.

### Step 3. A: purge the cron history

If the Q9 estimate for `cron.job_run_details` is above about 100,000 rows, purge it in
batches by hand first, so the migration does not do one large delete in a single
transaction. Run this statement on its own, and repeat it until it reports
`0 rows affected`:

```sql
delete from cron.job_run_details
where runid = any(array(
  select runid from cron.job_run_details
  where coalesce(end_time, start_time) < now() - interval '7 days'
  order by runid
  limit 20000
));
```

This batch only removes rows that have a start or end time. `00040` also purges
rows stuck with neither time (a run that never left `starting`) once a newer run
that started within the last 7 days exists; see the migration header for the rule.

`runid = any(array(...))` makes the planner collect the batch of ids first and then
delete them through the primary key on `runid`. The `in (subquery)` form can be
planned as a join that scans the whole table again on every batch.

Then apply `supabase/migrations/00040_purge_cron_history.sql` (paste the whole file
into the SQL editor, or run it with `psql -v ON_ERROR_STOP=1 -f`).

Expected: a `NOTICE` reporting how many rows it purged (zero or close to zero if you
ran the batches), and no error. Afterwards:

```sql
select jobname, schedule, active from cron.job order by jobid;
select min(start_time), count(*) from cron.job_run_details;
```

`skylite-purge-cron-history` appears with schedule `17 3 * * *` and `active = true`,
and the oldest `start_time` is no more than 7 days ago. The table's disk size does
not shrink right away: autovacuum makes the space reusable, and the table stops
growing. That is the goal.

### Step 4. B: build the reminder index without locking `events`

Run this statement on its own:

```sql
create index concurrently if not exists idx_events_reminder_start
  on public.events (start_time)
  where reminder_minutes is not null;
```

Check that it is valid:

```sql
select indexrelid::regclass, indisvalid, pg_get_indexdef(indexrelid)
from pg_index
where indexrelid = to_regclass('public.idx_events_reminder_start');
```

Expected: one row, `indisvalid = true`, definition ending in
`USING btree (start_time) WHERE (reminder_minutes IS NOT NULL)`. If `indisvalid` is
false, the concurrent build failed part-way. Run
`drop index concurrently public.idx_events_reminder_start;` and build it again.

Then apply `00041_events_reminder_index.sql`. Expected: a `NOTICE` that
`idx_events_reminder_start` already exists, and the assertions pass. The migration
checks for the index with `to_regclass` before creating anything, so when the index
exists it takes no lock on `events` at all. (A plain `CREATE INDEX IF NOT EXISTS`
would still take a SHARE lock on `events` before deciding to skip, blocking writes
while it waits.) If you skipped the manual build, the migration builds the index
itself without `CONCURRENTLY`, blocking writes to `events` for the length of the
build, and gives up after a 5-second `lock_timeout` if it cannot get the lock.

Re-run the `EXPLAIN (ANALYZE, BUFFERS)` from the appendix. Expected: an `Index Scan`
or `Bitmap Index Scan` on `idx_events_reminder_start` instead of `Seq Scan on events`,
and far fewer buffers on a table of any real size. On a very small `events` table the
planner may still prefer a sequential scan; that is fine and changes once the table
grows.

### Step 5. C: drop the duplicate recipes index

Run Q7. Drop only if every `same_*` column is true, `both_valid` is true, and
`backs_a_constraint` is false. If Q7 returns no rows, one of the two indexes does not
exist and there is nothing to drop. If any check fails, skip this step and leave both
indexes alone.

If Q7 passes, run this statement on its own:

```sql
drop index concurrently if exists public.idx_recipes_household_id;
```

Then apply `00042_drop_duplicate_recipes_index.sql`. Expected: a `NOTICE` that it
skipped because `idx_recipes_household_id` is missing. If you skipped the manual drop
because Q7 failed, the migration repeats the comparison itself and also skips with a
`NOTICE` naming the difference. It never drops an index that is not identical.
If it does drop the index (because you skipped the manual drop and Q7 passed), it
uses a plain `DROP INDEX`, which locks `recipes` briefly, with a 5-second
`lock_timeout` so it fails rather than queue behind a long transaction.

Afterwards, Q8 filtered to `recipes` shows `idx_recipes_household` and no
`idx_recipes_household_id`.

### Step 5b. D: revoke the grocery token columns from PostgREST

Any time after step 1; it does not depend on the app deploy, because no client reads
these columns. Apply `00044_walmart_token_columns.sql`. Expected: `NOTICE: 00044: all
assertions passed`. Then check:

```sql
select has_column_privilege('authenticated', 'public.walmart_connections', 'oauth_token', 'SELECT')         as auth_token,
       has_column_privilege('authenticated', 'public.walmart_connections', 'oauth_refresh_token', 'SELECT') as auth_refresh,
       has_column_privilege('anon',          'public.walmart_connections', 'oauth_token', 'SELECT')         as anon_token,
       has_column_privilege('authenticated', 'public.walmart_connections', 'is_active', 'SELECT')           as auth_is_active;
```

Expected: `false`, `false`, `false`, `true`. Grocery connect, preview and export in
the web app keep working, because they use the service-role client.

The Edge Functions `kroger-proxy` and `send-push` also had their `select('*')`
narrowed. Redeploy them (`supabase functions deploy kroger-proxy send-push`) if you
deploy Edge Functions from this repository; nothing breaks if you do not.

### Step 6. E: slow the notifications cron to every 5 minutes

Only after step 2 is live. Apply `00043_notifications_cadence.sql`. Expected: no
error. Then:

```sql
select jobname, schedule, active from cron.job where jobname = 'skylite-notifications';
```

Expected: `*/5 * * * *`, `active = true`. Within 10 minutes,
`select * from public.cron_job_health;` shows a new `last_success_at` for
`notifications`.

Why no reminder is late, skipped or sent twice: the route sends a reminder on any run
inside its window, and `sent_notifications` (unique on event, member and type) stops
a later run from sending it again. The window opens 6 minutes (one cadence plus one
minute for dispatch latency) before the stated reminder time and closes when the
event starts, so the first run in it always lands at or before the stated time. A
reminder of m minutes arrives between m and m + 6 minutes before the event: never
late, at most about 6 minutes early. The push text states the real time left.

What else changes:

- A receipt is written only after a push actually went out (or the member has no
  push subscriptions). A failed send leaves no receipt, so the next run retries it.
  A window holds about (m + 6) / 5 runs, so there are fewer retries than the m runs
  the every-minute schedule gave.
- An event created, or given a reminder, after its window has opened is sent on the
  next run, up to 5 minutes later than its stated time. An event created less than
  about 5 minutes before its start may start before any run sees it, and then gets
  no reminder.

### Step 7. Verify after 24 hours (read-only)

Run Q0, Q1, Q2, Q3, Q5, Q6 and Q9 again and compare them with step 1. Also compare the
Dashboard disk I/O charts.

Expected:

- Q9: `cron.job` lists five `skylite-*` jobs (the four from 00039 plus
  `skylite-purge-cron-history`); `cron.job_run_details` holds at most 7 days of rows.
- `public.cron_job_health`: `notifications` shows about 288 `runs_24h` (down from
  about 1,440) and `failures_24h = 0`; the other jobs are unchanged.
- Q5: `public.events` `seq_scan` grows far more slowly, and `idx_scan` grows instead.
- Q1: the events reminder query has a much lower `blks_per_call`.
- Q2 and Q6: less write activity and WAL attributable to `cron.*`, `net.*` and
  `cron_job_runs`.

If the Disk I/O charts do not improve, the cause is elsewhere. Go back to Q6: it
shows whether autovacuum, the checkpointer or client queries dominate.

## Rollback

| Item | Rollback |
| --- | --- |
| A, purge | None needed. The deleted rows were run history only, and `public.cron_job_runs` keeps its own 7 days of dispatch records for `cron_job_health`. |
| A, daily job | `select cron.unschedule(jobid) from cron.job where jobname = 'skylite-purge-cron-history';` (unschedules only if the lookup finds it) |
| B | `drop index concurrently if exists public.idx_events_reminder_start;` (run on its own) |
| C | `create index concurrently if not exists idx_recipes_household_id on public.recipes (household_id);` (run on its own; only needed if something relied on that exact name) |
| D, app | Revert the PR's web commits and redeploy. |
| D, `00044` | `grant select on table public.walmart_connections to authenticated;` restores the table-level grant. The column grants from `00044` then become redundant and can stay. |
| E | `select cron.schedule('skylite-notifications', '* * * * *', $q$SELECT public.cron_dispatch('notifications', '/api/cron/notifications')$q$) where exists (select 1 from cron.job where jobname = 'skylite-notifications');` The route change is safe at either cadence (at every minute, reminders simply arrive up to 6 minutes early), so it does not need reverting. |

## Things that can undo these changes

- Re-running `00039` resets `skylite-notifications` to every minute. Re-run `00043`
  after it.
- Re-running `00024` recreates `idx_recipes_household_id`. Re-run `00042` after it.
- There is no migration-tracking table (Q13), so nothing stops either re-run.

## Appendix: read-only queries Q0–Q13

All of these are SELECT-only. Run them one at a time. None of them reset statistics
or change anything. The redaction expression is repeated in each query that returns
query text, so no query exposes raw text.

### Q0. Scope of the statistics

```sql
select current_database() as db,
       version(),
       now() as captured_at,
       pg_postmaster_start_time() as server_started,
       (select stats_reset from pg_stat_statements_info) as pgss_reset,
       (select dealloc from pg_stat_statements_info) as pgss_evictions,
       current_setting('pg_stat_statements.max', true) as pgss_max,
       current_setting('pg_stat_statements.track', true) as pgss_track,
       current_setting('track_io_timing', true) as track_io_timing,
       d.stats_reset as db_stats_reset,
       d.blks_read, d.blks_hit,
       round(100.0 * d.blks_hit / nullif(d.blks_hit + d.blks_read, 0), 2) as cache_hit_pct,
       pg_size_pretty(d.temp_bytes) as temp_written,
       d.xact_commit, d.xact_rollback
from pg_stat_database d
where d.datname = current_database();
```

How to read it: `pgss_reset` is the start of the statement window. Compare it with the saturation window. A non-zero `pgss_evictions` means some statements were evicted, so the ranking is incomplete. A `cache_hit_pct` well below 99 means the working set does not fit in memory, which makes buffer misses a real read source. A large `temp_written` points to sorts or hashes that spill to disk.

### Q1. Statements ranked by shared blocks read (redacted)

```sql
select s.queryid,
       r.rolname,
       s.calls,
       s.rows,
       s.shared_blks_read,
       pg_size_pretty(s.shared_blks_read * current_setting('block_size')::bigint) as read_size,
       s.shared_blks_hit,
       s.shared_blks_dirtied,
       s.shared_blks_written,
       s.temp_blks_read + s.temp_blks_written as temp_blks,
       pg_size_pretty(s.wal_bytes::bigint) as wal,
       round(s.total_exec_time::numeric, 1) as total_ms,
       round((s.shared_blks_read + s.shared_blks_hit)::numeric / nullif(s.calls, 0), 1) as blks_per_call,
       case
         when s.query ~* '(password|scram-sha-256|md5[0-9a-f]{32}|\m(create|alter)\s+(role|user)\M|vault\.|decrypted_secret|bearer\s)'
           then '<<redacted: credential-bearing statement>>'
         else left(
           regexp_replace(
             regexp_replace(
               regexp_replace(
                 regexp_replace(s.query, '''(?:[^'']|'''')*''', '''<lit>''', 'g'),
               'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*', '<jwt>', 'g'),
             '[A-Za-z0-9+/_=-]{32,}', '<token>', 'g'),
           '\s+', ' ', 'g'),
         300)
       end as query_redacted
from pg_stat_statements s
join pg_database d on d.oid = s.dbid and d.datname = current_database()
left join pg_roles r on r.oid = s.userid
order by s.shared_blks_read desc
limit 25;
```

How to read it: `rolname` shows where each statement came from. `service_role`, `authenticated` and `anon` mean PostgREST (the app). `supabase_auth_admin` means Auth. `postgres` and `supabase_admin` mean the dashboard, Studio, migrations, or pg_cron jobs. A `blks_per_call` value in the thousands means a sequential scan or a poorly selective index. A high `shared_blks_hit` with a low `shared_blks_read` means the statement is CPU and cache work, not disk work. Look in particular for the notifications cron query on `events` (text containing `"public"."events"` and `reminder_minutes`), and check its `calls` and `blks_per_call`.

### Q2. Statements ranked by write cost (redacted)

Use the same SELECT list as Q1, and replace the ORDER BY line with:

```sql
order by s.shared_blks_dirtied + s.shared_blks_written desc, s.wal_bytes desc
limit 25;
```

How to read it: `shared_blks_dirtied` and `wal` are the best per-statement measures of how much a statement causes to be written, because the checkpointer does most of the actual writing later. Expect `cron.job_run_details`, `cron_job_runs`, the `net.*` inserts, and `sent_notifications` inserts to appear here if the cron lead is right.

### Q3. Totals by executing role

```sql
select r.rolname,
       sum(s.calls) as calls,
       sum(s.shared_blks_read) as blks_read,
       sum(s.shared_blks_hit) as blks_hit,
       sum(s.shared_blks_dirtied) as blks_dirtied,
       sum(s.shared_blks_written) as blks_written,
       pg_size_pretty(sum(s.wal_bytes)::bigint) as wal
from pg_stat_statements s
join pg_database d on d.oid = s.dbid and d.datname = current_database()
left join pg_roles r on r.oid = s.userid
group by r.rolname
order by sum(s.shared_blks_read) + sum(s.shared_blks_dirtied) desc;
```

How to read it: this splits the workload into app, Auth, dashboard, and cron. If `postgres` dominates and is not driven by dashboard use, look at pg_cron.

### Q4. Statements that spill to temporary files (redacted)

Use the same SELECT list as Q1, with `where s.temp_blks_written > 0` before the ORDER BY, and order by `s.temp_blks_written desc`. Temporary-file I/O is real disk I/O that `shared_blks_*` does not show.

### Q5. Tables ranked by block reads, with scan and write activity

```sql
select io.schemaname, io.relname,
       io.heap_blks_read, io.heap_blks_hit,
       io.idx_blks_read, io.toast_blks_read,
       st.seq_scan, st.seq_tup_read, st.idx_scan,
       st.n_tup_ins, st.n_tup_upd, st.n_tup_hot_upd, st.n_tup_del,
       st.n_live_tup, st.n_dead_tup,
       st.last_autovacuum, st.autovacuum_count, st.autoanalyze_count,
       pg_size_pretty(pg_total_relation_size(io.relid)) as total_size
from pg_statio_all_tables io
join pg_stat_all_tables st on st.relid = io.relid
where io.schemaname in ('public','auth','cron','net','storage','realtime','vault','supabase_functions')
order by coalesce(io.heap_blks_read,0) + coalesce(io.idx_blks_read,0) + coalesce(io.toast_blks_read,0) desc
limit 30;
```

How to read it: if `public.events` shows a `seq_scan` count close to the number of minutes since the stats reset, with large `seq_tup_read`, the notifications cron is scanning it every minute. A large `n_dead_tup` together with a high `autovacuum_count` on `cron.job_run_details`, `net._http_response` or `public.cron_job_runs` confirms steady churn from background writes.

### Q6. Where the I/O comes from: background work compared with queries (PostgreSQL 16 and later)

```sql
select backend_type, object, context,
       reads, writes, extends, hits, evictions, fsyncs, stats_reset
from pg_stat_io
where coalesce(reads,0) + coalesce(writes,0) + coalesce(extends,0) > 0
order by coalesce(reads,0) + coalesce(writes,0) + coalesce(extends,0) desc;

select * from pg_stat_wal;
select * from pg_stat_checkpointer;
```

How to read it: this is the only view that attributes I/O by process type. If `autovacuum worker`, `checkpointer` or `background writer` dominate `writes`, the write I/O is maintenance of churning tables, not any one query. If `client backend` dominates `reads`, then queries are the readers, and Q1 and Q5 identify them. Large `pg_stat_wal.wal_bytes` relative to the time since `stats_reset` gives the WAL write rate. A high `num_requested` compared with `num_timed` in `pg_stat_checkpointer` means checkpoints are being forced by WAL volume.

### Q7. Are the two recipes indexes truly identical?

```sql
select a.indexrelid::regclass as idx_a,
       b.indexrelid::regclass as idx_b,
       pg_get_indexdef(a.indexrelid) as def_a,
       pg_get_indexdef(b.indexrelid) as def_b,
       a.indkey::text      = b.indkey::text      as same_columns,
       a.indclass::text    = b.indclass::text    as same_opclass,
       a.indcollation::text= b.indcollation::text as same_collation,
       a.indoption::text   = b.indoption::text   as same_options,
       coalesce(pg_get_expr(a.indexprs, a.indrelid),'') = coalesce(pg_get_expr(b.indexprs, b.indrelid),'') as same_exprs,
       coalesce(pg_get_expr(a.indpred,  a.indrelid),'') = coalesce(pg_get_expr(b.indpred,  b.indrelid),'') as same_predicate,
       ca.relam = cb.relam as same_access_method,
       a.indisunique = b.indisunique as same_uniqueness,
       a.indisvalid and b.indisvalid as both_valid,
       exists (select 1 from pg_constraint c where c.conindid in (a.indexrelid, b.indexrelid)) as backs_a_constraint
from pg_index a
join pg_index b on b.indexrelid = to_regclass('public.idx_recipes_household_id')
join pg_class ca on ca.oid = a.indexrelid
join pg_class cb on cb.oid = b.indexrelid
where a.indexrelid = to_regclass('public.idx_recipes_household');
```

How to read it: dropping one is safe only if every `same_*` column is true, `both_valid` is true, and `backs_a_constraint` is false. If the query returns no rows, one of the two indexes does not exist and nothing needs to be done.

### Q8. Index sizes and usage (recipes, then the whole public schema)

```sql
select s.relname, s.indexrelname,
       s.idx_scan, s.last_idx_scan, s.idx_tup_read, s.idx_tup_fetch,
       io.idx_blks_read, io.idx_blks_hit,
       pg_size_pretty(pg_relation_size(s.indexrelid)) as index_size,
       i.indisunique, i.indisprimary,
       exists (select 1 from pg_constraint c where c.conindid = s.indexrelid) as backs_constraint
from pg_stat_user_indexes s
join pg_statio_user_indexes io on io.indexrelid = s.indexrelid
join pg_index i on i.indexrelid = s.indexrelid
where s.schemaname = 'public'
  -- and s.relname = 'recipes'      -- uncomment to look at recipes only
order by s.idx_scan asc, pg_relation_size(s.indexrelid) desc;
```

Identical duplicates across all schemas you own:

```sql
select pg_size_pretty(sum(pg_relation_size(idx))::bigint) as total_size,
       array_agg(idx) as duplicate_indexes
from (
  select i.indexrelid::regclass as idx,
         concat_ws(E'\n', i.indrelid::text, c.relam::text, i.indclass::text, i.indkey::text,
                   i.indcollation::text, i.indoption::text, i.indisunique::text,
                   coalesce(i.indexprs::text,''), coalesce(i.indpred::text,'')) as k
  from pg_index i
  join pg_class c on c.oid = i.indexrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
) t
group by k
having count(*) > 1
order by sum(pg_relation_size(idx)) desc;
```

Indexes whose columns are a leading prefix of another index on the same table (these are candidates, not proven duplicates):

```sql
select a.indrelid::regclass as tbl,
       a.indexrelid::regclass as shorter_idx,
       b.indexrelid::regclass as covering_idx,
       pg_get_indexdef(a.indexrelid) as shorter_def,
       pg_get_indexdef(b.indexrelid) as covering_def
from pg_index a
join pg_index b on b.indrelid = a.indrelid and b.indexrelid <> a.indexrelid
join pg_class c on c.oid = a.indrelid
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
where not a.indisunique
  and a.indpred is null and b.indpred is null
  and a.indexprs is null and b.indexprs is null
  and (b.indkey::text like a.indkey::text || ' %');
```

How to read it: `idx_scan = 0` means no scans since the stats reset shown in Q0. Treat this as evidence only if the reset is weeks old and the period covers every workload, including monthly jobs. Indexes that back primary keys, unique constraints or exclusion constraints must not be dropped. Write cost grows with the number of indexes on a table, so a frequently written table with many unused indexes is where pruning helps most.

### Q9. pg_cron and pg_net footprint

```sql
select 'cron.job_run_details' as rel,
       (select reltuples::bigint from pg_class where oid = to_regclass('cron.job_run_details')) as est_rows,
       pg_size_pretty(pg_total_relation_size(to_regclass('cron.job_run_details'))) as size
union all
select 'net._http_response',
       (select reltuples::bigint from pg_class where oid = to_regclass('net._http_response')),
       pg_size_pretty(pg_total_relation_size(to_regclass('net._http_response')))
union all
select 'net.http_request_queue',
       (select reltuples::bigint from pg_class where oid = to_regclass('net.http_request_queue')),
       pg_size_pretty(pg_total_relation_size(to_regclass('net.http_request_queue')))
union all
select 'public.cron_job_runs',
       (select reltuples::bigint from pg_class where oid = to_regclass('public.cron_job_runs')),
       pg_size_pretty(pg_total_relation_size(to_regclass('public.cron_job_runs')))
union all
select 'public.sent_notifications',
       (select reltuples::bigint from pg_class where oid = to_regclass('public.sent_notifications')),
       pg_size_pretty(pg_total_relation_size(to_regclass('public.sent_notifications')));

select jobid, jobname, schedule, active from cron.job order by jobid;
select * from public.cron_job_health;
```

How to read it: these queries use the planner's row estimates (`reltuples`), so they do not scan large tables. A `cron.job_run_details` table with hundreds of thousands or millions of rows, or hundreds of MB, confirms the purge gap. Before `00040` there should be four `skylite-*` jobs, and after it five (`skylite-purge-cron-history` is the fifth). Any other job is an extra source of work that should be explained. `cron.job.command` is deliberately not selected, because job commands can contain secrets.

### Q10. Auth table sizes (estimates only, no scans)

```sql
select c.oid::regclass as rel, c.reltuples::bigint as est_rows,
       pg_size_pretty(pg_total_relation_size(c.oid)) as size
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'auth' and c.relkind = 'r'
order by pg_total_relation_size(c.oid) desc
limit 10;
```

### Q11. Unindexed foreign keys, weighted by actual parent deletes and updates

```sql
select c.conrelid::regclass as child_table,
       a.attname as fk_column,
       c.confrelid::regclass as parent_table,
       pg_size_pretty(pg_total_relation_size(c.conrelid)) as child_size,
       cs.n_live_tup as child_rows,
       ps.n_tup_del as parent_deletes,
       ps.n_tup_upd as parent_updates
from pg_constraint c
join pg_namespace n on n.oid = c.connamespace and n.nspname = 'public'
join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
left join pg_stat_user_tables cs on cs.relid = c.conrelid
left join pg_stat_user_tables ps on ps.relid = c.confrelid
where c.contype = 'f'
  and array_length(c.conkey, 1) = 1
  and not exists (
    select 1 from pg_index i
    where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]
  )
order by ps.n_tup_del desc nulls last, pg_total_relation_size(c.conrelid) desc;
```

How to read it: an index is worth adding only where `parent_deletes` is non-trivial and the child table is large, because those are the cases where cascade checks do sequential scans. All foreign keys in this schema have a single column, which is why the query only checks the leading index column.

### Q12. RLS policies that call auth functions without the (select …) wrapper

```sql
select schemaname, tablename, policyname, cmd, roles
from pg_policies
where schemaname = 'public'
  and (
    regexp_count(coalesce(qual,''),       'auth\.(uid|jwt|role)\(\)') >
    regexp_count(coalesce(qual,''),       'SELECT auth\.(uid|jwt|role)\(\)')
    or
    regexp_count(coalesce(with_check,''), 'auth\.(uid|jwt|role)\(\)') >
    regexp_count(coalesce(with_check,''), 'SELECT auth\.(uid|jwt|role)\(\)')
  )
order by tablename, policyname;
```

How to read it: compare the result with Q3. If the `authenticated` role accounts for a small share of buffer activity, fixing these policies will not move Disk I/O. The Supabase dashboard's Performance Advisor runs the official version of this check, along with the unindexed-foreign-key and unused-index checks. Note that running the advisor itself issues heavy catalog queries, which is one plausible source of the catalog statements in your snapshot.

### Q13. Was the migration chain tracked?

```sql
select to_regclass('supabase_migrations.schema_migrations') as tracking_table;
-- Only if the result above is not null:
-- select version, name from supabase_migrations.schema_migrations order by version;
```

How to read it: this shows whether the live schema has a record of which migrations ran. The README says there is no tracking table, which is how 00024 could be re-run after 00031.

### Validating a query change without EXPLAIN ANALYZE on writes

For the read-only notifications query, a plain `EXPLAIN` is safe at any time. `EXPLAIN (ANALYZE, BUFFERS)` is also safe, because the query only reads and is bounded to a 60-minute window:

```sql
explain (analyze, buffers)
select id, title, start_time, reminder_minutes, member_id, household_id
from public.events
where reminder_minutes is not null
  and start_time >  now()
  and start_time <= now() + interval '60 minutes';
```

Look for `Seq Scan on events` and compare the `Buffers: shared hit=… read=…` totals before and after any change. Do not run `EXPLAIN ANALYZE` on INSERT, UPDATE, DELETE or upsert statements, because `ANALYZE` executes them.
