# Calendar subscriptions (iCal / ICS feeds)

Status: implemented in this pull request. Refs #97 (calendar sync) and #191 (web parity audit).

## 1. Problem

Families keep some of their schedule in calendars they do not own: a school
calendar, a sports team, a church or club, a partner's Google Calendar, an
iCloud calendar shared by public link, an Outlook calendar published from the
web. Today none of it can be seen in OpenSlate, so the wall iPad shows only
the events somebody typed in by hand.

Issue #97 recommends EventKit (the system calendar database) as the main way
to bring outside calendars in, and that work is being built separately on the
branch `feat/eventkit-sync`. EventKit needs the calendar permission and an
account set up in iPadOS Settings. It cannot reach a calendar that is only
published as a link, which is how schools, teams and many clubs publish. An
iCal subscription covers that case with no account, no OAuth and no server:
the app downloads the feed from the address the user pastes and shows its
events.

This feature is read-only and runs entirely on the device. Nothing passes
through an OpenSlate server (OpenSlate has none).

## 2. Scope and non-goals

In scope:

- Subscribe to an iCal feed by pasting a `https://` or `webcal://` address.
- Fetch it safely on the device, parse it, expand recurring events for the
  window being shown, and show the events beside local events in the calendar
  views, read-only.
- Keep the last good copy so events show offline.
- Refresh on foreground and every 30 minutes while the app is open, and on
  demand.
- Manage subscriptions (rename, recolour, assign members, disable, delete).
- Back up and restore subscriptions.

Non-goals:

- Writing anything back to Google, iCloud, Outlook or any other source. An
  imported event cannot be edited, moved, deleted or completed from the app.
- OAuth, Google Calendar API, CalDAV, Microsoft Graph, or any login. A feed
  that needs a password is not supported.
- Background refresh (no background tasks, no push). Feeds update only while
  the app is open.
- Reminders and notifications for subscribed events. The notification
  scheduler keeps reading local events only.
- Importing a feed into local events. Subscribed events are never copied into
  the `events` table.
- Attachments, attendees, alarms (VALARM), free/busy, journals, to-dos and
  time zone rule evaluation beyond what section 6.4 lists.
- Device calendars through EventKit (separate branch, see section 5.3).

## 3. User stories

- U1. As a parent, I paste my child's school calendar link so the term dates
  and holidays show on the family iPad.
- U2. As a parent, I paste a team's feed and assign it to the child it
  belongs to, so the member filter chips show only that child's practices.
- U3. As a parent, I paste my own Google Calendar's secret iCal address so my
  work meetings show beside the family events, without giving OpenSlate any
  access to my Google account.
- U4. As a user, I see when a calendar was last updated and why an update
  failed, and one broken feed never stops the others.
- U5. As a user, I can stop following a calendar and be sure its events and
  its cached copy are gone.
- U6. As a user, I can restore a backup on a new iPad and get my
  subscriptions back.

## 4. Requirements

Each requirement has acceptance criteria (AC). Section 9 maps every R to the
tests that prove it.

### R1. Add a subscription

More, Calendar subscriptions, "Subscribe to a calendar" opens a form with:

- Address (required). `webcal://` and `webcals://` are rewritten to
  `https://`. A plain `http://` address is rejected with the message "Plain
  http:// addresses are not allowed. Use the https:// address of the
  calendar." Anything else that is not an https address is rejected with a
  clear message (empty, no host, user name or password in the address,
  `file:`, an IP address, `localhost`, a port other than 443, longer than 2048
  characters).
- Name (optional). Default is the feed's `X-WR-CALNAME`, else its host.
  Trimmed, at most 100 characters.
- Colour: one of the event colour palette (`EVENT_COLOR_OPTIONS`). Default is
  the next palette colour not yet used by a subscription.
- Members: zero or more active members. None means the whole family
  ("Family").
- Short help under the address field: where to find Google's "Secret address
  in iCal format" (Google Calendar on the web, Settings, the calendar,
  Integrate calendar) and the iCloud public calendar link (Calendar app,
  share, Public Calendar, copy link), and an explicit note: "Anyone who has
  this address can read the calendar. Do not share it."

AC:

- R1.1 `webcal://` and `webcals://` (any letter case) become `https://` and
  nothing else in the address changes.
- R1.2 `http://` is rejected with the message above; no request is made.
- R1.3 Invalid addresses are rejected before any request, each with a plain
  message; the form shows it and keeps the typed text.
- R1.4 Subscribing fetches and parses the feed first. Only a feed that
  downloads and parses is saved. A failure shows the reason and saves nothing.
- R1.5 With no name typed, the saved name is `X-WR-CALNAME`, else the host.
- R1.6 With no members chosen, the subscription is saved with an empty member
  list and shown as "Family".
- R1.7 At most 20 subscriptions per household. The 21st is refused with a
  message.
