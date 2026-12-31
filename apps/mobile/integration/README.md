# Integration tests: the whole app, in process

This folder is a second vitest project. It renders the real app — `app/_layout.tsx` and every route
under `app/`, the real repositories, the change bus, `HouseholdContext`, every query and mutation
hook, and the real `QueryClient` — on a real SQLite database file, inside a DOM. Only the native
layer is faked. A journey drives the app the way a person does (taps and typing) and then checks
both the screen and the database.

```sh
pnpm --filter @skylite/mobile test:integration          # all journeys
pnpm --filter @skylite/mobile test:integration lists     # files matching "lists"
```

CI runs it as its own job ("Integration tests"), beside the unit suite. It has its own config
(`integration/vitest.config.ts`), so `vitest run` and the unit suite are unchanged.

## Layout

| Path | What it is |
|---|---|
| `vitest.config.ts` | The project: the custom environment, `TZ=America/New_York`, one React, the setup file |
| `env/jsdom-ssr.ts` | vitest's jsdom environment in Vite's server (ssr) module graph, so `node:sqlite` loads next to a DOM |
| `setup.ts` | Every `vi.mock` (journeys have none), the `require()` hook for lazily required native modules, `fetch`, and the `afterEach` leak guard |
| `harness/app.tsx` | `renderApp()` and the `App` helpers |
| `harness/router.tsx` | expo-router in memory, built from `app/` with `import.meta.glob` |
| `harness/rn.tsx` | react-native: `components/testing/rn-dom-mock.tsx` plus imperative methods, lists, Modal, and the device APIs |
| `harness/natives.ts` | Fakes for the expo modules (Keychain, notifications, EventKit, media library, haptics, keep-awake, pickers, ...) |
| `harness/world.ts` | The device: the state the fakes keep, which survives `relaunch()` |
| `harness/clock.ts` | The fake clock |
| `harness/leaks.ts` | The leak guard |
| `harness/screen.ts` | Queries over what is visible |
| `harness/seed.ts` | Seeded databases, built with the real migrations and repositories |
| `harness/sql-recorder.ts` | Which tables a write changed (temp triggers) and a statement reads (`EXPLAIN`) |
| `harness/self.test.tsx` | The harness's own tests (relaunch, and each leak the guard must catch) |
| `journeys/*.test.tsx` | The journeys |
| `dataflow/` | The data-flow contracts (below) |

## Writing a journey

A journey is one `it` in `journeys/<area>.test.tsx`. It has no mocks of its own.

```tsx
import { expect, it } from 'vitest'
import { renderApp } from '../harness/app'

it('adds a grocery item', async () => {
  const app = await renderApp({ seed: 'household' })   // lands on /calendar
  await app.press('Lists tab')                          // an accessibility label...
  await app.press('Create new list')
  await app.type('List name', 'Groceries')              // a field's label or placeholder
  await app.press('Create list')
  await app.type('Add item to list', 'Milk')
  await app.press('Add item')                           // ...or the text inside the button

  expect(app.screen.getByLabel('Milk, unchecked')).toBeTruthy()
  expect(app.db.all('SELECT text FROM list_items')).toEqual([{ text: 'Milk' }])

  await app.relaunch()                                  // a cold start on the same file
  await app.press('Lists tab')
  expect(app.screen.has('Milk')).toBe(true)
})
```

Rules of thumb:

- **Act through the UI.** Use `press`, `type` and `submit` for every step a person takes. Write
  through `app.repos()` only to stand in for something outside the screen (household sync, another
  screen), and say so in a comment.
- **Assert both sides.** Check what is on screen (`app.screen`) and what is stored (`app.db`, a
  separate read connection to the database file, so it sees committed rows only). Check
  `change_log` when the write should reach household sync.
