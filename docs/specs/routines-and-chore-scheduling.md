# Routines by time of day and chore scheduling

Issues: #245 (routines in morning, afternoon and evening blocks) and #246 (due date and time, end date, repeat after completion, skip for today). Part of #191 (Skylight parity).

Status: implemented in the pull request "Tasks: routines by time of day and chore scheduling". Each requirement below lists the tests that cover it.

## 1. How Skylight does it

Source: [Using the Tasks Tab, Routines and Chores](https://skylight.zendesk.com/hc/en-us/articles/36846381293979-Using-the-Tasks-Tab-Routines-and-Chores) (cited by both issues).

- A task is either a chore or a routine.
- Routines repeat daily or on chosen weekdays and belong to a morning, afternoon or evening block. The display shows only the block that is current now, with a progress bar per person.
- Chores can have a date, a due time and a repeat. The repeat is either based on a schedule (with an end date) or on the completion date ("every 3 days after it is done").
- A task can be skipped for one person. A skip earns no stars and does not break a streak.

## 2. Scope

In scope:

- A task type (chore or routine). A routine has a time-of-day block.
- Configurable block boundaries, a "current block" that follows the clock and display sleep mode, and a "Now / All" choice on the Tasks list and the wall display.
- Due date, optional due time, end date, a schedule-based repeat (including chosen weekdays) and a completion-based repeat ("every N days after it is done").
- Skip for today, per member, with undo.
- Streaks (shown on the task card) that a skip does not break.
- The daily digest notification follows the new schedule.
- Schema v9 and backup format 9.

Non-goals (deferred, listed in the pull request):

- A per-chore reminder notification at the due time. The digest is the only task notification, as before. A reminder per chore would compete with event reminders for the 60 pending notifications iOS allows.
- "Skip for…" for a shared task when the viewer is not one of its members (a parent skipping one child's share of a shared chore). The parent can skip a chore that has a single assignee, or the child skips it from their own profile.
- Skipping from the wall display. The wall shows a skipped chore as handled; the skip itself is made on the task card or the task detail screen.
- Changing how a task WITHOUT a date behaves on the board (see R6). Such tasks keep today's behaviour exactly.
- Monthly repeats on a weekday ordinal ("second Tuesday"), hourly repeats, and per-weekday due times.

## 3. Data model and migration (schema v9)

All changes are `ALTER TABLE ... ADD COLUMN` with a NULL or constant default, as v3, v6 and v7 did. No row is copied, deleted or rewritten, no cascade fires, no `updated_at` is touched, nothing is logged, and the step does not need `fkOff`. SQLite checks a new column's CHECK constraints against every existing row while adding it; every existing row passes because every new value is NULL or the default.

`tasks`:

| Column | Type | Meaning |
|---|---|---|
| `time_block` | TEXT NULL, CHECK `morning`/`afternoon`/`evening` | NULL: a chore. Set: a routine in that block. The task type is derived from this column, so the two can never disagree. |
| `due_date` | TEXT NULL, CHECK `YYYY-MM-DD` | A one-off chore: the day it is due. A repeating task: the first day of the schedule (the anchor). NULL: no date (today's behaviour). |
| `due_time` | TEXT NULL, CHECK `HH:mm` (00:00 to 23:59) | When the chore is due on its day, household wall clock. Chores only; the form clears it for routines. |
| `end_date` | TEXT NULL, CHECK `YYYY-MM-DD` and `end_date >= due_date` when both are set | The last day (inclusive) a repeating task appears. |
| `repeat_mode` | TEXT NOT NULL DEFAULT `'schedule'`, CHECK `schedule`/`completion` | How the repeat counts. |
| `repeat_every_days` | INTEGER NULL, CHECK 1 to 365, required when `repeat_mode = 'completion'` | N for "every N days after it is done". |
| `schedule_from` | TEXT NULL, CHECK an ISO date followed by `T` | UTC instant the schedule started. The repo sets it to now whenever an edit changes the date, the repeat (mode, count or recurrence) or the type (chore or routine). Only `done` rows completed at or after it count as done for a one-off chore and for repeat after completion, so a task with old history that is given a date or a repeat starts fresh. NULL (every task that exists before the upgrade, and a new task) counts the whole history. |

`task_completions`:

| Column | Type | Meaning |
|---|---|---|
| `status` | TEXT NOT NULL DEFAULT `'done'`, CHECK `done`/`skipped`, and a skipped row must have `stars_earned = 0` | A completion (`done`) or a skip (`skipped`). Every existing row becomes `done`, which is what it is. |

A skip is a row in `task_completions` rather than a new table because a skip and a completion share every rule the app already has: one row per member and household day (`onceSinceIso`), `member_id` and `completed_by` (who skipped it, v7), the household-day window, deletion with the member, backup and restore, and the sync triggers. The progress bars count a skipped row as handled without any change to the counting code. Balances sum `stars_earned`, and a skip is 0 by CHECK, so stars cannot leak in through a skip.

`tasks.recurrence` keeps its meaning: NULL, `''` or `'none'` (no repeat), `'daily'`, `'weekly'`, `'monthly'`, and now also an `RRULE:` line built by `lib/event-repeat.ts` `buildCustomRule` (routines on chosen weekdays, for example `RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`). No new column is needed for weekdays.

Triggers: `installSyncTriggers` is re-run for `tasks` and `task_completions`, so the no-op guard of each update trigger covers the new columns.

Rollback: an app build from before v9 still opens a v9 database. It selects `*` and drops unknown columns (`rows.ts decodeRow`); its inserts leave the new columns at their defaults. A skip made by v9 would read as a 0-star completion in an older build, which is harmless.

Kv: `tasks.timeBlocks` holds the block boundaries as JSON `{ "afternoon": "12:00", "evening": "17:00" }`. It is in `BACKUP_KV_KEYS`, so a restore keeps the household's boundaries. Reading never throws: a missing, unreadable or inconsistent value falls back to the defaults field by field.

### Migration numbering

This work started when main was at v7. Pull request #260 (iCal subscriptions) added v8 first, so this migration is v9 and the backup format is 9: `migrations.ts` step 9 `task_scheduling`, `BACKUP_UPGRADES[9]` (after #260's identity step 8), `migrations-v9.test.ts`, `backup-v9-on-v8.test.ts` and the golden `testing/v9-schema.json`, generated from the real migrated database. v9 is unshipped, so it may still change until release. The v8 files are #260's and are not touched.

## 4. Recurrence semantics

All date logic lives in pure functions in `lib/task-schedule.ts` (schedule, streaks) and `lib/time-blocks.ts` (blocks). They take the household timezone and an explicit `now`, never the device zone.

Days are household calendar days, `YYYY-MM-DD` keys in `households.timezone` (the same day `lib/taskDay.ts` uses for "done today"). A completion's day is the household day its `completed_at` instant falls on. Day arithmetic is pure calendar arithmetic on the keys (UTC date math), so daylight saving changes cannot move a day and "N days later" is always N calendar days. Repeats are expanded with `rrule` in floating UTC by the existing `isSeriesOccurrence` (`lib/recurrence.ts`), exactly like the calendar, so a weekly or monthly task and an event with the same rule fall on the same days.

The anchor of a repeating task is `due_date`, or, when it has none, the household day of `created_at`.

**"Done" for rules 3 and 5, and who it is done for.** Only `done` rows completed at or after the task's `schedule_from` count (section 3), so history from before a date or a repeat was given does not make a task ended or overdue. A shared task is done per member, by the rules of `completionState` (`lib/tasks-segment.ts`): a task with no member or one member is done when anyone did it; with several members, a viewer who is a member sees their own last done, and a viewer who is not (a parent, or nobody) sees it done only when every active member has done it (the oldest of the members' newest completions). `listWithCompletions` returns `lastDoneBy` ({member: instant}) and `lastDoneFor` (`lib/task-schedule.ts`) picks the viewer's. The board, the progress strip, each column of the wall and the digest all evaluate this per viewer or column member; a shared chore stays in the digest while any member still has it due.

### When a task shows on day D ("Now")

1. **End date.** When `end_date` is set and D is after it, the task does not show.
2. **No date (legacy).** A task with no `due_date`, `repeat_mode = 'schedule'` and a preset or no recurrence shows every day, exactly as before this change. Its "done" state resets each household day. (Every task that exists before the upgrade is in this group, so the upgrade changes nothing on the board.)
3. **One-off with a date.** Shows from `due_date` on, until the household day after it was done. A one-off chore that is not done carries over: it stays on the board, marked overdue, until someone does it. A skip hides it for that day only; it is back the next day.
4. **Schedule repeat** (`repeat_mode = 'schedule'` with a recurrence, and a `due_date` or an `RRULE:` recurrence). Shows only on the days the schedule falls on, from the anchor on. A missed day is not carried over: the next occurrence is a new one. Weekly repeats fall on the anchor's weekday (or the chosen weekdays), monthly repeats on the anchor's day of the month; a month without that day is skipped, as for events (the form says so, using `repeatNote`).
5. **Repeat after completion** (`repeat_mode = 'completion'`, every N days). The next due day is the household day of the last `done` row plus N days, or the anchor when it was never done, and never before `due_date`. The task shows from its next due day on, carried over and overdue until it is done, and on the day it is done (as done). Only `done` rows move the next due day: a skip hides the task for that day only.

### Due time and overdue

- A due time is a wall-clock time in the household zone on the due day. On a day where that wall time does not exist (spring forward), it resolves the way `parseWallClock` resolves every wall time in the app.
- A task is **overdue** on day D when it is not handled today by the viewer and either it was due on an earlier day and carried over (rules 3 and 5), or it is due today and its due time has passed. Overdue cards use the `dangerText` / `dangerLight` theme tokens and say "Overdue" to VoiceOver.

### Skip for today

- A skip is per member: a `task_completions` row with `status = 'skipped'`, `stars_earned = 0`, `member_id` = the member it is skipped for and `completed_by` = who skipped it (or NULL, by the v7 rule).
- At most one row (done or skipped) per member and household day, the existing `onceSinceIso` rule. Undo deletes that member's skip for today; it never deletes a completion.
- Skipping for yourself needs nothing. Skipping for someone else is an admin action and asks for the PIN, as "Mark done for…" does.
- A skip on an unassigned ("Anyone") chore handles it only for the member who skipped it: everyone else still sees it and can do it, and the Anyone column of the wall and the progress bars do not count it as handled. A skip on a single-assignee chore handles it for everyone, as that member is the only one.
- Any skip made today can be undone from the card and from the task screen: your own freely, anyone else's after the security PIN (`undoSkipFor`).
- A chore that is not due today (reached through Show all) cannot be marked done, credited ("Mark done for…"), skipped or tapped on the wall: done early would not satisfy the schedule's repeat.
- For the board and the progress bars a skipped task counts as handled that day. It earns no stars, and it never counts as "done" for the one-off rule (3), for the after-completion anchor (5) or for a streak.

### Streaks

- A streak is the number of consecutive occurrences (newest first) that were done. It is computed for schedule repeats (rule 4) and for tasks without a date that repeat daily (rule 2, where every day is an occurrence); one-off and after-completion tasks, and dateless weekly or monthly tasks, have none.
- For a shared task the streak is the viewer's own; for any other task, any member's completion counts.
- Walk the occurrence days backwards from today: a day with a `done` row adds one; a day with only a `skipped` row is passed over (it neither adds nor breaks); a day with neither ends the streak. Today counts only once it is handled, so a streak never looks broken in the morning before the chore is done.
- The card shows "N in a row" when N is at least 2. Streaks are computed from the completions of the last 60 household days (`STREAK_LOOKBACK_DAYS`); a streak that reaches past them shows with a plus ("60+ in a row").

## 5. Time-of-day blocks

- Morning runs from midnight until the afternoon boundary, afternoon until the evening boundary, evening until midnight. Defaults: afternoon from 12:00, evening from 17:00. Both are set in Settings > Routines in five-minute steps; the afternoon must start before the evening.
- The current block uses the device clock read in the household timezone (the same clock as the household day).
- Sleep mode: while display sleep mode has the screen dark, the block is "evening" when the wall clock is at or after 12:00 and "morning" before it, whatever the boundaries say. A child who wakes the screen before the wake time sees the morning routine (also when the bedtime is at or after midnight, as in 00:00 to 06:30), and a late evening never shows the afternoon.
- The screen re-decides the block at the next boundary (block boundary, sleep boundary or household midnight, whichever is first) with one timer, and again whenever the app returns to the foreground, so it updates without a restart (the same approach as `useSleepMode`).

## 6. Requirements

Each requirement lists its acceptance criteria and the tests that cover it.

**R1. Task type and time block.** A task is saved as a chore or a routine; a routine has a block (morning, afternoon or evening).
- The form offers Type (Chore / Routine) and, for a routine, the block. Saving a routine stores `time_block`; saving a chore stores NULL and clears it from a former routine.
- The card and the task detail screen show the block of a routine.
- Tests: `task-schedule.test.ts` "task type and schedule kind"; `task-form-schedule.test.ts` "a routine stores its block, never a due time, and repeats daily or on days"; `taskPatch.test.ts` "schedule fields (schema v9)"; `repos/tasks.test.ts` "schedule columns (schema v9)".

**R2. Configurable block boundaries and the current block.**
- Boundaries are stored in kv `tasks.timeBlocks`, parsed leniently, and travel with backups.
- `currentTimeBlock` returns the block for any instant, honours the household zone and the sleep-mode rule, and `nextTimeBlockChange` returns the next instant the answer can change.
- Settings > Routines (`app/settings/routines.tsx`) sets the boundaries, behind the admin gate like Sleep mode.
- Tests: `time-blocks.test.ts` "time block boundaries", "currentTimeBlock" (zone, DST days, "with display sleep mode"), "nextTimeBlockChange"; `time-block-store.test.ts`; `backup.test.ts` "carries the routine block boundaries (kv tasks.timeBlocks)".

**R3. Now / All on the Tasks list and the wall display.**
- "Now" (the default) shows routines of the current block only, chores that are due today, and hides tasks that are not due today (rules in section 4). The current block's name is shown in the choice ("Now: Morning") and as the wall's title.
- "All" shows every task, with its next due day when it is not due today, so a task that is hidden today can still be opened and edited. It cannot be done, credited or skipped until it is due (section 4, Skip for today).
- Member filters, category filters and the "My Tasks" filter apply on top of the choice.
- The per-member progress bars and the wall's columns count only tasks due today, each member as their own viewer (in "Now" also only the current block); "Show all" lists every task but does not count the ones that are not due. Each wall column is the board as its member sees it: its own overdue, and "Now" applied per member.
- Tests: `task-board.test.ts` "Now shows chores due today and the current block routines only", "All shows every task, in input order, each with its day info", "member and category filters apply on top of Now", "the progress bars and the wall count only what Now shows".

**R4. Live update.** The view changes at a block boundary and at the household midnight without restarting the app or touching it.
- `hooks/useBoardClock.ts` sets one timer to the next change and re-reads when the app returns to the foreground.
- Tests: `time-blocks.test.ts` "nextTimeBlockChange" (boundaries, midnight, DST, sleep), `board-clock.test.ts` (due times, timer bounds), `task-board.test.ts` "upcomingDueTimes ..."; manual checklist items 3 and 4.

**R5. Due date and due time.** A chore can have a due date and an optional due time; both show on the card, the wall and the detail screen; overdue chores are marked.
- Times go through `lib/dates.ts` (`formatHHmm` with the 12-hour / 24-hour setting, via `useTimeFormat`); dates through `formatChipDate` and `formatRepeatDate`.
- Tests: `task-schedule.test.ts` "one-off chores with a date" (due, overdue after the due time, carried over, done), "says when a chore is due, overdue, next, done or ended", "a due time on a DST spring-forward day still resolves ..."; `task-board.test.ts` "overdue after the due time unless the viewer handled it".

**R6. Schedule repeat.** A task repeats daily, weekly, monthly or on chosen weekdays, anchored on its date, and shows only on its days. A task without a date keeps today's behaviour.
- Tests: `task-schedule.test.ts` "schedule repeats" (weekly on the anchor weekday, chosen weekdays, monthly on the 31st, fast-forward), "legacy tasks keep the pre-v9 board"; `task-form-schedule.test.ts` "a legacy task opens and saves unchanged ...", "a weekly or monthly repeat without a date is anchored on today"; the existing `planner.test.ts` legacy digest tests pass unchanged.

**R7. End date.** A repeating task does not show after its end date; the end date cannot be before the start date.
- Tests: `task-schedule.test.ts` "end date"; `migrations-v9.test.ts` "CHECK refuses an end date before the due date"; `task-form-schedule.test.ts` "refuses what cannot be saved".

**R8. Repeat after completion.** A chore repeats N days after it was last done.
- Tests: `task-schedule.test.ts` "repeat after completion": across a month end, a 30-day month, a year end, into and over a leap day, both DST changes in New York, London and Auckland (a completion at 23:30 on the change day stays on its day), never before `due_date`, never done yet, carried over and overdue; `repos/tasks.test.ts` "listWithCompletions carries the newest done completion ..., never a skip" (a skip does not move the next due day).

**R9. Skip for today.** A task can be skipped for one member for today: no stars, progress treats it as handled, streaks are not broken, it can be undone.
- Tests: `repos/tasks.test.ts` "skip for today (schema v9)" (0 stars when star_value is 5 and the balance unchanged, one row per member and day, unskip removes only the skip, refused for removed members, status cannot change); `mark-done-for.test.ts` "skipTaskFor (schema v9)" (self free, others need the PIN, non-members refused, skipTarget); `task-progress.test.ts` "skipped for today (schema v9)"; `task-wall.test.ts` "skipped chores on the wall"; `migrations-v9.test.ts` "a skipped completion must earn 0 stars"; `build-plan.test.ts` "a skip drops a task from today only".

**R10. Streaks.** As defined in section 4.
- Tests: `task-schedule.test.ts` "streaks" (consecutive days, today pending, a skipped day passes over, a missing day ends it, weekly occurrence days, per member, anchor and cap, labels); `task-board.test.ts` "a shared task shows the viewer their own streak".

**R11. Daily digest.** The digest lists the tasks due on each day by the same rules as the board, and leaves out tasks handled today.
- Tests: `planner.test.ts` "tasksDueOn with a schedule (schema v9)"; `build-plan.test.ts` "scheduled tasks are listed on their days only", "a skip ... drops a task from today only".

**R12. Schema v9 and backup format 8.** The upgrade never loses or corrupts an existing household.
- Every shipped schema (v1 to v8), populated, upgrades to v9 with every row and count kept, nothing logged, no `updated_at` touched, the new columns at their defaults, and ends with exactly the schema of a fresh install; an on-disk file upgrades across a close and reopen; an interrupted step rolls back to v7 and succeeds on the next launch.
- A frozen golden fixture `testing/v9-schema.json` pins the v9 schema, generated from the real migrated database.
- v1 to v8 backups restore (new columns at their defaults, every completion `done`); a v9 backup round-trips every new field and a skip; a v9 backup on a v8 app is refused before anything changes; damaged values are refused with a clear message.
- Tests: `migrations-v9.test.ts` (golden schema, upgrades from v8 and from every shipped v1 to v7 (v7 through v8), balances kept, on-disk reopen, interrupted step, triggers, CHECKs); `backup.test.ts` "schema v8 backups (task scheduling and skips)"; `backup-v9-on-v8.test.ts`; `migrations.test.ts`.

**R13. Accessibility, theme and guards.**
- Every new control is at least `MIN_TAP_TARGET` (44 points) with an `accessibilityLabel` and `accessibilityRole`; state is in `accessibilityState`.
- Colours come from theme tokens (`no-color-literals.test.ts`); times go through `lib/dates.ts` (`time-format-guard.test.ts`); no network code (`no-cloud-code.test.ts`).
- No new modal is added: the schedule fields live in the existing task form (which uses `usePresented`), and Settings > Routines is a stack screen.
- Tests: the existing guard tests above; manual checklist item 12.

## 7. Interactions with existing features

- **Completions and `completed_by`.** Unchanged for completions. A skip records the actor in `completed_by` by the same rule (the stored profile only). The task history lists skips as "Skipped" with no stars.
- **Stars and rewards.** A skip earns 0 stars by CHECK; balances and redemptions are unchanged.
- **Mark done for…** Unchanged. A member who skipped today is "already handled" in the sheet, so they cannot be credited the same day without undoing the skip first.
- **Progress bars and wall (#241).** Both receive the visible task list for the current choice. A skipped task counts as handled. The wall shows a skipped chore with a skip icon instead of a tick, and "skipped today" to VoiceOver.
- **Category sections.** Unchanged; they group the visible tasks.
- **Notifications.** The digest follows section 4. Nothing else changes.
- **Backup and restore.** Section 3 and R12.
- **Sync readiness.** The new columns are covered by the change-log triggers; nothing else changes for a future sync engine.

## 8. Manual iPad checklist

1. Upgrade an iPad that has tasks, completions and stars from the current App Store build: every task, completion, balance and reward is still there, and the board looks the same as before ("Now" shows the same tasks because none has a date).
2. Create a morning routine on weekdays for one child: it shows on a weekday morning, not in the afternoon "Now", and under "All" at any time.
3. Settings > Routines: move the evening start to the current time plus five minutes; the board switches block within a minute of that time without touching the screen.
4. Leave the wall display open across a block boundary: the title and columns change by themselves.
5. Turn on sleep mode with a bedtime a few minutes away; after bedtime, wake the screen: the evening block shows; set the clock past midnight (or wait): the morning block shows. With a bedtime of 00:00 and a wake time of 06:30, the morning block shows at 05:45.
6. Chore due today at a time a few minutes away: after the time passes it shows as overdue (red text) on the card.
7. "Every 3 days after done": mark it done; it disappears tomorrow and returns in three days.
8. Weekly chore with an end date next week: it shows on its weekday this week and next, then never again.
9. Skip a chore for yourself: no stars, the progress bar counts it, the card says "Skipped today"; Undo skip brings it back. Skip a child's single-assignee chore: the PIN is asked.
10. A daily chore with a streak of 3: skip it today; tomorrow after doing it, the card says "4 in a row".
11. 12-hour and 24-hour settings: due times and block boundaries follow the setting.
12. VoiceOver: the type, block, date, time, repeat and Now / All controls read their names and states; a skipped and an overdue card say so.
13. Back up, erase, restore: routines, dates, skips and the block boundaries come back.

## 9. Review fixes

The critic review of the pull request found the following. Each row names the commit and the test that now covers it. Tests are under `apps/mobile/`.

| Finding | Commit | Test |
|---|---|---|
| B1. One-off and after-completion chores counted any old completion (a task with history given a date vanished; switching to repeat after completion read "overdue since months ago") | 4f6718b `schedule_from` | `lib/db/repos/tasks-schedule-from.test.ts` "B1: history before the schedule started does not count" (future date, re-dating a done one-off, switching to repeat after completion, what starts a new schedule) |
| B2. One-off and after-completion schedules were per task, not per member, for shared tasks | 4f6718b `lastDoneBy`, `lastDoneFor` | `tasks-schedule-from.test.ts` "B2: shared one-off and after-completion chores are done per member"; `task-board.test.ts` "a shared one-off chore is done per member"; `planner.test.ts` "a shared one-off chore stays in the digest" |
| H3. Board performance (household day per completion, SQL subqueries per joined row, a rule per streak day) | b4aae9a | `lib/tasks-board-perf.test.ts` (40 scheduled tasks, 6,100 completions). Before and after: annotating today 230 ms to 0.4 ms, building the board 65 ms to 15 ms, listing the 60 day window 45.7 ms to 40.9 ms |
| M4. A skip on an unassigned chore locked it for the household; undo for any skip | c6730bb | `lib/skip-unassigned.test.ts` (board, wall, progress, PIN rules of `undoSkipFor`) |
| M5. Sleep mode block contradicted section 5 (bedtime 00:00 made 05:45 an evening) | b7d8ea4 | `lib/time-blocks.test.ts` "a bedtime at midnight wakes into the morning routine", corrected "a night that does not cross midnight ..." |
| M6. Done early from Show all did not satisfy a repeat | 10ebaa2 | `task-board.test.ts` "done early from Show all"; `task-wall.test.ts` "a chore that is not due today" |
| L7. Wall overdue per column member | 4f6718b | `task-board.test.ts` "each wall column is the board as its member sees it, with its own overdue" |
| L8. End date compared with `dueDate || today` | 964609e | `task-form-schedule.test.ts` "refuses an end date before today when the repeat has no date" |
| L9. Clear backup messages (skip with stars, after-completion without a day count, end before start) | 4f6718b | `backup.test.ts` "schema v9 backups", the `it.each` of refused rows |
| L10. Task detail reads the last done from the repo | 10ebaa2 `tasks.lastDoneBy` | `tasks-schedule-from.test.ts` "L10: the last done comes from the repo" |
| L11. Show all progress bars count only tasks due today | 4f6718b `boardProgress` | `task-board.test.ts` "the progress strip counts it for Bo only" |
| NIT12. Skips: no green tick, history wording, who skipped, sheet wording, no Skip when not due | 10ebaa2 | `mark-done-for.test.ts` "a skip in Mark done for…"; `task-board.test.ts` "done early from Show all" |
| NIT13. Now / Show all in its own control group | 964609e | structural (a separate tablist in `app/(tabs)/tasks/index.tsx`); manual checklist item 12 |
| `useBoardClock` timer re-arm and cleanup | 964609e | `hooks/useBoardClock.test.ts` |
| NIT14. Renumber to v9 after #260 merged | 384c1b7 | `migrations-v9.test.ts`, `backup-v9-on-v8.test.ts`, `backup.test.ts` "schema v9 backups" (v7 and v8 backups restore) |

### Review fixes (round 2)

Tests are under `apps/mobile/`; all are in `lib/review-round2.test.ts` unless named. Commit c20d675.

| Finding | Fix | Test |
|---|---|---|
| 1. Switching to "After done" with no date read "Overdue since" the creation day | `scheduleFields` sets the date to today when the repeat changed to after completion and no date is set | "switching a task to After done with no date" (through the form, the repo and the board label, with and without old history) |
| 2. "Mark done for" re-credited a member the task is not due for (shared one-off finished yesterday, after-done chore not due) | Each target is judged by its own last done (`targetDay`); not-due rows are disabled with "Done" or "Next: ..."; `completeTaskFor` and `skipTaskFor` refuse it through `dueFor` (`memberDueToday`, read fresh from the database) | "Mark done for only credits members the task is due for today" (sheet rows, labels, refused credit, no second stars) |
| 3. A removed member kept a shared one-off in the digest forever | The digest takes the active member ids; member changes reschedule it | "a removed member does not keep a shared one-off in the digest forever" |
| 4. `done_today` counted any row, so one member's skip of an unassigned chore dropped it for others | `done_today` follows `completionState` with no viewer | the three other digest tests (unassigned skip, single assignee skip, shared chore) |
| 5. Task screen treated an unloaded last done as "due" | Mark Done, Skip and "Mark done for" stay disabled until it loads | not covered by a test: a screen with no component test setup; checked by reading the guard |
| 6. An edit that sets `schedule_from` hides a same-day completion made before it | Documented as a design trade-off in `tasks.ts` and here: the schedule starts at the instant of the edit. Not changed, to keep round 1 behaviour | existing `tasks-schedule-from.test.ts` |
| 7. The two reads of `listWithCompletions` were not one snapshot | Both run in one `d.tx` | `tasks.test.ts` and `assignees.test.ts` (one transaction, two reads) |
| 8. Wall-clock assertions in the board performance test could flake | Timings are logged, not asserted (one generous 30 s bound) | `tasks-board-perf.test.ts` |
| 9. Stale version comments | Calendar subscriptions are v8; the pre-v9 task defaults comment | comments only |
