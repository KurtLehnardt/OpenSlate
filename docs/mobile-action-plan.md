# OpenSlate Mobile — Actionable Implementation Plan (v2)

## Overview

This document breaks the mobile roadmap into discrete, parallelizable work items for a swarm of subagents. Each item has clear inputs, outputs, dependencies, and acceptance criteria.

**Cross-cutting requirements on ALL UI tasks:**
- Accessibility: VoiceOver/TalkBack labels, 44pt minimum tap targets, dynamic type support, WCAG AA contrast ratios
- Unit tests written alongside feature code (not deferred to Phase 6)
- All times display in household timezone
- Haptic feedback on destructive actions and confirmations

---

## Phase 1: Foundation

### Task 1.1 — Monorepo Initialization
**Agent:** infra
**Dependencies:** None
**Inputs:** Current repo structure
**Steps:**
1. Install pnpm + turborepo at root
2. Create `pnpm-workspace.yaml` defining `apps/*` and `packages/*`
3. Create `turbo.json` with build/dev/lint/typecheck pipelines
4. Move entire current codebase into `apps/web/` (preserve git history via `git mv`)
5. Update all import paths in `apps/web/`
6. Update Vercel config to point to `apps/web/` (root directory setting)
7. Create root `package.json` with workspace scripts
8. Verify `pnpm install` succeeds
9. Verify `pnpm --filter web dev` starts the web app
10. Verify `pnpm --filter web build` produces working production build
11. **Smoke test gate:** Deploy to Vercel preview, verify all routes render, verify API routes work
12. **Tag pre-monorepo branch:** `git tag pre-monorepo-backup` for emergency rollback
**Output:** Working monorepo with web app at `apps/web/`
**Acceptance Criteria:**
- `pnpm install` completes without errors
- Web app builds and runs identically to pre-migration
- All existing tests pass
- Vercel preview deploy works (all routes verified)
- Rollback tag exists

### Task 1.2 — Shared Package Extraction
**Agent:** refactor
**Dependencies:** Task 1.1
**Inputs:** `apps/web/src/types/database.ts`, `apps/web/src/lib/recurrence.ts`, event-form time helpers
**Steps:**
1. Create `packages/shared/package.json` with name `@openslate/shared`
2. Create `packages/shared/tsconfig.json` extending root config
3. Extract `types/database.ts` → `packages/shared/src/types/database.ts`
4. Create `types/events.ts` — EventInstance, CalendarView, RecurrenceRule, EditMode interfaces
5. Extract `lib/recurrence.ts` → `packages/shared/src/utils/recurrence.ts`
6. Extract time helpers (5-min intervals, duration calc) → `packages/shared/src/utils/time.ts`
7. Create `packages/shared/src/utils/timezone.ts`:
   - `toHouseholdTime(utcDate, householdTz)` — convert UTC to household local
   - `toUTC(localDate, householdTz)` — convert household local to UTC
   - `formatEventTime(event, householdTz, format)` — formatted display string
   - `isDSTTransition(date, tz)` — detect DST boundary
8. Extract member color constants → `packages/shared/src/constants/colors.ts`
9. Create `packages/shared/src/constants/deeplinks.ts` — all deep link path patterns
10. Create barrel exports in `packages/shared/src/index.ts`
11. Update `apps/web/` imports to use `@openslate/shared`
12. Write unit tests for timezone utilities
13. Verify web app still builds
**Output:** `packages/shared/` package consumed by `apps/web/`
**Acceptance Criteria:**
- `packages/shared` builds independently
- All shared types and utils importable from `@openslate/shared`
- Timezone utils pass tests for DST transitions, UTC conversion, edge cases
- Web app uses shared package with no regressions

### Task 1.3 — Expo App Scaffold
**Agent:** mobile
**Dependencies:** Task 1.1
**Inputs:** Monorepo structure, version matrix
**Steps:**
1. Run `npx create-expo-app apps/mobile --template tabs` (Expo SDK 52+)
2. Configure TypeScript in `apps/mobile/tsconfig.json`
3. Add `@openslate/shared` as workspace dependency
4. Set up Expo Router with file-based routing
5. Create navigation structure:
   - `(tabs)/` — Main tab navigator
     - `calendar/` — Calendar tab (default)
     - `tasks/` — Tasks tab
     - `lists/` — Lists tab
     - `meals/` — Meals tab
     - `more/` — Settings, devices, rewards
   - `(auth)/` — Login, signup, Apple Sign-In screens
   - `event/[id].tsx` — Event detail modal
   - `task/[id].tsx` — Task detail modal
   - `_layout.tsx` — Root layout with TanStack Query provider
6. Create `app.config.ts` with:
   - Bundle ID: `com.openslate.app` (iOS), `com.openslate.app` (Android)
   - App name: OpenSlate
   - Permissions: camera (QR), notifications
   - Deep linking scheme: `skylite://`
   - Splash screen config
   - iOS: `usesAppleSignIn: true`
   - Android: `intentFilters` for deep links
7. Create EAS configuration (`eas.json`) with development, preview, production profiles
8. Install and pin dependencies:
   - `@supabase/supabase-js@2.x`
   - `expo-secure-store@13+`
   - `expo-notifications`
   - `expo-camera`
   - `expo-haptics`
   - `expo-local-authentication`
   - `expo-apple-authentication`
   - `expo-web-browser`
   - `react-native-reanimated@3.16+`
   - `react-native-gesture-handler@2.20+`
   - `expo-sqlite`
   - `@tanstack/react-query`
   - `@tanstack/query-persist-client-core`
   - `rrule`
   - `expo-image`
   - `react-native-keyboard-aware-scroll-view`
   - `@sentry/react-native`
   - `posthog-react-native`
9. Create environment config loading from `expo-constants`
10. Set up TanStack Query provider with SQLite persister at root layout
11. Set up Sentry error boundary
12. Verify `pnpm --filter mobile start` launches Expo dev server
13. Verify app launches in iOS simulator AND Android emulator
**Output:** Running Expo app skeleton with tab navigation, TanStack Query, Sentry
**Acceptance Criteria:**
- App launches on both platforms
- Tab navigation works with a11y labels
- Shared package imports resolve correctly
- TanStack Query devtools accessible in dev mode
- EAS development build completes