- R1.8 Adding the same address twice is refused ("You already follow this
  calendar"), compared after normalisation.
- R1.9 The help text names both sources and states that the address gives
  read access to anyone who has it.

### R2. Fetch safely on device

A hardened fetch helper already exists for the recipe web-link import
(`lib/recipe-import/fetch-page.ts`, `url-policy.ts`). The feed fetcher reuses
its address policy (`checkWebUrl`), redirect resolution, charset decoding and
types, and shares a streaming body reader whose byte limit is a parameter.

Rules:

- https only, port 443 only, no credentials in the address, no IP address, no
  `localhost` or internal host names (the existing policy).
- 15 seconds in total, redirects and body included; the caller can cancel.
- At most 5 redirects, followed by hand; every hop is checked again with the
  same policy (a redirect to `http://` fails).
- The body is read as a stream and stops at 5 MB (5 242 880 bytes); a declared
  `Content-Length` above the cap fails before the body is read.
- The response must be a calendar: content type `text/calendar`,
  `application/ics`, `application/calendar+json` is refused (not supported),
  `text/plain`, `application/octet-stream` or `text/x-vcalendar`, or no content
  type; the body must then start with `BEGIN:VCALENDAR` (after an optional
  byte order mark and whitespace). `text/html` is refused with "That address
  is a web page, not a calendar feed."
- Conditional GET: when a cached copy exists, send `If-None-Match` with the
  stored ETag and `If-Modified-Since` with the stored Last-Modified. A 304
  keeps the cached copy and counts as a successful update. With no cached copy
  no conditional header is sent, so a restored backup (which carries no cache)
  always does a full fetch.
- No cookies and no credentials are sent. The request carries only the
  User-Agent, `Accept` and the conditional headers.
- Errors are per subscription and read "Couldn't update: <reason>". They never
  block the other subscriptions. The reason never contains the address, only
  the host.

AC:

- R2.1 The fetcher refuses every address the url policy refuses, at every hop.
- R2.2 Redirect cap (5) and per-hop re-validation, including https to http.
- R2.3 Timeout after 15 s (injected clock) and user cancel.
- R2.4 Byte cap of 5 MB enforced on a stream, and on `Content-Length`.
- R2.5 Content type rules above, including `text/html` refusal and a body that
  is not `BEGIN:VCALENDAR`.
- R2.6 Conditional headers sent only when a cache exists; 304 handled; 200
  replaces the cache and the validators.
- R2.7 HTTP 401/403/404/410/429/5xx map to distinct plain messages.
- R2.8 One failing subscription does not stop the others in a refresh-all.

### R3. Parse and expand

Parser choice: an own small parser plus the existing `rrule` dependency, not
`ical.js`.

- `ical.js` is MPL-2.0 (file-level copyleft, acceptable for this AGPL
  project) and pure JavaScript, but it is about 120 kB minified before the
  zone data, it resolves a `TZID` only from a `VTIMEZONE` in the same feed (an
  Outlook feed uses Windows zone names such as `Eastern Standard Time` and a
  feed may omit the `VTIMEZONE`), and its recurrence expansion would be a
  second engine next to `rrule`, which the app already ships and tests
  (`lib/recurrence.ts`).
- The app already converts between wall-clock time and instants with `Intl`
  in `lib/wallclock.ts` (`toWallClock`, `parseWallClock`), which handles IANA
  zones and DST. An own parser needs only content-line unfolding, parameter
  and value parsing, and a Windows-to-IANA zone table. That is a few hundred
  lines and no new dependency, and every behaviour is covered by tests here.

The parser handles `VEVENT` and the calendar-level `X-WR-CALNAME`. Per event:

- `UID`, `SUMMARY`, `DESCRIPTION`, `LOCATION`, `STATUS`, `SEQUENCE`.
- `DTSTART`, `DTEND`, `DURATION` as UTC (`...Z`), zoned (`TZID=`), floating,
  and date-only (`VALUE=DATE`, all day). A date-only `DTEND` is exclusive.
- `RRULE`, `RDATE` (date-time and date; a `PERIOD` uses its start), `EXDATE`
  (several properties and comma lists).
- `RECURRENCE-ID` overrides of one instance. `RANGE=THISANDFUTURE` is treated
  as one instance (see section 8).
- `STATUS:CANCELLED` removes the event, or the one instance when it is an
  override.
- Text unescaping (`\n`, `\N`, `\,`, `\;`, `\\`), line folding (CRLF, LF or
  lone CR followed by a space or tab), quoted parameter values, long lines.

Time zones: a `TZID` is resolved to an IANA zone in this order: it is already
a valid IANA name; it is in the Windows-name table (about 140 names, e.g.
`Eastern Standard Time` is `America/New_York`); the feed's own `VTIMEZONE`
for that id has `X-LIC-LOCATION` naming an IANA zone; otherwise the time is
treated as floating and the feed gets a warning. Floating times are read in
the household time zone. UTC times are instants.

Expansion happens only for the requested window `[start, end)`:

- Recurrence is expanded on the event's own wall clock ("floating UTC", the
  same technique as `lib/recurrence.ts`), so a 09:00 weekly event stays at
  09:00 across a DST change; each occurrence is then converted to an instant
  with `parseWallClock`. A UTC `DTSTART` expands on UTC instants.