- **Never wait by hand.** Every helper returns once the app is idle: no timer due now, no animation
  frame pending, no query fetching, no mutation pending. App time (`Date`, `performance.now()`,
  `Intl`'s "now") moves only with `app.advance(ms)`.
- **Find things the way VoiceOver does.** Prefer accessibility labels. A screen the router keeps
  mounted under the top one, or an inactive tab, is `hidden` and ignored by every query. While a
  Modal is up (a sheet, the PIN prompt, the profile picker), only the topmost one is in scope, as on
  iOS, where it takes every touch. While an Alert is open, `press`, `type` and `submit` throw until
  the journey answers it with `answerAlert`.
- **Check that nothing is presented** when a screen should be bare: `app.screen.dialogs()` lists
  the Modals that are up.
- **One file per area, about a second or two per journey.** A launch costs about 100 to 300 ms once
  the first one in a file has loaded the module graph.

### `renderApp(options)`

| Option | Default | |
|---|---|---|
| `seed` | `'household'` | `'fresh'` (no database file: a new install), `'household'` (onboarding finished: household "Home" in America/New_York, Mom (admin, current) and Bo (child)), or `async ({ repos, driver }) => { ... }` to write anything with the real repositories |
| `now` | `'2026-12-01T09:00:00'` | Where the fake clock starts, as wall time in America/New_York |
| `device` | `'ipad'` | `'ipad'` (1080x810 landscape, the wall display: the rail tab bar and two-pane screens) or `'iphone'` (393x852: the bottom tab bar, pushed detail screens), or a full `DeviceSpec` |
| `start` | `'calendar'` | `'calendar'`: a seeded device has Today turned off unless the seed stored a choice, and owes no notice about it. `'default'`: what the device itself does, so a shared iPad or iPhone opens on Today |
| `natives` | | `(world) => { ... }` to change the fakes before launch, for example `w.notifications.answer = 'granted'` or `w.nativeModules.OpenSlateHouseholdSync = fake` |

### The `App`

| Member | |
|---|---|
| `screen` | `text()`, `has()`, `getByText`, `getByLabel`, `getByTestId`, their `query*` and `getAll*` forms, `fields()`, `buttons()`, `dialogs()` |
| `press(target)` | Tap by label or text (or an element): `touchstart` and `touchend` (bubbling, so the screensaver's idle reset and sleep wake see them), then `click`. Fails when nothing matches, several things match, it is disabled, or an Alert is open |
| `type(field, text)` / `submit(field)` | Replace a field's text, cut to its `maxLength` as the keyboard would / press return |
| `navigate(href)` | Push a route from outside the UI (a notification tap, `router.push`) |
| `openLink(href)` | A deep link to the running app: tells `Linking`'s listeners, pops back to the target's navigator, then navigates |
| `route()` | `{ file, segments, pathname, params, stack }` of the focused screen |
| `waitForIdle()` / `advance(ms)` | Settle now / move the clock and fire what falls due |
| `answerAlert(button)` | Press a button of the newest open `Alert.alert` (`natives.alerts` keeps them all) |
| `repos()` | The running app's own repositories, so a write emits on its change bus |
| `db.all(sql, ...)` / `db.get(sql, ...)` | Read the database file |
| `natives` | The device: `keychain`, `notifications` (permission, scheduled), `alerts`, `actionSheets`, `haptics`, `openedUrls`, `shares`, `announcements`, `scrolls`, `appState`, `fetchRoutes`, `nativeModules`, `queryClients` |
| `relaunch(link?)` | Unmount, run the leak guard, reset the module graph and launch again on the same file and device; with `link`, started by that deep link |
| `allowConsoleError(re)` | Let an expected `console.error` pass the leak guard |

### What the fakes answer

- **Keychain** (`expo-secure-store`): an in-memory map that outlives `relaunch()`.
- **Notifications**: permission `undetermined`; the system prompt answers `notifications.answer`
  (`'denied'` unless changed). Scheduling needs `granted` and is recorded in `notifications.scheduled`.
- **EventKit** (`expo-calendar`): permission `undetermined`, no calendars. Fill `natives.calendar.calendars` and
  `.events` and set `.permission = 'granted'` for a device with some. Repeating events and writes are not modelled.
- **Photos** (`expo-media-library`): permission `undetermined`, no albums.
- **Household sync**: off. `requireOptionalNativeModule` finds nothing unless a journey puts a module
  in `natives.nativeModules`, which is a build without household sync.
- **Files** (`expo-file-system`): `lib/db/testing/fake-fs.ts`, kept across relaunch.
- **Network**: `fetch` and `expo/fetch` go through `natives.fetchRoutes`. A request no route answers
  throws and fails the test.
- **Pickers**: cancelled, unless a journey queues an answer in `natives.pickers` (`photos`, `documents`). The picked
  files are put in the caches, so a journey can check that the app deletes them.
- **Device authentication, the web browser**: cancelled.
- **Alerts and action sheets**: recorded and left open until the journey answers them.
- **Database**: `lib/db/expo-driver` opens `node:sqlite` on the world's file. The rest of startup
  is the app's own (`lib/db/client.ts`: migrations, the fresh-install Keychain reset, pantry keys,
  change-log compaction).

`require()` does not go through `vi.mock`, so `setup.ts` also answers the modules the app requires
lazily (`expo-notifications`, react-native's `AppState`, `expo-file-system`, ...) with the same fakes.
A native package that app code requires with no fake fails the test, instead of letting the app
quietly take its "module unavailable" path.

## The data-flow contracts

`dataflow/` checks each link between a write and the screen, for every table:

| File | Contract |
|---|---|
| `emit-completeness.test.ts` | D1: a repository write announces on the change bus every table whose rows it changed, cascades included, and no other |
| `read-coverage.test.tsx` | D2: `LOCAL_TABLE_QUERY_KEYS` refreshes a query for every table it reads |
| `apply-emits.test.ts` | D3: applying a synced change announces the tables the local write did |
| `rerender-matrix.test.tsx` | D4: a write from outside the UI reaches the screen, and each query on it is read once |

`query-keys.test.ts` tests the source scan D2 relies on. They share `fixture.ts`, a household with a row in every table. When one fails:

- **D1, "every method of every repository is in the call table":** add the new method to `dataflow/writes.ts`, under
  `WRITES` (with calls that reach each of its cascades) or `READS`. D3 runs the same calls.
- **D1, "changed but not announced":** the repository method needs an `emit(table)`.
- **D1, "announced but not changed":** drop the extra `emit`, or name the table in the call's `alsoAnnounces` with the
  reason.
- **D1, "every foreign key ...":** add a call that deletes a row of the first table while a row of the second points at it.
- **D2, "calls whose query the scan cannot find":** write the `queryKey` in the call, or in a function the call names.
- **D2, "queries no visited screen reads":** visit the screen of the new query in the test's `beforeAll`.
- **D2, "does not refresh it":** add the query's key prefix to that table in `hooks/useLocalInvalidation.ts`. Only a read
  that must not refresh goes in `NOT_REFRESHED`, with the reason.
- **D4, "covers every table":** add a row to `MATRIX` for the new table.

The app's database connection can record the SQL it runs: `app.natives.sql.start()`, then `stop()`.

## The clock

`vi.useFakeTimers` fakes `Date`, `performance.now()`, `Intl`'s "now" (a `format()` with no date),
`setTimeout`, `setInterval` and `requestAnimationFrame` from `now`. `performance.now()` matters: the
PIN lockout countdown (`lib/pin.ts`) and the admin unlock window (`lib/pin-guard.ts`) run on it.
Microtasks, `setImmediate` and `process.nextTick` stay real: the database is synchronous under async
functions, so a write and everything chained to it settle without time passing. The change bus
flushes on a zero-delay timer, so `waitForIdle()` delivers it, the invalidations and the refetches;
it also runs pending animation frames (moving the clock by up to a frame). The screensaver idle
timer, the minute tick and the day rollover fire only when a journey calls `advance()`.

## The leak guard

After every test (and before every `relaunch()`) the app is unmounted, its `QueryClient` is cleared
the way a process exit drops it, and the test fails when:

- a timer is still pending, with the file and line that set it (this makes the
  `DayView` scroll-timer class of flake deterministic);
- an AppState, window-size or notification-response listener is still registered, with the line
  that added it;
- a query is still fetching or a mutation is still pending;
- an Alert is still open;
- `console.error` was called (act warnings, key warnings, an error boundary that caught a render
  error, anything the app logged with `logError`), unless the journey allowed it;
- a fetch had no route, or app code required a native module no fake answers.

Timers and listeners that live as long as the process, not a screen, are listed in
`PROCESS_LIFETIME_TIMERS` and `PROCESS_LIFETIME_LISTENERS` in `harness/leaks.ts`, each with the
reason: today the calendar trace's file writer and the device time zone watch. A stopped launch
drops every listener, as a process exit would, so a dead module graph never hears the next one's
AppState changes.

## What the harness cannot see

It runs React DOM on V8, not React Native on Fabric and Hermes. Use a simulator or device check for:

- **Layout.** Nothing is measured. `onLayout` never fires on its own, so widths come from the window
  size (`useWindowDimensions`), and text fitting, safe-area placement and overlap are invisible.
- **The native animation driver.** Every `Animated` animation finishes at once, and its callback runs
  before the next render (`native-driver-animated.tsx` models one case for unit tests).
- **Fabric's rules.** A React-set transform on a view Animated has written to is applied here and
  ignored on the device.
- **Gestures and the responder system.** A tap is a touchstart, a touchend and a click on the
  element. Swipes, long presses and a drag that ends on a Pressable are not modelled, and swipe
  actions stay closed.
- **iOS presentation.** A `Modal` is a `div`: a second modal over the first is not refused, and
  `onDismiss` comes on the next tick, not after an animation.
- **Navigation details.** The router follows expo-router 6: `navigate` pushes unless the route is
  already focused, and `dismissTo` pops back merging params. It has no transitions and no swipe back,
  never reads `unstable_settings.initialRouteName` (it only orders tab history, and back never moves
  between tabs here), and supports no nested stacks inside groups (`app/` has none). A tab's screen
  stays mounted once visited, like bottom tabs.
- **Text input details.** `type()` replaces the field's text; it honours `maxLength` but not iOS
  auto-capitalisation, autocorrect or the keyboard type.
- **Hermes and the real expo-sqlite driver**, release builds, and the system UI (permission prompts,
  the share sheet, iCloud sharing).