### Task 1.4 — Supabase Client Setup (Mobile)
**Agent:** mobile
**Dependencies:** Task 1.3
**Inputs:** Supabase URL, Anon key, shared types
**Steps:**
1. Create `apps/mobile/lib/supabase.ts`:
   ```typescript
   import { createClient } from '@supabase/supabase-js'
   import * as SecureStore from 'expo-secure-store'
   import { Database } from '@openslate/shared'

   // Chunked storage adapter for Android 2KB limit
   const MAX_CHUNKS = 10 // Sentinel to prevent infinite loops
   const ExpoSecureStoreAdapter = {
     getItem: async (key: string) => {
       const value = await SecureStore.getItemAsync(key)
       if (value) return value
       // Check for chunked storage
       const chunks: string[] = []
       for (let i = 0; i < MAX_CHUNKS; i++) {
         const chunk = await SecureStore.getItemAsync(`${key}_chunk_${i}`)
         if (!chunk) break
         chunks.push(chunk)
       }
       return chunks.length > 0 ? chunks.join('') : null
     },
     setItem: async (key: string, value: string) => {
       if (value.length <= 2048) {
         await SecureStore.setItemAsync(key, value)
         // Clean up any old chunks
         for (let i = 0; i < MAX_CHUNKS; i++) {
           await SecureStore.deleteItemAsync(`${key}_chunk_${i}`).catch(() => {})
         }
       } else {
         // Clear single-value key
         await SecureStore.deleteItemAsync(key).catch(() => {})
         // Write chunks
         const chunks = value.match(/.{1,2048}/g) || []
         for (let i = 0; i < chunks.length; i++) {
           await SecureStore.setItemAsync(`${key}_chunk_${i}`, chunks[i])
         }
       }
     },
     removeItem: async (key: string) => {
       await SecureStore.deleteItemAsync(key).catch(() => {})
       for (let i = 0; i < MAX_CHUNKS; i++) {
         await SecureStore.deleteItemAsync(`${key}_chunk_${i}`).catch(() => {})
       }
     },
   }

   export const supabase = createClient<Database>(url, anonKey, {
     auth: {
       storage: ExpoSecureStoreAdapter,
       autoRefreshToken: true,
       persistSession: true,
       detectSessionInUrl: false,
     },
   })
   ```
2. Create `contexts/AuthContext.tsx` with session state management
3. Create `contexts/HouseholdContext.tsx` with household data + timezone
4. Create TanStack Query hooks (all read from SQLite cache first):
   - `hooks/queries/useEventsQuery.ts` — paginated event fetch by date range
   - `hooks/queries/useTasksQuery.ts`
   - `hooks/queries/useListsQuery.ts`
   - `hooks/queries/useHouseholdQuery.ts`
5. Create `hooks/useSessionGuard.ts`:
   - Listen to `supabase.auth.onAuthStateChange`
   - On `SIGNED_OUT` or failed `TOKEN_REFRESHED` → redirect to login with "Session expired" message
   - Handle: app opened after extended inactivity with expired refresh token
6. Create `hooks/useRealtime.ts`:
   - Subscribe to table changes — **RLS handles household scoping** (no client-side filter param needed)
   - On change → invalidate relevant TanStack Query keys
   - Connect on AppState 'active', disconnect on 'background'
   - Debounce invalidation (100ms)
   - **Fallback:** If RLS doesn't scope Realtime correctly, add client-side household_id filter
7. Create `lib/sqlite.ts`:
   - Initialize SQLite database
   - Create tables mirroring Supabase schema (events, tasks, lists, list_items)
   - Schema version tracking with migration functions
   - Read/write helpers
8. Create `lib/offline-queue.ts`:
   - **SQLite queue is the single source of truth for pending mutations**
   - Flow: user action → write to SQLite queue + update SQLite local cache → TanStack Query reads from SQLite
   - Network available → flush queue to Supabase → mark entry synced → TanStack invalidates
   - On Supabase error → mark entry failed → surface to user
   - TanStack Query NEVER manages independent optimistic state — it reads from SQLite
   - This prevents ghost state from TanStack/SQLite desynchronization
   - Queue entries: `{ id, table, operation, payload, created_at, status: 'pending'|'synced'|'failed' }`
9. Create `lib/image-config.ts`:
   - Configure `expo-image` as default image component
   - Blurhash placeholder support for avatars, recipe images, product images
   - Disk + memory cache policy
10. Test: sign in → fetch events → display → sign out
**Output:** Working Supabase client with TanStack Query, Realtime, SQLite cache, offline queue
**Acceptance Criteria:**
- Sign in with email/password works
- Session persists across app restarts
- Typed queries return correct data via TanStack Query
- Realtime subscription invalidates queries on change
- SQLite cache populated on fetch
- Offline queue stores mutations when network is off
- Chunked secure storage works for large JWTs (MAX_CHUNKS sentinel prevents infinite loops)
- Session expiry redirects to login with message
- Realtime scoped by RLS (verified)

### Task 1.5 — Authentication Screens
**Agent:** mobile-ui
**Dependencies:** Task 1.4
**Inputs:** Auth context, Supabase client
**Steps:**
1. Create `(auth)/login.tsx`:
   - Email/password form
   - "Sign in with Google" button (PKCE OAuth via expo-web-browser)
   - "Sign in with Apple" button (expo-apple-authentication)
   - "Forgot password?" link
   - A11y: form labels, error announcements
2. Create `(auth)/signup.tsx` — email/password registration
3. Create `(auth)/forgot-password.tsx` — password reset flow
4. Implement Google OAuth with PKCE:
   ```typescript
   const { data } = await supabase.auth.signInWithOAuth({
     provider: 'google',
     options: {
       redirectTo: 'skylite://auth/callback',
       skipBrowserRedirect: true,
     },
   })
   const result = await WebBrowser.openAuthSessionAsync(data.url, 'skylite://auth/callback')
   if (result.type === 'success') {
     const url = new URL(result.url)
     // Extract tokens from URL fragment and set session
     await supabase.auth.setSession({ access_token, refresh_token })
   }
   ```