- An `UNTIL` given in UTC for a zoned or floating start is converted into the
  start's wall clock first.
- `fastForwardSeries` from `lib/recurrence.ts` moves the start close to the
  window so an old weekly series does not iterate from years ago.
- A hard cap of 2000 occurrences per series per window, and 20 000 events per
  feed, protect against hostile feeds.
- `EXDATE` removes occurrences by instant (by day for all-day events).
- An override replaces the occurrence whose start equals its `RECURRENCE-ID`;
  it is shown at its own (possibly moved) time, even when the original slot is
  outside the window.
- Duration is `DTEND - DTSTART` (instants), else `DURATION`, else one day for
  an all-day event and zero for a timed one. An end before the start is
  treated as zero length.
- If two copies of the same `UID` and `RECURRENCE-ID` exist, the one with the
  higher `SEQUENCE` wins.

AC:

- R3.1 Folded lines, CRLF and LF, escaped text, quoted parameters, long lines.
- R3.2 UTC, zoned (IANA and Windows names, with and without `VTIMEZONE`) and
  floating times give the right instants, including across DST.
- R3.3 All-day events: exclusive `DTEND`, multi-day span, single day, and
  `DURATION:P1D`/`P1W`.
- R3.4 `RRULE` (daily, weekly with `BYDAY`, monthly, yearly, `COUNT`,
  `UNTIL` in UTC and date form, `INTERVAL`), `RDATE`, `EXDATE`.
- R3.5 `RECURRENCE-ID` overrides: moved instance, retitled instance, and an
  override moved into the window from outside it.
- R3.6 Cancelled single event, cancelled series, cancelled instance.
- R3.7 Only occurrences overlapping the window are returned; a multi-day
  event that starts before the window and ends inside it is returned.
- R3.8 Hostile input (huge `RRULE` count, `FREQ=SECONDLY`, 100 000 lines of
  garbage, a missing `END:VEVENT`) never hangs and never throws out of the
  parser; unparseable events are skipped and counted.

### R4. Storage (schema v8)

Schema version 8 adds two tables (section 5.1). The migration, its golden
fixture, its tests and the backup changes follow the rules written at the top
of `lib/db/migrations.ts`, copying the pattern of v5 (new tables) and v7
(frozen golden schema, interrupted-migration tests).

AC:

- R4.1 `MIGRATIONS` gains step 8 `ics_subscriptions`; `SCHEMA_VERSION` is 8.
- R4.2 `testing/v8-schema.json` is frozen; a fresh install and every upgrade
  path from shipped v1 to v7 databases produce exactly that `sqlite_master`;
  no existing row, count, timestamp or `change_log` row changes.
- R4.3 An interrupted step leaves the database at v7.
- R4.4 `migrations-v8.test.ts` covers R4.2 and R4.3, copying
  `migrations-v7.test.ts`.
- R4.5 The backup format becomes 8 (equal to the schema version).
  `ics_subscriptions` is in `BACKUP_TABLES`; a v8 backup round-trips
  subscriptions exactly (all columns).
- R4.6 A v1 to v7 backup restores with no subscriptions (`BACKUP_UPGRADES[8]`
  is an identity: a missing table restores as empty) and the device ends with
  zero subscriptions and an empty cache.
- R4.7 A backup written by v8 is refused by an app at v7 with the shipped
  update message (the existing `backup-v7-on-v6` pattern, as
  `backup-v8-on-v7.test.ts`).
- R4.8 Restore and erase-all leave no cached feed behind (the cache rows
  cascade with their subscriptions).
- R4.9 A restored subscription has no fetch state, so it is stale at once, the
  next refresh is a full fetch, and it shows "Not updated yet"; restore does
  not invent a "last updated" time. After a restore the app runs
  `refreshStale`, which downloads every enabled subscription.
- R4.10 What this device learned by fetching (validators, last success, last
  error) is device-only: refreshing a feed, including a 304, writes no
  `change_log` row and does not change the subscription's `updated_at`.

### R5. Display

Subscribed events appear in the Month, Week, Day and Schedule views, and in
any "today" surface that exists, merged with local events and read-only.

- The calendar screen asks `useExternalEvents(range)` (section 5.3) for the
  window it is showing and merges the result with the local events.
- Each subscribed event is drawn in its subscription's colour, and its label
  line shows the subscription name where a local event shows member names. If
  members are assigned, their avatars show as for local events.