5. Implement Apple Sign-In:
   ```typescript
   import * as AppleAuthentication from 'expo-apple-authentication'
   const credential = await AppleAuthentication.signInAsync({
     requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL, ...],
   })
   await supabase.auth.signInWithIdToken({ provider: 'apple', token: credential.identityToken })
   ```
6. Create `(auth)/join/[token].tsx` — Accept household invite via deep link
7. Create auth guard in root `_layout.tsx`: redirect unauthenticated → `(auth)/login`
8. Create onboarding flow: create household OR join via invite code
9. Add biometric unlock option via `expo-local-authentication`:
   - Toggle in settings
   - Prompt on app launch (after session exists)
10. Create `components/ParentalLock.tsx`:
    - PIN entry modal for child-restricted actions
    - Verify against `parental_lock_pin_hash` + `parental_lock_pin_salt`
11. **iOS ATT prompt:** Show before analytics init
    ```typescript
    import { requestTrackingPermissionsAsync } from 'expo-tracking-transparency'
    await requestTrackingPermissionsAsync()
    ```
12. Write unit tests for auth flows
**Output:** Complete authentication flow with Apple Sign-In, Google PKCE, parental lock
**Acceptance Criteria:**
- Email/password login works on both platforms
- Google OAuth with PKCE completes correctly
- Apple Sign-In works on iOS
- Deep link invite acceptance works
- Biometric unlock works when enabled
- Parental lock blocks restricted actions for child accounts
- ATT prompt shown on iOS before analytics
- All forms have proper a11y labels and error announcements

### Task 1.6 — Supabase Edge Functions
**Agent:** backend
**Dependencies:** None (parallel with other Phase 1 tasks)
**Inputs:** Current server-side logic from web app
**Steps:**
1. Initialize Supabase Edge Functions directory: `supabase/functions/`
2. Create shared auth helper:
   ```typescript
   // supabase/functions/_shared/auth.ts
   export async function verifyAuth(req: Request) {
     const token = req.headers.get('Authorization')?.replace('Bearer ', '')
     if (!token) throw new Error('Unauthorized')
     const { data: { user }, error } = await supabase.auth.getUser(token)
     if (error || !user) throw new Error('Unauthorized')
     // Get household_id from members table
     const { data: member } = await supabase
       .from('members')
       .select('household_id')
       .eq('user_id', user.id)
       .single()
     return { user, householdId: member.household_id }
   }
   ```
3. Create shared rate limiter:
   ```typescript
   // supabase/functions/_shared/rate-limit.ts
   // In-memory rate limiting (per Deno isolate — approximate but sufficient)
   const limits = new Map<string, { count: number; resetAt: number }>()
   export function checkRateLimit(key: string, maxPerWindow: number, windowMs: number) { ... }
   ```
4. Create `supabase/functions/ai-recipe/index.ts`:
   - Auth: verify JWT, extract household_id
   - Rate limit: 10 calls/day/household
   - Accept: dietary prefs, cuisine, ingredients, servings
   - Call Anthropic API
   - Return structured recipe JSON
5. Create `supabase/functions/weather/index.ts`:
   - Auth: verify JWT
   - Rate limit: 60 calls/hour/household
   - Accept: location (zip or name)
   - Call OpenWeather API
   - 15-min in-memory cache keyed by location
6. Create `supabase/functions/kroger-proxy/index.ts`:
   - Auth: verify JWT, extract household_id
   - Rate limit: 100 searches/day/household
   - Endpoints: search products, add to cart
   - Handle Kroger OAuth token refresh from `walmart_connections` table
7. Create `supabase/functions/send-push/index.ts`:
   - Internal function (called by cron, not directly by clients)
   - Fetch push_subscriptions for target members
   - Route: web → web-push library, mobile → Expo Push API
   - Batch Expo Push API calls (max 100 per request)
   - Check receipts for failed deliveries
8. Create `supabase/functions/delete-account/index.ts`:
   - Auth: verify JWT (re-auth required)
   - Soft delete: set `deleted_at` on member
   - Hard delete after 30 days via cron
   - Cascade: push_subscriptions, notification_preferences, task_completions
   - Delete auth.users entry via admin API
9. Configure secrets:
   - Edge Function secrets (ANTHROPIC_API_KEY, OPENWEATHERMAP_API_KEY, KROGER_CLIENT_ID, etc.) → Supabase Dashboard → Edge Function Settings
   - Mobile app secrets (SUPABASE_URL, SUPABASE_ANON_KEY) → `eas secret:create` (NEVER hardcode in app.config.ts)
   - CI/CD: EXPO_TOKEN for EAS CLI auth in GitHub Actions
10. Deploy all functions to Supabase project
11. Write Vitest tests for each function
**Output:** Deployed Edge Functions with auth, rate limiting, and tests
**Acceptance Criteria:**
- Each function validates JWT and extracts household_id
- Rate limits enforce correctly
- AI recipe returns valid structured JSON
- Weather caches responses
- Kroger proxy handles token refresh
- Push sender routes correctly to web-push vs Expo Push
- Account deletion cascades correctly
- All functions have test coverage

### Task 1.7 — Database Migrations
**Agent:** backend
**Dependencies:** None (parallel)
**Steps:**
1. Create `supabase/migrations/00018_mobile_push.sql`:
   ```sql
   ALTER TABLE push_subscriptions ADD COLUMN platform text DEFAULT 'web'
     CHECK (platform IN ('web', 'ios', 'android'));
   ALTER TABLE push_subscriptions ADD COLUMN expo_push_token text;
   ALTER TABLE push_subscriptions ADD COLUMN device_id text;
   ALTER TABLE push_subscriptions ALTER COLUMN endpoint DROP NOT NULL;
   ```
2. Create `supabase/migrations/00019_account_deletion.sql`:
   ```sql
   ALTER TABLE members ADD COLUMN deleted_at timestamptz;
   CREATE INDEX idx_members_deleted_at ON members(deleted_at) WHERE deleted_at IS NOT NULL;
   -- RLS: exclude soft-deleted members from queries
   ```
3. Create `supabase/migrations/00020_app_config.sql`:
   ```sql
   CREATE TABLE app_config (
     key text PRIMARY KEY,
     value jsonb NOT NULL,
     updated_at timestamptz DEFAULT now()
   );
   INSERT INTO app_config (key, value) VALUES
     ('min_app_version', '{"ios": "1.0.0", "android": "1.0.0"}'::jsonb),
     ('feature_flags', '{}'::jsonb);
   -- RLS: anyone can read, only service_role can write
   ALTER TABLE app_config ENABLE ROW LEVEL SECURITY;
   CREATE POLICY "Anyone can read app_config" ON app_config FOR SELECT USING (true);
   ```
4. Apply migrations to Supabase
5. Verify existing web app still works with schema changes
**Output:** Database schema extended for mobile
**Acceptance Criteria:**
- Migrations apply cleanly
- Existing push_subscriptions still work (web platform default)
- app_config readable from mobile client
- Web app unaffected

---

## Phase 2: Core Calendar

### Task 2.1 — Calendar Data Layer
**Agent:** mobile
**Dependencies:** Task 1.4 (must be complete)
**Inputs:** Shared types, recurrence utils, timezone utils, SQLite setup
**Steps:**
1. Create `hooks/queries/useEventsQuery.ts`:
   - TanStack Query with 1-month window: `queryKey: ['events', householdId, monthKey]`
   - Fetch from SQLite first (stale), then Supabase (fresh)
   - Prefetch adjacent months: `queryClient.prefetchQuery(['events', householdId, prevMonth])`
   - Expand recurring events using shared `expandRecurringEvents()` scoped to visible range only
   - Merge local events + synced_events into unified `EventInstance[]`
   - All times converted to household timezone for display
2. Create `hooks/queries/useSyncedCalendarsQuery.ts`:
   - Fetch connected calendars
   - Fetch synced events for date range
3. Create `hooks/mutations/useEventMutations.ts`:
   - Create, update, delete events via Supabase
   - TanStack Query optimistic updates with rollback on error
   - Offline: queue mutation in SQLite, write optimistically to local cache
   - **Recurring event edit modes:**
     - `editThisOnly(eventId, changes)` → create exception instance with `recurrence_parent_id`
     - `editThisAndFollowing(eventId, changes)` → split RRULE at date, create new series
     - `editAll(eventId, changes)` → update parent event
     - Delete supports same three modes
4. Create `hooks/mutations/useConflictResolution.ts`:
   - On Realtime update for an event being edited locally:
     - Compare field-level `updated_at` timestamps
     - Merge non-conflicting field changes automatically
     - For same-field conflicts: last-write-wins + toast with conflict info
     - Log to `sync_conflict_log`
5. Set up Supabase Realtime in `hooks/useRealtime.ts`:
   - Subscribe: `supabase.channel('events').on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, ...)`
   - RLS automatically scopes — client only receives rows matching their household membership
   - On INSERT/UPDATE/DELETE → `queryClient.invalidateQueries(['events'])`
   - Debounce invalidation: 100ms window to batch rapid changes
6. Handle AppState:
   - `active` → reconnect Realtime, refetch stale queries
   - `background` → disconnect Realtime to save battery
7. Write unit tests for: recurrence expansion, timezone conversion, conflict resolution, offline queue
**Output:** Complete event data layer with TanStack Query, Realtime, SQLite, conflict resolution
**Acceptance Criteria:**
- Events load correctly for any date range
- Adjacent months prefetched
- Recurring events expand correctly for visible range only
- Recurring event edit modes (this/following/all) work correctly
- Mutations persist to Supabase with optimistic UI
- Real-time updates invalidate cache within 1 second
- Offline mutations queue in SQLite and flush on reconnect
- Field-level conflict resolution merges non-conflicting changes
- All times display in household timezone
- Unit tests pass

### Task 2.2 — Month View
**Agent:** mobile-ui
**Dependencies:** Task 2.1
**Inputs:** Event data hooks
**Steps:**
1. Create `components/calendar/MonthView.tsx`
2. Calendar grid: 7 columns (S-M-T-W-T-F-S), 5-6 rows
3. Each cell shows: date number, up to 3 event dots (member colors), "+N more" indicator
4. **Multi-day events:** spanning bar across cells with event title
5. Swipe left/right to navigate months (react-native-gesture-handler + reanimated)
6. Tap date → navigate to Day view
7. Long press date → quick-create event (haptic feedback)
8. Today indicator (highlight current date)
9. Header: month/year title, navigation arrows
10. A11y: VoiceOver reads "March 20, 3 events" for each cell; swipe announces month change
**Output:** Interactive month calendar view
**Acceptance Criteria:**
- Renders month grid correctly for any month
- Event dots show with correct member colors
- Multi-day events render as spanning bars
- Swipe navigation is smooth (60fps)
- Tapping date navigates to day view
- VoiceOver/TalkBack announces cell content correctly
- Minimum 44pt tap targets on date cells

### Task 2.3 — Week View
**Agent:** mobile-ui
**Dependencies:** Task 2.1
**Inputs:** Event data hooks
**Steps:**
1. Create `components/calendar/WeekView.tsx`
2. Hourly grid: 24 hours vertical, 7 days horizontal
3. Event blocks positioned by start_time/end_time with member color
4. All-day events in top section (collapsible)
5. Overlapping events: layout algorithm (side-by-side columns)
6. Current time indicator (red line, updates every 60s)
7. Swipe left/right for week navigation
8. Pinch-to-zoom to adjust hour height (reanimated)
9. Tap event → navigate to event detail
10. Tap empty slot → create event at that time
11. **Long-press + drag to create:** Set start time by press position, end time by drag distance
12. Long-press + drag existing event to reschedule (gesture handler)
13. **FlatList virtualization** for hours (render only visible ±2 hours)
14. A11y: events announced with title, time, member name
**Output:** Interactive week view with drag gestures and virtualization
**Acceptance Criteria:**
- Events render at correct positions
- Overlapping events display side-by-side
- Drag-to-create and drag-to-reschedule work
- Gestures are responsive and smooth (60fps)
- Current time indicator updates
- FlatList renders efficiently (no jank on scroll)
- A11y: all events keyboard/screen reader accessible