- `lib/calendar-filter.ts` filters subscribed events by their member ids with
  the existing rules: no member (Family) always shows; with chips selected an
  event shows when any of its active members is selected.
- Times follow the 12/24-hour setting (the views already use `useTimeFormat`).
- Tapping a subscribed event opens a read-only detail screen
  (`app/event/external.tsx`, a normal pushed screen, so it needs no
  `usePresented` gate) with title, date and time, location, notes, the source
  name and colour, and the line "From a calendar you subscribe to. It cannot
  be edited here." The route is `/event/external?key=<occurrence key>`
  (`lib/external-calendar/ics/key.ts`; the key holds the subscription id, the
  event UID and the start, never the address). The screen reads the event again
  from the saved copy by that key. The provider exposes `routeFor(event)` returning this
  route, for the optional `routeFor` of the shared seam, and its `list()` reads
  only the saved copy and never touches the network.
- Calendar create, edit and delete are never offered for a subscribed event.
- Today surfaces: at the time of writing no dashboard or screensaver surface
  lists events (only the Calendar tab reads them), so no surface other than
  the four calendar views needs a change. The merge hook is the single place
  any future "today" surface must use.

AC:

- R5.1 A pure converter (`lib/external-calendar/convert.ts`) turns an
  `ExternalEvent` into the calendar views' entry shape: wall-clock strings in the household zone, all-day as
  `YYYY-MM-DDT00:00:00` to last-day `T23:59:59` (the local all-day
  convention), colour as `color_override`, source name as the label.
- R5.2 Merged lists are sorted like local lists and local events are never
  changed or hidden.
- R5.3 Filtering by member keeps or hides subscribed events per the rules
  above (Family always shows).
- R5.4 Selecting a subscribed event opens the read-only detail, never the
  editor.
- R5.5 A disabled subscription contributes nothing.
- R5.6 A range with no cached feed returns an empty list without an error.

### R6. Refresh

- On app foreground, each enabled subscription whose last successful update
  is older than 30 minutes (or has none) is refreshed. The time recorded is
  when the attempt started, and the automatic triggers allow a minute of
  slack, so the 30-minute timer refreshes every tick.
- While the app is open (foreground) and a subscription is enabled, the same
  check runs every 30 minutes; with none enabled there is no timer.
- A download replaces the saved copy only when it is a whole calendar (ends
  with END:VCALENDAR) and has events when the saved copy had some; otherwise the
  last good copy is kept and the reason is recorded.
- A request cancelled because the screen went away is not a failure: no error
  is recorded and no retry pause starts. A request several callers share stops
  only when all of them have cancelled.
- A failed subscription is not retried more often than every 5 minutes by
  those automatic triggers (in-memory throttle; manual refresh always runs).
- Settings has "Refresh now" per subscription and "Refresh all".
- Settings shows "Updated 5 minutes ago" from `last_success_at`, or "Couldn't
  update: <reason>" from `last_error`, or "Not updated yet".
- Refreshes run one subscription at a time so a 5 MB feed does not multiply
  memory use, and never twice at once for the same subscription.
- There are no background tasks, no push, no timers while the app is in the
  background.

AC:

- R6.1 A pure `isStale(last_success_at, now)` implements the 30-minute rule.
- R6.2 `refreshStale` refreshes only stale, enabled subscriptions, applies the
  5-minute failure throttle, and isolates failures.
- R6.3 Concurrent refreshes of the same subscription share one request.
- R6.4 A success stores the cache, validators and `last_success_at` and
  clears `last_error`; a failure keeps the cache and the old
  `last_success_at` and stores `last_error`.
- R6.5 Relative-time wording ("just now", "5 minutes ago", "2 hours ago",
  "3 days ago") is a pure, tested function.
- R6.6 The timer and the foreground listener are removed on unmount and while
  the app is not active.

### R7. Manage

From the Calendars settings screen a subscription can be edited (name,
colour, members), enabled or disabled, refreshed, and deleted.

- The address is shown only as its host in lists. In the edit form it is
  masked (`https://calendar.google.com/••••••`) until the user taps "Show
  address".
- Changing the address is not offered: delete and subscribe again.
- Delete uses a confirmation built into the screen (a two-step "Remove" then
  "Remove calendar" / "Keep" panel), not an alert. Deleting removes the
  subscription row and its cached copy, and its events leave every view.
- Disabling hides the events at once and keeps the subscription and its
  cache; enabling shows them again and refreshes if stale.
- Because settings change what the household sees, the screen is an admin
  area like the other settings screens (`useAdminGate`, and
  `requireAdminAccess` before each change when a parental PIN is set).

AC:

- R7.1 Repo update changes only name, colour, members and enabled.
- R7.2 Delete removes the row and the cache row in one transaction and emits
  the change so the calendar refreshes.