### Task 2.4 — Day View
**Agent:** mobile-ui
**Dependencies:** Task 2.1
**Inputs:** Event data hooks
**Steps:**
1. Create `components/calendar/DayView.tsx`
2. Hourly timeline (scrollable, auto-scroll to current hour on load)
3. Event cards with: title, time, location, member color/avatar
4. All-day events section at top
5. Swipe left/right for day navigation
6. Tap event → event detail
7. Tap empty slot → create event at that time
8. Current time indicator
9. A11y: events in chronological order for screen reader
**Output:** Day view calendar screen
**Acceptance Criteria:**
- Events display correctly for any day
- Navigation between days is smooth
- All-day events shown separately
- Auto-scrolls to current hour
- A11y verified

### Task 2.5 — Schedule (Agenda) View
**Agent:** mobile-ui
**Dependencies:** Task 2.1
**Inputs:** Event data hooks
**Steps:**
1. Create `components/calendar/ScheduleView.tsx`
2. Scrolling list grouped by date
3. Each event: title, time range, location, member avatar
4. Empty days show "No events" placeholder
5. **TanStack Query infinite query** for cursor-based pagination (load 1 month at a time)
6. Sticky date headers (SectionList)
7. Tap event → event detail
8. A11y: section headers announced, events in logical order
**Output:** Agenda-style event list with infinite scroll
**Acceptance Criteria:**
- Events grouped correctly by date
- Infinite scroll loads next month seamlessly
- Scrolling performance is smooth for 100+ events
- Sticky headers work correctly
- A11y verified

### Task 2.6 — Event Form (Create/Edit)
**Agent:** mobile-ui
**Dependencies:** Task 2.1
**Inputs:** Event mutation hooks, shared time utils, timezone utils
**Steps:**
1. Create `components/events/EventForm.tsx`
2. Fields:
   - Title (text input, required)
   - All-day toggle
   - Start date picker (native date picker)
   - Start time picker (5-minute intervals, scrollable wheel picker)
   - End date/time (auto-calculated from household default duration setting)
   - Duration quick-select buttons (15m, 30m, 45m, 1h, 1.5h, 2h)
   - Location (text input)
   - Member assignment (member picker with colors/avatars)
   - Color override (palette picker)
   - Recurrence (recurrence rule builder sheet)
   - Reminder (none, 5, 10, 15, 30, 60 minutes)
   - Description (multiline text)
3. Auto-bump end date when crossing midnight (shared logic from `@openslate/shared`)
4. Recurrence builder (bottom sheet):
   - Frequency: none, daily, weekly, monthly, yearly
   - Interval: every N [days/weeks/months/years]
   - By day: weekday checkboxes (when weekly)
   - Until: date picker or occurrence count
5. **Recurring event edit prompt:**
   - When editing a recurring event, show action sheet: "This event only", "This and following", "All events"
   - Route to appropriate mutation (editThisOnly / editThisAndFollowing / editAll)
   - Same prompt for delete
6. All times display in household timezone
7. Save → create or update event via mutation hook (optimistic)
8. Delete button (with confirmation dialog + haptic)
9. **Keyboard avoidance:** Use `react-native-keyboard-aware-scroll-view` (not `KeyboardAvoidingView`) for reliable keyboard handling with ScrollView + bottom sheets
10. A11y: all form fields labeled, errors announced
11. Write unit tests for form validation logic
**Output:** Full-featured event creation/editing form with recurring event edit modes
**Acceptance Criteria:**
- All fields work correctly on both platforms
- 5-minute time increments match web behavior
- Default duration respects household setting
- Midnight crossing auto-bump works
- Recurrence rules generate valid RRULE strings
- Recurring event edit/delete shows three-way prompt
- Form validates required fields
- A11y verified on both platforms

### Task 2.7 — External Calendar Sync
**Agent:** mobile
**Dependencies:** Task 1.5, Task 2.1
**Inputs:** OAuth flow (PKCE), synced calendars hooks
**Steps:**
1. Create `screens/calendars/ConnectedCalendars.tsx`
2. List connected calendars with:
   - Provider icon (Google, Outlook)
   - Calendar name + color
   - Last synced timestamp
   - Active/inactive toggle
   - Sync status badge
3. "Connect Google Calendar" → PKCE OAuth via expo-web-browser
4. "Connect Outlook Calendar" → PKCE OAuth via expo-web-browser
5. Manual "Sync Now" button
6. Disconnect calendar action (confirmation dialog)
7. Synced events rendered with dimmed style + read-only badge in calendar views
**Output:** Calendar connection management screen
**Acceptance Criteria:**
- Google OAuth with PKCE completes on both platforms
- Outlook OAuth with PKCE completes on both platforms
- Connected calendars show in list with status
- Toggle active/inactive works
- Disconnect removes calendar and its events
- Synced events visually differentiated

---

## Phase 3: Tasks, Lists & Meals (parallel with Phase 2 after Task 1.4)

### Task 3.1 — Tasks Data Layer & UI
**Agent:** mobile
**Dependencies:** Task 1.4 (must be complete)
**Steps:**
1. Create `hooks/queries/useTasksQuery.ts` — TanStack Query with Realtime invalidation
2. Create `hooks/mutations/useTaskMutations.ts` — CRUD + complete with star earning
3. Create `(tabs)/tasks/index.tsx`:
   - Filter bar: "My Tasks", "All", by category
   - FlatList of task cards
   - FAB (floating action button) to create task
4. Create `components/tasks/TaskCard.tsx`:
   - Title, assignee avatar, star value, recurrence badge
   - Swipe-right-to-complete gesture (gesture handler)
   - Haptic on complete
5. Create `components/tasks/TaskForm.tsx` — Create/edit form (bottom sheet)
6. Star earned animation (reanimated spring + particle effect)
7. Realtime subscription for task changes → query invalidation
8. Write unit tests for task mutations
**Output:** Tasks feature with full CRUD, swipe-to-complete, animations
**Acceptance Criteria:**
- Tasks load and display with filters
- Create/edit/delete works
- Swipe-to-complete awards stars with animation
- Real-time updates from other devices
- A11y: cards have proper labels, swipe action announced

### Task 3.2 — Lists Data Layer & UI
**Agent:** mobile
**Dependencies:** Task 1.4 (must be complete)
**Steps:**
1. Create `hooks/queries/useListsQuery.ts` — TanStack Query
2. Create `hooks/mutations/useListMutations.ts` — CRUD for lists and items
3. Create `(tabs)/lists/index.tsx` — List of lists (FlatList)
4. Create `screens/lists/[id].tsx` — List detail:
   - Checkable items (tap to toggle)
   - Add item text input at bottom (auto-focus)
   - Swipe-to-delete item
   - Drag-to-reorder (gesture handler + reanimated)
5. Create `components/lists/ListItemRow.tsx`:
   - Checkbox, text, swipe-to-delete
   - A11y: checkbox state announced
6. Kroger product search:
   - Search icon on each item → bottom sheet with search results
   - Search via `kroger-proxy` Edge Function
   - Show price, product image
7. "Add all to Kroger cart" action button
8. Share list via deep link (`skylite://list/{id}`)
9. Write unit tests for list mutations
**Output:** Lists feature with grocery integration, reordering, sharing
**Acceptance Criteria:**
- Lists display with checkable items
- CRUD operations work with optimistic UI
- Drag-to-reorder persists sort_order
- Kroger search returns products with prices
- Add-to-cart works
- Deep link sharing works
- A11y verified

### Task 3.3 — Meals & Recipes
**Agent:** mobile
**Dependencies:** Task 1.4, Task 1.6 (Edge Functions)
**Steps:**
1. Create `hooks/queries/useMealsQuery.ts` + `hooks/queries/useRecipesQuery.ts`
2. Create `hooks/mutations/useMealMutations.ts`
3. Create `(tabs)/meals/index.tsx`:
   - Week grid: rows = dates, columns = meal types (breakfast/lunch/dinner/snack)
   - Swipe to navigate weeks
   - Tap empty cell → assign recipe
   - Tap filled cell → view recipe
4. Create `screens/meals/plan.tsx` — Recipe picker for meal slot
5. Create `screens/recipes/[id].tsx` — Recipe detail:
   - Ingredients list
   - Step-by-step instructions
   - "Add ingredients to shopping list" button
6. Create `screens/recipes/generate.tsx` — AI recipe generation:
   - Form: cuisine, dietary restrictions, available ingredients, servings
   - Call `ai-recipe` Edge Function
   - Display generated recipe with save option
7. Meal planning carousel (horizontal scroll through weeks)
8. Write unit tests for meal mutations
**Output:** Meal planning with AI recipe generation and grocery integration
**Acceptance Criteria:**
- Meal grid displays planned meals by date and type
- Recipe assignment to meal slots works
- AI recipe generation returns structured results
- Ingredients transfer to shopping list
- Week navigation is smooth
- A11y verified

---

## Phase 4: Notifications & Devices

### Task 4.1 — Push Notification Infrastructure
**Agent:** backend + mobile
**Dependencies:** Task 1.6, Task 1.7
**Steps:**
1. Apply migration `00018_mobile_push.sql`
2. Update `send-push` Edge Function for Expo Push API routing
3. Create `apps/mobile/lib/notifications.ts`:
   - Request notification permissions:
     - iOS: standard prompt via expo-notifications
     - **Android 13+:** Request `POST_NOTIFICATIONS` runtime permission explicitly
   - Get Expo push token
   - Register token with Supabase `push_subscriptions` (platform = 'ios'/'android')
   - Handle foreground notification display (custom banner)
   - Handle notification tap → parse deep link → navigate
4. Create notification tap handlers:
   - `event_reminder` → `skylite://event/{id}`
   - `task_digest` → `skylite://tasks`
   - `household_activity` → relevant deep link
5. Badge count management (increment on receive, clear on open)
6. Update existing cron jobs to include mobile push tokens
7. Write integration test: trigger notification → verify delivery
**Output:** Native push notifications on both platforms
**Acceptance Criteria:**
- Permission request works on iOS and Android 13+
- Token registered in database with correct platform
- Event reminders arrive as native notifications
- Tapping notification navigates to correct screen via deep link
- Quiet hours respected (no notifications during quiet hours)
- Badge count updates correctly

### Task 4.2 — Device Pairing
**Agent:** mobile
**Dependencies:** Task 1.4
**Steps:**
1. Create `screens/devices/index.tsx`:
   - List paired devices (FlatList)
   - Each device: name, type, last seen, active status
2. Create `screens/devices/pair.tsx`:
   - QR code scanner (expo-camera with barcode scanning)
   - Camera permission request
   - Manual code entry fallback (text input)
   - Pairing confirmation screen
3. Create `screens/devices/[id].tsx` — Device settings:
   - Screensaver interval picker
   - Theme selection
   - Display preferences
4. Use existing `device_links` table and pairing API
5. A11y: scanner has manual entry alternative
**Output:** Device pairing and management
**Acceptance Criteria:**
- QR code scanning pairs device
- Manual code entry works as accessible fallback
- Paired devices listed with status
- Device settings controllable from mobile
- A11y verified

### Task 4.3 — Notification Preferences
**Agent:** mobile-ui
**Dependencies:** Task 4.1
**Steps:**
1. Create `screens/settings/notifications.tsx`
2. Toggle: event reminders (on/off)
3. Default reminder time: picker (5, 10, 15, 30, 60 minutes)
4. Toggle: task digest (on/off)
5. Task digest time: time picker
6. Quiet hours: start/end time pickers
7. Persist to `notification_preferences` table via Supabase
8. A11y: all toggles and pickers labeled
**Output:** Notification preferences screen
**Acceptance Criteria:**
- All toggles and pickers work
- Preferences persist across sessions
- Changes reflected in notification delivery behavior
- A11y verified

---

## Phase 5: Polish