- R7.3 Members saved must be active members of the household; unknown ids are
  refused.
- R7.4 The mask helper never reveals more than scheme and host until revealed.
- R7.5 Deleting needs the confirmation step in the UI state machine (pure
  reducer, tested).

### R8. Privacy and security

- The address may be a secret. It is never logged (no `console`, no
  `logError` context, no error message, no query key, no route param, no
  accessibility label). Lists show the host only. The edit field is masked.
- The address is stored in the local database and therefore in backups made
  by the user. The backup help text and the privacy policy say so.
- `lib/no-cloud-code.test.ts` blocks removed cloud packages and broken
  imports. The new fetch needs no allowance there because it imports none of
  them. A new guard, `lib/external-calendar/ics/guards.test.ts`, asserts that
  files in the feature never import a removed package, never call `console`
  or `logError` with an address, and that the only network entry point is the
  feed fetcher, which accepts only an address the user typed (the same
  approach as the recipe web-link import, which is also user-supplied
  address only).
- The fetch policy is the recipe import's: https, port 443, no IP address, no
  internal names, no credentials, redirects re-checked. As the recipe import
  documents, the name is checked, not what it resolves to (DNS rebinding is
  not caught).
- Parsing never evaluates anything from the feed; text is shown as plain
  text. Notes are shown without links being followed automatically.
- `PRIVACY.md`, `docs/privacy-policy.md`, `apps/mobile/store/privacy-policy.md`
  and `apps/mobile/store/data-safety.md` (and the store listing copy) state
  that feeds are fetched directly from the address the user enters, that
  nothing passes through an OpenSlate server, that the address is stored on
  the device and included in backups, and that the feed's host sees the
  device's IP address and the app's User-Agent.

AC:

- R8.1 The guard test passes and fails when a mutation adds a `console` call
  or an address to a log call in the feature folder.
- R8.2 Error messages built by the fetcher contain no address (a test feeds a
  recognisable secret path and checks every message and thrown error).
- R8.3 Docs updated and the three privacy copies stay identical where they
  were identical.
- R8.4 `no-cloud-code.test.ts` still passes unchanged.

### R9. Accessibility and design

- Theme tokens only (the colour guard tests stay green); subscription colours
  come from the existing event colour palette.
- Controls are at least 44 pt; every control has an accessibility label, role
  and state; lists announce the update state; colour is never the only signal
  (the name is always shown).
- Any new modal is gated with `usePresented` (the screensaver gate). The
  feature uses routes for its forms; if a modal is added it uses the gate.
- Reduced motion is respected (no new animation).

AC:

- R9.1 Colour guard tests pass with the new files.
- R9.2 A pure helper builds each row's accessibility label (name, host,
  update state, enabled state) and is tested.
- R9.3 Manual iPad checklist (section 10) passes.

## 5. Data model, migration and seam

### 5.1 Schema v8

```sql
CREATE TABLE ics_subscriptions (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  url TEXT NOT NULL CHECK (length(url) BETWEEN 9 AND 2048 AND lower(substr(url, 1, 8)) = 'https://'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  color TEXT NOT NULL CHECK (color GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]'),
  member_ids TEXT NOT NULL DEFAULT '[]' CHECK (json array),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at / updated_at  -- the standard timestamps
);
CREATE INDEX ics_subscriptions_household ON ics_subscriptions (household_id, created_at);

CREATE TABLE ics_feed_cache (
  subscription_id TEXT PRIMARY KEY REFERENCES ics_subscriptions(id) ON DELETE CASCADE,
  body TEXT,                -- the last good download; NULL while there is none
  fetched_at TEXT CHECK (NULL or ISO-8601 UTC with millis and Z),
  etag TEXT,                -- validators of that download
  last_modified TEXT,
  last_success_at TEXT CHECK (NULL or ISO-8601 UTC with millis and Z),
  last_error TEXT,
  CHECK ((body IS NULL) = (fetched_at IS NULL))
);
```

Decisions:

- `ics_subscriptions` is a synced table (change_log triggers, `SYNCED_TABLES`,
  `BACKUP_TABLES`) like `albums`: it is user data the household owns. The
  change log records only row ids, never the address.
- Members are a JSON array column `member_ids` (not a join table): the list is
  short, always read with the row, and a JSON column keeps backup and restore
  to one table. A member who is later removed is simply not active any more,
  and the filter treats the subscription as unassigned (shown), exactly as for
  events.
- `ics_feed_cache` is derived, device-local fetch state (up to 5 MB per feed):
  the last good download, its validators, when the feed last succeeded and why
  the last attempt failed. It has no `updated_at`, no triggers and no change
  log, is not in backups (raw feed text could be large and is re-downloaded),
  and goes away with its subscription (`ON DELETE CASCADE`). Erase-all and
  restore delete subscriptions, which deletes the cache. A subscription with
  no row has never been updated on this device (a restored backup is in that
  state): it is stale, shows "Not updated yet" and is refreshed. This keeps a
  refresh from writing a `change_log` row or bumping `updated_at` on a synced
  table, and keeps a restored subscription from looking freshly updated with no
  saved copy.