### Task 5.1 — Advanced Offline Support
**Agent:** mobile
**Dependencies:** Phase 2, Phase 3 (SQLite base from Task 1.4/2.1)
**Steps:**
1. Extend SQLite sync engine:
   - Full offline CRUD for events, tasks, lists, list_items
   - Network status detection via `@react-native-community/netinfo`
   - Automatic queue flush on reconnect
2. Network status indicator in header bar
3. Pending sync count badge on relevant tabs
4. Manual conflict resolution UI:
   - Show field-level diff when conflicts detected
   - User can pick local or remote value per field
   - "Accept all local" / "Accept all remote" shortcuts
5. SQLite schema migration system:
   - Version integer stored in SQLite pragma
   - Migration functions run on app launch if version mismatch
6. Write integration tests for offline → online sync cycle
**Output:** Robust offline support with conflict resolution UI
**Acceptance Criteria:**
- App fully functional without network (read + write)
- Pending mutations sync correctly on reconnect
- No data loss across offline/online transitions
- Field-level conflict resolution UI works
- SQLite migrations run correctly on app update
- User informed of network status

### Task 5.2 — iOS-Specific Features
**Agent:** native-ios
**Dependencies:** Phase 2
**Steps:**
1. **Evaluate expo-widgets maturity:**
   - If stable: implement widget in Expo managed workflow
   - If unstable: implement as native SwiftUI WidgetKit extension (requires dev-client, not full eject)
2. Today widget: shows next 3-5 events
   - App Group for shared data (Supabase session + event cache)
   - Widget refreshes on timeline schedule (every 15 min)
   - Tap event → deep link `skylite://event/{id}`
3. Haptic feedback on all interactive elements (expo-haptics)
4. **Deferred to v1.1:** Live Activities, Siri Shortcuts, Share extension
**Output:** iOS home screen widget
**Acceptance Criteria:**
- Widget shows today's upcoming events
- Data refreshes periodically
- Tapping event opens app to correct screen
- Falls back gracefully if widget API unavailable

### Task 5.3 — Android-Specific Features
**Agent:** native-android
**Dependencies:** Phase 2
**Steps:**
1. **Evaluate expo-widgets maturity** (same as iOS task)
2. Today widget: shows next 3-5 events
   - Material You dynamic theming
   - Widget refreshes periodically
   - Tap → deep link to event
3. **Notification channels:** Create channels per type (reminders, digest, activity)
4. **Back button handling:** Verify Expo Router handles hardware/gesture back correctly on all screens. Add explicit `router.back()` where needed.
5. **Deferred to v1.1:** Quick Settings tile
**Output:** Android home screen widget + notification channels + back button handling
**Acceptance Criteria:**
- Widget shows today's events with Material You theming
- Notification channels created and assigned correctly
- Hardware back button works correctly on all screens
- Falls back gracefully if widget API unavailable

### Task 5.4 — Theming & Branding
**Agent:** mobile-ui
**Dependencies:** Task 1.3
**Steps:**
1. Create theme system: Light, Dark, System (auto-detect)
2. Color palette from web app (extracted to shared constants)
3. Typography: DM Sans for body, system font fallback for headings (or bundle Lora if size acceptable)
4. App icon: multiple sizes for iOS + Android adaptive icon
5. Splash screen with OpenSlate branding (expo-splash-screen)
6. **iPad safe area handling:**
   - Max content width: 600px on large screens
   - Safe area insets on all screens
   - No layout breaks on iPad
7. Skeleton loading screens for all data views
8. Pull-to-refresh on all lists (TanStack Query refetch)
**Output:** Polished visual identity with theme support
**Acceptance Criteria:**
- Light/Dark/System themes work correctly
- App icon looks professional at all sizes
- Splash screen displays during load
- iPad renders without layout breaks
- Skeleton screens show during loading
- Pull-to-refresh triggers data refetch

---

## Phase 6: Testing & CI/CD

### Task 6.1 — Test Suite Completion
**Agent:** testing
**Dependencies:** All previous phases (unit tests written per-phase; this task adds E2E + coverage)
**Steps:**
1. Verify Jest + React Native Testing Library config (set up in Task 1.3)
2. Audit unit test coverage — fill gaps to reach 80%+ coverage
3. Configure Detox for E2E testing:
   - Create EAS Build profile `"detox"` in `eas.json` with debug flags
   - E2E tests run locally or on **macOS CI runners** (require simulator)
   - E2E tests are NOT in the standard PR pipeline — run nightly or on release branches
4. Write E2E test flows:
   - Login → view calendar → create event → verify in list → edit → delete
   - Login → create task → complete → verify stars earned
   - Login → create list → add items → check items
   - Login → settings → notification preferences → save
5. **Accessibility audit:**
   - VoiceOver walkthrough: login → calendar → create event → tasks → lists
   - TalkBack walkthrough: same flow
   - Fix any a11y issues found
6. Manual testing matrix: iOS 17+ (iPhone 14, 15, 16), Android 13+ (Pixel 6, Samsung S22)
**Output:** Comprehensive test suite with E2E coverage and a11y audit
**Acceptance Criteria:**
- Unit test coverage ≥ 80%
- E2E tests pass on iOS simulator and Android emulator
- A11y audit completed with all issues resolved
- Tests run in CI

### Task 6.2 — CI/CD Pipeline
**Agent:** infra
**Dependencies:** Task 1.3
**Steps:**
1. Create `.github/workflows/mobile-pr.yml`:
   - Trigger: PR touching `apps/mobile/**` or `packages/shared/**`
   - Jobs: install, lint, typecheck, unit tests
2. Create `.github/workflows/mobile-build.yml`:
   - Trigger: push to main
   - Jobs: EAS Build (iOS + Android production profiles)
3. Create `.github/workflows/mobile-preview.yml`:
   - Trigger: PR with `mobile` label
   - Jobs: EAS Update preview build, post QR code as PR comment
4. Configure EAS Update for OTA JS-only updates:
   - Use channels: `production`, `staging`
   - Staged rollout: deploy to `staging` first, promote to `production` after verification
   - **Rollback procedure:** `eas update:rollback --channel production` to revert bad JS bundle
   - Monitor Sentry crash rate after OTA deploy — if >1% crash rate, auto-alert and manual rollback