- The raw feed text is cached, not a parsed form: parsing is cheap relative to
  the network, the cache then needs no format version, and an improved parser
  fixes old feeds without a refetch. The parsed feed is memoised in memory per
  `(subscription id, fetched_at)`.
- The v8 step uses `CREATE TABLE`/`CREATE INDEX` only (no table rebuild, no
  `fkOff`), installs the sync triggers for `ics_subscriptions`, and writes
  nothing to existing tables.
- Limit: 20 subscriptions per household, enforced by the repository and
  checked by backup validation (rows per table already bounded).

### 5.2 Repository

`lib/db/repos/ics-subscriptions.ts`, exposed as `repos.icsSubscriptions`:
`list(householdId)` (each subscription with its fetch state and `fetched_at`,
never the feed text), `get(id)`, `create(input)`, `update(id, patch)` (name,
colour, members, enabled; members who are no longer active are dropped instead
of refusing the save), `remove(id)`, `saveSuccess(id, {feed, at})`,
`saveError(id, message)` (both write only `ics_feed_cache`) and `loadCache(id)`
(the text; the provider reads it only when its memo misses). Writes emit `ics_subscriptions`; the bus maps it
to the query keys `ics-subscriptions` and `external-events`.

### 5.3 Shared seam with the EventKit branch

The EventKit work (#259) merged first, so this feature sits on its seam:
`lib/external-calendar/types.ts` (`ExternalSourceKind`, `ExternalEvent`,
`ExternalEventProvider` with the optional `routeFor` and `isActive`),
`providers.ts` (the registry `EXTERNAL_PROVIDERS = [deviceProvider,
icsProvider]` and `useExternalEvents(range)`, one query per provider, a
10-second timeout, a synchronous throw isolated as a rejection) and
`merge.ts`. The ICS provider adds no seam code of its own:

- `routeFor(event)` returns `/event/external?key=<key>`; the calendar tab opens
  an event through `routeForExternalEvent`, so each source says which screen
  opens its events.
- `isActive()` is true when any subscription is enabled, so polling and the
  foreground refresh do not depend on EventKit permission.
- One converter, `to-calendar-event.ts`, serves both: a subscribed event is
  drawn in its subscription's colour and labelled with its name (R5), a device
  event takes its members' colour and names.
- A feed that needs more than 1.5 seconds to expand a window stops, shows the
  events found so far, and the subscription's status says the calendar is too
  complex to show in full.

Conventions this feature follows on top of the types:

- `ExternalEvent.start` and `end` are instants. For `allDay`, `start` is
  device-local midnight of the first day and `end` is 23:59:59.999 of the last
  day, inclusive (the convention written in `types.ts`); an iCalendar all-day
  end is exclusive, so the provider moves it back one millisecond. Floating
  times (no zone in the feed) are read in the household time zone.
- `key` is `ics:<subscriptionId>:<uid>:<startISO>` (`startISO` is
  `start.toISOString()`), unique per occurrence including overrides.
- `readOnly` is always true for `ics`. `memberIds` is the subscription's
  members.

## 6. Fetch, parse and expand pipeline

```
user address
  -> normalizeFeedUrl (webcal -> https, http rejected, checkWebUrl)
  -> fetchFeed (redirects, 15 s, 5 MB stream, content checks, conditional GET)
  -> text (decodePage, UTF-8 default, BOM stripped)
  -> parseCalendar(text) -> { name, events[], warnings[], skipped }
  -> store raw text in ics_feed_cache + validators on the subscription row
  ...
window requested by a view
  -> provider.list({start, end})
  -> for each enabled subscription: cached text -> memoised parseCalendar
  -> expandFeed(feed, window, { floatingZone: household zone })
  -> ExternalEvent[] (subscription name, colour, members, readOnly)
  -> useExternalEvents merges with other providers
  -> convert to view entries (wall clock in household zone), filter by member, merge with local events
```

### 6.1 Normalising the address

Trim; remove surrounding angle brackets and quotes; reject control
characters; rewrite the scheme; reject `http:`; run `checkWebUrl`. The result
is the stored address.

### 6.2 Fetch

As R2. The fetcher takes an injected `fetch` (the real one is `expo/fetch`,
bound in a component-side file as the recipe import does) so the logic is
tested on Node. It never throws; it returns `{ ok: true, text, etag,
lastModified }`, `{ ok: true, notModified: true }` or `{ ok: false, code,
message }`.

### 6.3 Parse

Unfold, split into content lines, parse `name;params:value`. Components are a
small stack; only `VCALENDAR` and `VEVENT` are read, nested `VALARM` and
`VTIMEZONE` blocks are skipped (the latter only to read `X-LIC-LOCATION`).
Dates and times parsed by hand (`YYYYMMDD`, `YYYYMMDDTHHMMSS[Z]`), rejecting
impossible dates.

### 6.4 Expand

As R3. The cost of a window does not depend on the size of the feed: a feed is
prepared once per parsed copy (each wall clock read as if UTC, single events
sorted), a window binary-searches the events within 15 hours of it and only
those are converted between time zones; a series that starts after the window
or whose UNTIL is before it, and RDATE and EXDATE values outside it, are
skipped by wall clock first (20 000 events: about 30 ms, it was about 1700 ms).
A rule that can never match, has a value out of range, or repeats every minute
or second is shown once at its start; any other rule is stopped after 50 000
steps and shown once. That check (`packages/shared/src/utils/rule-dates.ts`) is
the same for imported files and for the household's own events, tasks and
meals. Parse limits: text is cut to four
times its final length before it is cleaned, and an event keeps at most 5 000
RDATE and 5 000 EXDATE values (the rest are counted and a warning says so).
Zone rules are not evaluated from `VTIMEZONE` (`STANDARD` and
`DAYLIGHT` sub-components); the IANA zone does that. A custom zone name that
is neither IANA, Windows, nor has `X-LIC-LOCATION` is read as floating with a
warning. This is the one deliberate gap and it is listed in section 8.

## 7. Security considerations

- Address secrecy: see R8. The address appears only in the database row, the
  fetch call and the masked or revealed form field. Query keys use the
  subscription id. The reveal state is component state and is not persisted.
- Fetch abuse (SSRF from the device): limited to public https hosts by name;
  the residual DNS-rebinding gap is the same as the recipe import and is
  documented there.
- Resource limits: 5 MB, 15 s, 5 redirects, 20 subscriptions, 20 000 events
  per feed, 2000 occurrences per series per window, 5 MB of text per cache
  row (worst case 100 MB in total; the cache is derived and can be deleted).
- Untrusted text: titles, notes and locations come from a third party. They
  are rendered as plain `Text`, are length-limited for display (title 200,
  location 200, notes 4000 characters) and have control characters removed.
- Cleartext: `http://` is refused up front and on redirects.
- Phishing-style feeds that return an HTML login page are refused by the
  content check.
- Backups carry the address in plain JSON. The existing backup warnings
  already tell users to keep the file private; the privacy text adds the
  address to the list of what it holds.

## 8. Edge cases and known limits

- Floating times are read in the household zone; all-day dates are read in
  the device zone (they are the same on a household's own iPad).
- `RANGE=THISANDFUTURE` overrides are applied to the one instance they name.
- A `TZID` that cannot be resolved is read as floating (warning shown in the
  subscription row: "Some times may be off by a few hours").
- An event with no `DTSTART`, an unparseable `DTSTART`, or an unparseable
  `RRULE` (the event is then shown once at its start) is skipped or shown
  once; the count of skipped events is stored in memory and shown in the row.
- An all-day event with a time-valued `DTEND` (non-conformant) uses the date
  part.
- `DTEND` earlier than `DTSTART` is treated as zero length.
- Very large feeds (a 5 MB school calendar with years of events) are parsed
  once per cache version and memoised; the parse is synchronous but limited by
  the caps above.
- A feed whose only change is its ETag is a 304; a server that ignores
  conditional headers returns 200 and is simply re-parsed.
- Feeds that redirect through a login page are refused (`text/html`).
- Time zone change of the household: the memoised parse is zone independent
  (instants are computed per window), so a zone change needs no refetch.
- Daylight saving gaps and overlaps use `parseWallClock` rules (a time inside
  the spring-forward gap moves forward; an ambiguous time is the first one).
- A subscription whose cache is missing (just restored) shows no events until
  its first successful refresh, and the row says "Not updated yet".
- Duplicate events between a subscription and a device calendar (EventKit)
  are not de-duplicated here.

## 9. Test plan

Tests are Vitest on Node. Fixtures are synthetic `.ics` files in
`apps/mobile/lib/external-calendar/ics/testing/fixtures/` (no real people or
addresses): Google-style export (`VTIMEZONE` plus `TZID`, `RRULE` with
`EXDATE`, a `RECURRENCE-ID` override, an all-day multi-day event, a cancelled
instance), iCloud-style, Outlook-style (Windows `TZID` names), folded long
lines, escaped commas, semicolons and newlines, and CRLF and LF variants.

| R | Tests (file: describe) |
| --- | --- |
| R1 | `ics/url.test.ts` (normalise, reject http, reject invalid, host extraction, duplicates), `ics/form.test.ts` (default name and colour, members, 20 limit, help text content) |
| R2 | `ics/fetch-feed.test.ts` (policy at every hop, redirects, timeout, cancel, byte cap, content type, conditional GET, status mapping, no address in messages) |
| R3 | `ics/unfold.test.ts`, `ics/parse.test.ts` (fixtures, text, params, dates, hostile input), `ics/zones.test.ts` (Windows and IANA, fallback), `ics/expand.test.ts` (recurrence, EXDATE, RDATE, overrides, cancelled, all-day, DST, window, caps) |
| R4 | `db/migrations-v8.test.ts` (golden schema, upgrades from v1 to v7, interrupted step, triggers, cascade), `db/backup.test.ts` additions (v8 round trip, restore older, validation, no cache after restore, erase), `db/backup-v8-on-v7.test.ts`, `db/migrations.test.ts` updates, `db/repos/ics-subscriptions.test.ts` |
| R5 | `external-calendar/to-calendar-event.test.ts` (subscribed events, merged converter), `external-calendar/providers.test.ts` (registry holds both providers, routing), `external-calendar/merge.test.ts` (isolation, timeout), `ics/provider.test.ts` (all-day end, `isActive`, time budget, lazy copy), `ics/expand.test.ts` (window cost, impossible and runaway rules) |
| R6 | `ics/refresh.test.ts` (stale rule, throttle, dedupe, success and failure bookkeeping, refresh all isolation), `ics/relative-time.test.ts` |
| R7 | `ics/form.test.ts` (mask and reveal, delete confirmation reducer), repo tests (update scope, delete cascade, member validation) |
| R8 | `ics/guards.test.ts` (no console, no address logging, no removed packages, mutation tests), error-message tests in `fetch-feed.test.ts`, `no-cloud-code.test.ts` unchanged |
| R9 | existing colour guard tests, `ics/form.test.ts` (accessibility labels) |

Each requirement's acceptance criteria are named in the test titles
(`R3.5 ...`) so the PR checklist can cite them.

## 10. Manual iPad test checklist

0. The Calendar subscriptions entry is under More, Household.
1. Settings, Calendar subscriptions: the empty state explains subscriptions and shows the
   help text, including the warning about the secret address.
2. Subscribe with a public test feed (for example a public holiday calendar
   from a school or country feed): it saves, the name defaults sensibly, and
   events appear in Month, Week, Day and Schedule.
3. Paste a `webcal://` address: it works. Paste an `http://` address: the
   message is shown and nothing is saved.
4. Paste a web page address (not a feed): "Couldn't subscribe: that address is
   a web page, not a calendar feed".
5. Assign the subscription to one member: the member chip filters it; with no
   member it shows under every chip ("Family").
6. Change the colour and name: events update at once.
7. Switch the time format setting between 12 and 24 hours: subscribed times
   follow it.
8. Tap a subscribed event: read-only detail with the source name; no edit or
   delete controls.
9. Turn on airplane mode, force-quit and reopen: events still show from the
   cache; the row shows when it last updated; "Refresh now" shows "Couldn't
   update: you appear to be offline" and the events stay.
10. Leave the app in the background for over 30 minutes, return: the feed
    refreshes (row says "Updated just now"). With the app open, wait 30
    minutes: it refreshes again.
11. Delete a subscription: the confirmation panel appears; "Keep" cancels;
    "Remove calendar" removes it and its events.
12. Disable and enable a subscription.
13. Make a backup, erase all data, restore: subscriptions return, the row says
    "Not updated yet", then updates after "Refresh all".
14. With a parental PIN set, changing subscriptions asks for the PIN.
15. VoiceOver: rows read name, host and update state; buttons are labelled;
    all targets are at least 44 pt. Large Dynamic Type does not clip the rows.
16. A recurring weekly event keeps the same clock time across a daylight
    saving change; an all-day multi-day event spans the right days.
17. Confirm the address is never shown in a list and is masked in the edit
    form until "Show address".
18. REQUIRED before release. Check whether iOS's URL cache keeps the feed:
    after subscribing, inspect the app container (Xcode, Devices and
    Simulators, Download Container) and look in
    `Library/Caches/<bundle id>/Cache.db` for an entry for the feed address.
    Requests send `Cache-Control: no-store`, but expo/fetch passes on only
    credentials, headers, method and redirect, so the `cache: 'no-store'`
    option does not reach iOS and the header is only a request. If an entry
    is there, the privacy policy must say so, or the app must clear it.
19. Restore a backup on a second iPad: each subscription says "Not updated
    yet" and refreshes by itself within a moment of opening the app.

## 11. Delivery

One pull request on `feat/ics-subscriptions`, in this order of commits: this
spec, failing tests and fixtures, then implementation by requirement group
(storage, fetch, parse and expand, provider and display, refresh, settings
screens, privacy docs). The pull request body ticks each requirement with the
tests that prove it.