5. Configure EAS Submit for store uploads
**Output:** Automated CI/CD pipeline
**Acceptance Criteria:**
- PRs run lint + typecheck + tests automatically
- Merges to main trigger production builds
- Preview builds available via QR in PR comments
- OTA updates deployable without store submission

### Task 6.3 — App Store Preparation
**Agent:** mobile
**Dependencies:** All previous phases
**Steps:**
1. Create App Store Connect listing:
   - App name, subtitle, keywords
   - Screenshots: iPhone 6.7" (required), iPhone 6.1" (required), iPad (optional but recommended)
   - App preview video (optional)
   - Privacy policy URL
   - Category: Productivity
2. Create Google Play Console listing:
   - Similar metadata
   - Feature graphic
   - Screenshots for phone
   - Privacy policy URL
   - Content rating questionnaire
3. **Verify required features:**
   - [ ] Apple Sign-In works
   - [ ] Account deletion works
   - [ ] ATT prompt shown (if analytics active)
   - [ ] No private API usage
   - [ ] All permissions have usage descriptions
4. Submit to TestFlight (iOS) + internal testing track (Android)
5. Address any review feedback
6. Submit for public release
**Output:** Apps submitted and approved on both stores
**Acceptance Criteria:**
- TestFlight build available for iOS beta testing
- Internal track build available for Android beta testing
- Store listings complete with screenshots and metadata
- Both apps approved for public release

### Task 6.4 — Monitoring & Force Update
**Agent:** infra
**Dependencies:** Task 1.7 (app_config table)
**Steps:**
1. Configure Sentry for React Native:
   - Source map upload in EAS Build
   - Error boundary component
   - Performance monitoring
2. Configure PostHog:
   - Event taxonomy (see roadmap)
   - ATT check before init on iOS
3. Create force-update check:
   - On app launch: fetch `app_config.min_app_version` from Supabase
   - Compare with current app version
   - If outdated: show blocking modal with "Update" button (→ App Store / Play Store link)
4. Create `components/ForceUpdateModal.tsx`
**Output:** Monitoring + force update infrastructure
**Acceptance Criteria:**
- Crashes reported to Sentry with source maps
- Analytics events track per taxonomy
- Force update modal blocks outdated app versions
- ATT respected on iOS

---

## Dependency Graph (Corrected)

```
Phase 1:
  1.1 (monorepo) ──→ 1.2 (shared pkg) ─┐
  1.1 ──→ 1.3 (expo scaffold) ──────────┤
                                         ↓
                                   1.4 (supabase client)
                                         │
                                    ┌────┴────┐
                                    ↓         ↓
                              1.5 (auth)   2.1 (data layer) ← sequential, NOT parallel
                                    │         │
                                    ↓         ↓
  1.6 (edge functions) ── parallel ──   2.2-2.5 (views, parallel)
  1.7 (migrations) ── parallel ──       2.6 (event form, parallel with views)
                                         │
                                    1.5 + 2.1 ──→ 2.7 (calendar sync)

Phase 3 (after 1.4, parallel with Phase 2):
  3.1 (tasks), 3.2 (lists) ── parallel ──
  3.3 (meals) ── depends on 1.4 + 1.6 ──

Phase 4 (after 1.6 + 1.7):
  4.1 (push) ──→ 4.3 (notification prefs)
  4.2 (device pairing) ── parallel ──

Phase 5 (after Phase 2-3):
  5.1, 5.2, 5.3, 5.4 ── all parallel ──

Phase 6 (after all):
  6.1 (testing), 6.2 (CI/CD), 6.4 (monitoring) ── parallel ──→ 6.3 (app store)
```

---

## Parallelization Strategy for Subagent Swarm (Corrected)

**Wave 1 (parallel):**
- Agent A: Task 1.1 (monorepo setup)
- Agent B: Task 1.6 (edge functions)
- Agent C: Task 1.7 (database migrations)

**Wave 2 (after 1.1, parallel):**
- Agent A: Task 1.2 (shared package extraction)
- Agent B: Task 1.3 (expo scaffold)

**Wave 3 (after 1.2 + 1.3, SEQUENTIAL):**
- Agent A: Task 1.4 (supabase client + SQLite + TanStack Query)
- Then: Task 1.5 (auth screens) — depends on 1.4

**Wave 4 (after 1.4, parallel):**
- Agent A: Task 2.1 (calendar data layer) — depends on 1.4
- Agent B: Task 3.1 (tasks) — depends on 1.4
- Agent C: Task 3.2 (lists) — depends on 1.4

**Wave 5 (after 2.1 + 1.5, max parallelism):**
- Agent A: Task 2.2 (month view)
- Agent B: Task 2.3 (week view)
- Agent C: Task 2.4 (day view)
- Agent D: Task 2.5 (schedule view)
- Agent E: Task 2.6 (event form)
- Agent F: Task 2.7 (calendar sync) — depends on 1.5 + 2.1
- Agent G: Task 3.3 (meals) — depends on 1.4 + 1.6

**Wave 6 (after Wave 5):**
- Agent A: Task 4.1 (push notifications) — depends on 1.6 + 1.7
- Agent B: Task 4.2 (device pairing)
- Agent C: Task 5.4 (theming & branding)

**Wave 7 (after Wave 6):**
- Agent A: Task 5.1 (advanced offline)
- Agent B: Task 5.2 (iOS widgets)
- Agent C: Task 5.3 (Android widgets)
- Agent D: Task 4.3 (notification prefs) — depends on 4.1
- Agent E: Task 5.5 (a11y audit pass)

**Wave 8 (after all, parallel):**
- Agent A: Task 6.1 (test suite completion)
- Agent B: Task 6.2 (CI/CD pipeline)
- Agent C: Task 6.4 (monitoring + force update)

**Wave 9 (after Wave 8):**
- Agent A: Task 6.3 (app store submission)

**Total timeline: 18 weeks** (including 2-week buffer between Phase 5 and Phase 6)
