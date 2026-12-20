# Skylite Mobile App — Technical Roadmap (v2)

## Product Vision

Skylite is a large-format digital family calendar displayed in the home. The mobile apps (iOS + Android) serve as companion devices that let household members:
- View and manage the shared family calendar
- Create, edit, and delete events with recurrence support
- Sync external calendars (Google, Outlook)
- Manage tasks, lists, meals, and grocery integrations
- Receive native push notifications for reminders
- Pair and control wall display devices
- Access the rewards/star system

The mobile apps are **not** a replacement for the wall display — they are the remote control and input mechanism.

---

## Architecture Decision: React Native with Expo

### Why React Native + Expo (not Flutter, not separate native)

| Factor | Decision |
|--------|----------|
| **Existing codebase** | Next.js + TypeScript — React Native shares TypeScript, React paradigms, and can reuse business logic |
| **Supabase SDK** | `@supabase/supabase-js` works identically in React Native |
| **Code sharing** | Types (`database.ts`), validation logic, recurrence helpers (`recurrence.ts`), time utilities can be shared via a monorepo |
| **Team velocity** | Single codebase for both platforms; Expo handles native modules, OTA updates, and build tooling |
| **Native capabilities** | Expo provides calendar access, push notifications (APNs/FCM), biometrics, deep linking |
| **PWA overlap** | Existing responsive components inform mobile UX but are not reused (native navigation + gestures needed) |

### Version Matrix

| Dependency | Version | Notes |
|-----------|---------|-------|
| Expo SDK | 52+ | Ships with React Native 0.76+ (New Architecture) |
| React Native | 0.76+ | Fabric renderer enabled by default |
| react-native-reanimated | 3.16+ | Compatible with RN 0.76 |
| react-native-gesture-handler | 2.20+ | Compatible with RN 0.76 |
| @supabase/supabase-js | 2.x | Same as web |
| rrule | 2.8+ | Same as web |
| expo-secure-store | 13+ | 2KB value limit on Android — validated for Supabase JWTs |

### Monorepo Structure

```
skylite/
├── apps/
│   ├── web/              ← Current Next.js app (moved)
│   └── mobile/           ← New Expo React Native app
├── packages/
│   ├── shared/           ← Shared TypeScript types, utils, constants
│   │   ├── types/        ← database.ts, event models
│   │   ├── utils/        ← recurrence.ts, time helpers, timezone, validation
│   │   └── constants/    ← colors, roles, meal types
│   └── supabase/         ← Shared Supabase client config
├── supabase/             ← Migrations (unchanged)
│   └── functions/        ← Edge Functions
├── docs/                 ← This roadmap + design docs
└── package.json          ← Workspace root (pnpm/turborepo)
```

### Client State Management

**TanStack Query (React Query)** is the client data/cache layer for the mobile app:
- Query caching with automatic background refetch
- Stale-while-revalidate for fast UI
- Infinite queries for paginated event loading
- Devtools for debugging cache state

**Offline Mutation Architecture (SQLite-driven):**
The SQLite offline queue is the **single source of truth** for pending mutations. TanStack Query does NOT manage its own optimistic state independently — instead:
1. User action → write mutation to SQLite queue → update SQLite local cache
2. TanStack Query reads from SQLite cache (always reflects optimistic state)
3. Network available → flush SQLite queue to Supabase → on success, mark queue entry as synced
4. On Supabase error → mark queue entry as failed → surface to user
5. TanStack Query never rolls back independently — only SQLite queue operations drive state

This prevents ghost state from TanStack/SQLite desynchronization.

All Supabase data hooks (`useEvents`, `useTasks`, `useLists`, etc.) wrap TanStack Query queries. Supabase Realtime triggers query invalidation (not direct state updates).

### Image Loading

Use `expo-image` (not React Native's `Image`) for all image rendering:
- Automatic disk + memory caching
- Blurhash placeholder support
- Progressive loading for avatars, recipe images, Kroger product images
- Better performance than RN Image on both platforms

---

## API Strategy: Direct Supabase + Edge Functions

The current web app uses Next.js Server Actions (direct DB calls). Mobile apps use the Supabase client SDK directly.

**Decision: Direct Supabase + Edge Functions** (no custom REST API)
- Auth: `supabase.auth.signInWithOAuth()` / `signInWithPassword()`
- CRUD: `supabase.from('events').select()` / `.insert()` / `.update()` / `.delete()`
- RLS policies already handle authorization
- Edge Functions for: AI recipes, Kroger API proxy, weather proxy, push notification dispatch
- Real-time: `supabase.channel('events').on('postgres_changes', ...)` for live updates

**Edge Function Security:**
- All Edge Functions verify `Authorization: Bearer` JWT token
- Extract `household_id` from JWT claims
- Per-household rate limits: 10 AI recipe calls/day, 100 Kroger searches/day, 60 weather calls/hour
- Edge Functions use Supabase service role key for DB access where needed

**Supabase Realtime Channel Scoping:**
- Realtime `postgres_changes` does NOT support arbitrary column filters reliably — RLS is the enforcement layer
- When a client subscribes to `events` changes, Supabase RLS ensures they only receive rows where `household_id` matches their membership
- No client-side filter parameter needed; RLS handles scoping automatically
- Verify during Phase 1 integration testing that RLS correctly scopes Realtime events; if not, add client-side filtering as fallback

**EAS Build Secrets Management:**
- Historical: this plan once set the Supabase URL and anon key as EAS Secrets. The mobile app no longer reads them (it is local first); the only variable it needs is `EXPO_PUBLIC_EAS_PROJECT_ID`
- NEVER hardcode keys in `app.config.ts` — always use EAS env vars or `.env` files excluded from git
- Edge Function secrets (ANTHROPIC_API_KEY, etc.) configured via Supabase Dashboard → Edge Function Settings
- CI (GitHub Actions): use `EXPO_TOKEN` secret for EAS CLI authentication

**Why not a custom REST API:**
- RLS provides authorization at the DB layer — duplicating in an API is unnecessary overhead
- Supabase client handles auth, token refresh, and Realtime natively
- Edge Functions handle the few server-side-only operations (API proxies with secrets)

---

## Timezone Strategy

**Critical design decision** — timezone handling is the single hardest problem in calendar apps.

### Storage
- All events stored as `timestamptz` (UTC) in PostgreSQL
- Household has a `timezone` field (e.g., `America/Denver`)

### Display
- **Default:** All events display in the household's timezone (the "home" timezone)
- **Rationale:** This is a family calendar for the home — events should always show in the home's local time
- Member devices detect their local timezone but do NOT adjust event display — the household timezone is canonical
- Exception: If a member explicitly enables "Show in my timezone" in settings (v2 feature), convert for display only

### DST Handling
- Recurring events: store RRULE with `DTSTART` in household timezone, expand using `rrule` library with timezone support
- DST transitions: events at 2:30 AM during spring-forward should show at 3:30 AM (use `luxon` or `date-fns-tz` for reliable conversion)
- All-day events: no timezone conversion needed (date-only, no time component)

### Time Utilities (shared package)
```typescript
// packages/shared/src/utils/timezone.ts
toHouseholdTime(utcDate: Date, householdTz: string): Date
toUTC(localDate: Date, householdTz: string): Date
formatEventTime(event: Event, householdTz: string, format: string): string
isDSTTransition(date: Date, tz: string): boolean
```

---

## Deep Link URL Scheme

```
skylite://                              → Open app (calendar view)
skylite://auth/callback                 → OAuth callback
skylite://event/{id}                    → Open event detail
skylite://event/new?date={ISO}          → Create event on date
skylite://task/{id}                     → Open task detail
skylite://list/{id}                     → Open list detail
skylite://meal/{date}                   → Open meal plan for date
skylite://recipe/{id}                   → Open recipe detail
skylite://invite/{token}                → Accept household invite
skylite://device/pair?code={code}       → Pair device
skylite://settings                      → Open settings
skylite://rewards                       → Open rewards
```

Push notifications include deep link URLs for direct navigation to the relevant screen.

---

## Phase 1: Foundation (Weeks 1-4)

### 1.1 Monorepo Setup
- Initialize pnpm workspaces + Turborepo
- Move existing Next.js app to `apps/web/` (preserve git history)
- Create `packages/shared/` with extracted types and utils
- Create `apps/mobile/` with Expo SDK 52+
- Configure shared TypeScript paths
- **Smoke test gate:** Verify Vercel preview deploy works before proceeding
- **Rollback plan:** Keep pre-monorepo branch tagged for emergency revert

### 1.2 Shared Package Extraction
- Extract `types/database.ts`, `types/events.ts` (new EventInstance, CalendarView types)
- Extract `utils/recurrence.ts`, `utils/time.ts`, `utils/timezone.ts` (new)
- Extract `constants/colors.ts`, `constants/index.ts`
- Update `apps/web/` imports to use `@skylite/shared`

### 1.3 Expo App Scaffold
- Initialize Expo project with TypeScript template
- Configure Expo Router with file-based routing
- Set up navigation: `(tabs)/calendar`, `(tabs)/tasks`, `(tabs)/lists`, `(tabs)/meals`, `(tabs)/more`
- Install and pin dependencies (see Version Matrix above)
- Configure `app.config.ts`: bundle ID `com.openslate.app`, deep linking scheme `skylite://`
- Set up EAS Build profiles (development, preview, production)
- **EAS Build:** Use paid priority queue for development velocity
- Configure TanStack Query provider at app root

### 1.4 Supabase Client (Mobile)
- Configure Supabase client with `expo-secure-store` adapter (validated for JWT size < 2KB)
- `detectSessionInUrl: false` (critical for mobile)
- Auth context provider with session state
- **Session expiry handling:** Detect expired/invalid refresh token → redirect to login with "Session expired" message. Listen to `supabase.auth.onAuthStateChange` for `TOKEN_REFRESHED` and `SIGNED_OUT` events.
- TanStack Query hooks reading from SQLite cache (optimistic state from offline queue)
- Realtime subscription manager (connect on foreground, disconnect on background via RLS scoping)
- **Token storage:** Chunked SecureStore adapter with max-chunk-count sentinel (MAX_CHUNKS = 10) to prevent infinite cleanup loops

### 1.5 Authentication
- **Apple Sign-In** (required for App Store — non-negotiable)
- **Google OAuth with PKCE flow** via `expo-web-browser`:
  ```typescript
  const { data } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: 'skylite://auth/callback',
      skipBrowserRedirect: true,
      queryParams: { prompt: 'consent' },
    },
  })
  // Open data.url in expo-web-browser
  // Handle redirect back via deep link
  ```
- Email/password login + registration
- Password reset flow
- Household invite acceptance via deep link (`skylite://invite/{token}`)
- Auth guard: redirect unauthenticated users to login
- Biometric unlock option (FaceID/TouchID via `expo-local-authentication`)
- **Parental lock:** PIN entry screen for child-restricted actions (settings changes, reward redemptions) using existing `parental_lock_pin_hash`
- **iOS App Tracking Transparency:** Show ATT prompt before analytics initialization

### 1.6 Supabase Edge Functions
- `ai-recipe`: Anthropic API proxy with auth validation + 10 calls/day/household rate limit
- `weather`: OpenWeather API proxy with 15-min in-memory cache
- `kroger-proxy`: Kroger OAuth token refresh, product search, add-to-cart
- `send-push`: Unified push sender — routes to web-push (web) or Expo Push API (mobile) with batch support (max 100 per Expo API call)
- All functions: JWT verification, household_id extraction, error handling with structured error responses
- **Not included:** `calendar-sync-trigger` — calendar sync remains a Supabase cron job (existing `sync_interval_minutes` design)

### 1.7 Account Deletion (App Store / Play Store requirement)
- Add "Delete Account" option in settings
- Cascade delete: member record, push subscriptions, notification preferences
- Supabase Auth user deletion via admin API (Edge Function)
- Confirmation dialog with re-authentication required
- 30-day grace period option (soft delete)

---

## Phase 2: Core Calendar (Weeks 5-8)

### 2.1 Calendar Data Layer
- TanStack Query hooks for event fetching with 1-month window pagination
- Prefetch adjacent months for smooth navigation
- Expand recurring events client-side using shared `expandRecurringEvents()`
- Merge local events with synced_events into unified `EventInstance[]`
- **SQLite local cache from day one** (not deferred to Phase 5):
  - `expo-sqlite` for events, tasks, lists
  - Write to SQLite on every successful Supabase fetch
  - Read from SQLite immediately, then update from network (stale-while-revalidate)
  - Offline mutation queue in SQLite (not AsyncStorage)
  - Local SQLite schema versioning with migration functions
- Supabase Realtime subscription scoped to `household_id` (via RLS)
  - Debounce UI updates (100ms) to batch rapid changes
  - Invalidate TanStack Query cache on realtime event
- AppState listener: reconnect Realtime on foreground, disconnect on background
- **Pagination:** Fetch events in 1-month windows. For schedule view, use cursor-based infinite query.

### 2.2 Calendar Views

**Month View:**
- 7-column grid, 5-6 rows
- Event dots with member colors (up to 3 dots + "+N more")
- **Multi-day events:** spanning bar across cells (not just dots)
- Swipe left/right to navigate months (gesture handler + reanimated, 60fps target)
- Tap date → day view. Long press → quick-create event.
- Today highlight

**Week View:**
- 24-hour vertical grid × 7 days horizontal
- Event blocks positioned by start/end time with member color
- All-day events in top section
- Overlapping events display side-by-side (layout algorithm)
- Current time indicator (red line, updates every minute)
- Swipe for week navigation, pinch-to-zoom hour height
- Tap event → detail. Tap empty slot → create event.
- **Long-press + drag to create** new event (set duration by drag distance)
- Long-press + drag to reschedule existing events
- **FlatList virtualization** for smooth scrolling with many events

**Day View:**
- Hourly timeline (scrollable)
- Event cards: title, time, location, member color/avatar
- All-day events section at top
- Swipe for day navigation
- Tap event → detail. Tap empty → create.
- Current time indicator

**Schedule (Agenda) View:**
- Scrolling list grouped by date with sticky headers
- Infinite scroll with TanStack Query infinite query
- Empty days show placeholder
- Tap event → detail

### 2.3 Event Form (Create/Edit)
- Title (required), description (multiline)
- All-day toggle
- Start date picker (native), start time picker (5-minute intervals, scrollable wheel)
- End date/time auto-calculated from household default duration setting
- Duration quick-select: 15m, 30m, 45m, 1h, 1.5h, 2h
- Auto-bump end date on midnight crossing (shared logic)
- Location (text input)
- Member assignment (picker with colors/avatars)
- Color override (palette picker)
- Reminder: none, 5, 10, 15, 30, 60 minutes
- **Recurrence builder:**
  - Frequency: none, daily, weekly, monthly, yearly
  - Interval: every N [units]
  - By day: weekday checkboxes (when weekly)
  - Until: date or count
- **Recurring event edit modes:**
  - "Edit this event only" → create exception instance (`recurrence_parent_id`)
  - "Edit this and all following" → split recurrence at this date
  - "Edit all events" → modify the parent event's RRULE
  - Delete supports same three modes
- All times display in household timezone (see Timezone Strategy)
- Haptic feedback on save (expo-haptics)

### 2.4 External Calendar Sync
- Connected calendars list with sync status + last synced timestamp
- Google Calendar OAuth (PKCE via expo-web-browser)
- Outlook Calendar OAuth (PKCE via expo-web-browser)
- Per-calendar active/inactive toggle
- Manual "Sync Now" action
- Disconnect with confirmation
- Synced events visually differentiated (dimmed, read-only badge)

### 2.5 Conflict Resolution
- **Field-level merging** for concurrent edits:
  - Compare `updated_at` per field, not per row
  - If Parent A changes title and Parent B changes time, merge both changes
  - If both change the same field, last-write-wins with toast notification showing the conflict
- Toast notification on conflict: "Event updated by [member name]"
- Conflict log entries written to `sync_conflict_log` for audit
- Phase 5 adds manual conflict resolution UI for complex cases

---

## Phase 3: Tasks, Lists & Meals (Weeks 7-9, parallel with Phase 2)

### 3.1 Tasks
- TanStack Query hooks for task CRUD + star earning
- Task list with filters: assigned to me, all, by category
- Task card: title, assignee avatar, stars, recurrence badge
- Create/edit form
- Swipe-right-to-complete gesture (gesture handler)
- Star earned animation (reanimated spring animation)
- Realtime subscription for task updates

### 3.2 Shopping Lists
- Lists overview + list detail with checkable items
- Add item via text input
- Drag-to-reorder (gesture handler + reanimated)
- Swipe-to-delete item
- Kroger product search inline (via Edge Function)
- "Add all to Kroger cart" action
- Share list via deep link (`skylite://list/{id}`)

### 3.3 Meal Planning
- Week grid (date × meal type: breakfast/lunch/dinner/snack)
- Assign recipe to meal slot
- AI recipe generation via `ai-recipe` Edge Function
- Recipe detail: ingredients + instructions
- "Add ingredients to shopping list" action
- Meal planning carousel (swipe through weeks)

---

## Phase 4: Notifications & Device Pairing (Weeks 10-11)

### 4.1 Native Push Notifications
- **iOS:** APNs via Expo Push Notifications
- **Android:** FCM via Expo Push Notifications
- **Android 13+:** Request `POST_NOTIFICATIONS` runtime permission explicitly
- Register Expo push token with Supabase (extended `push_subscriptions` table)
- Notification types: event reminders, task digest, household activity
- Notification tap → deep link to relevant screen (e.g., `skylite://event/{id}`)
- Badge count management
- Quiet hours support

### 4.2 Migration: Push Infrastructure
```sql
-- 00018_mobile_push.sql
ALTER TABLE push_subscriptions ADD COLUMN platform text DEFAULT 'web'
  CHECK (platform IN ('web', 'ios', 'android'));
ALTER TABLE push_subscriptions ADD COLUMN expo_push_token text;
ALTER TABLE push_subscriptions ADD COLUMN device_id text;
-- Allow null endpoint for mobile (web-push only field)
ALTER TABLE push_subscriptions ALTER COLUMN endpoint DROP NOT NULL;
```

### 4.3 Device Pairing
- QR code scanner (expo-camera) to pair with wall display
- Manual pairing code entry fallback
- Paired device list with status (last seen, active/inactive)
- Control wall display settings: screensaver interval, theme

### 4.4 Notification Preferences
- Event reminders toggle + default reminder time
- Task digest toggle + digest time
- Quiet hours start/end
- Persist to `notification_preferences` table

---

## Phase 5: Polish & Platform Features (Weeks 12-14)

### 5.1 Advanced Offline Support
- SQLite sync engine refinement (base layer established in Phase 2)
- Full offline CRUD for events, tasks, lists
- Network status indicator in header
- Pending sync count badge
- Manual conflict resolution UI for complex cases (field-level diff viewer)
- **SQLite schema versioning:** integer version number with migration functions per version bump

### 5.2 iOS-Specific Features
- **Widgets:** Evaluate `expo-widgets` maturity. If immature, defer to v1.1 and implement as native SwiftUI extension requiring bare workflow eject for widget target only.
  - Today widget: next 3-5 events via App Group shared data
  - Tap → deep link to event
- Live Activities for ongoing events (v1.1 if complex)
- Siri Shortcuts: "Add event to Skylite" (v1.1)
- Haptic feedback on all interactive elements

### 5.3 Android-Specific Features
- **Widgets:** Evaluate `expo-widgets` maturity. If immature, implement via native Kotlin widget.
  - Today widget: next 3-5 events
  - Material You dynamic theming
- Notification channels (per notification type: reminders, digest, activity)
- **Back button handling:** Explicit back navigation in Expo Router for all screens
- Quick Settings tile: Add event (v1.1)

### 5.4 UX Polish
- Skeleton loading screens (all data views)
- Pull-to-refresh on all lists (invalidates TanStack Query cache)
- Theme support: Light, Dark, System
- **iPad safe area handling:** max content width constraints, safe area insets
- App icon and splash screen
- Adaptive icon for Android
- Onboarding flow: create household or join via invite
- Global error boundary with "Report Issue" action + retry
- **FlatList virtualization** on all long lists (events, tasks, list items)

### 5.5 Accessibility (Cross-Cutting)
- VoiceOver (iOS) and TalkBack (Android) labels on all interactive elements
- Minimum 44pt tap targets on all buttons
- Dynamic Type / font scaling support
- High contrast color ratios (WCAG AA minimum)
- Screen reader announcements for state changes (event created, task completed)
- Semantic heading hierarchy in all views
- **Note:** A11y is not a phase — it is a requirement on every UI task. This section documents the standards; each task's acceptance criteria must include a11y verification.

---

## Phase 6: Testing & Launch (Weeks 15-18)

### 6.1 Testing (shifted left — unit tests written alongside features)
- Jest + React Native Testing Library for unit/component tests
- Detox for E2E testing on simulators
  - **Detox runs locally or on macOS CI runners** (requires simulator; not in standard PR pipeline)
  - Separate EAS Build profile for Detox: `eas.json` → `"detox"` profile with debug flags
  - E2E tests NOT blocking on PRs — run nightly or on release branches
- Vitest for Edge Function tests
- Test coverage target: 80%+
- Manual testing matrix: iOS 17+ (iPhone 14+), Android 13+ (Pixel 6+, Samsung S22+)
- **Accessibility audit:** VoiceOver + TalkBack walkthrough of all screens

### 6.2 CI/CD
- GitHub Actions: lint, typecheck, test on PR (for `apps/mobile/**` or `packages/shared/**`)
- EAS Build on merge to main (iOS + Android)
- EAS Update for OTA JS-only changes:
  - Channels: `production`, `staging` (deploy to staging first, promote after verification)
  - Rollback: `eas update:rollback --channel production` for bad JS bundles
  - Monitor Sentry crash rate post-deploy — alert if >1%
- EAS Submit for store uploads
- Preview builds via EAS Update (QR code in PR comments)

### 6.3 App Store Submission
- App Store Connect + TestFlight beta
- Google Play Console + internal testing track
- Privacy policy, terms of service
- App Store screenshots and metadata
- Review guidelines compliance check
- **Account deletion** verified working (required by both stores)
- **Apple Sign-In** verified working (required)

### 6.4 Monitoring
- Sentry for crash reporting (crash-free rate target: 99.5%)
- PostHog for analytics with event taxonomy:
  - Screen views: `screen_viewed(screen_name)`
  - Event CRUD: `event_created`, `event_edited`, `event_deleted`
  - Feature adoption: `task_completed`, `grocery_searched`, `recipe_generated`
  - Error rates: `api_error(function, status_code)`
  - Performance: `cold_launch_ms`, `event_load_ms`
- **iOS:** ATT prompt before PostHog initialization
- Supabase dashboard for DB/Realtime performance
- Error boundary screens with "Report Issue" action
- **Force-update check:** On app launch, check minimum supported version against server config. Show blocking update screen if outdated.

---

## Database Migrations Required

| Migration | Purpose |
|-----------|---------|
| 00018_mobile_push.sql | Extend push_subscriptions for native push (platform, expo_push_token, device_id) |
| 00019_account_deletion.sql | Soft delete support: add `deleted_at` to members, cascade cleanup function |
| 00020_app_config.sql | Server-managed config: minimum app version, feature flags |

---

## Supabase Edge Functions Required

| Function | Purpose | Rate Limit |
|----------|---------|------------|
| `ai-recipe` | Anthropic API proxy for recipe generation | 10/day/household |
| `weather` | OpenWeather API proxy (15-min cache) | 60/hour/household |
| `kroger-proxy` | Kroger OAuth + product search + cart | 100 searches/day/household |
| `send-push` | Unified push: web-push + Expo Push API (batched) | N/A (internal) |
| `delete-account` | Account deletion with cascade cleanup | N/A (auth required) |

---

## Shared Package Contents (`packages/shared/`)

| Module | Source | Contents |
|--------|--------|----------|
| `types/database.ts` | Extracted from `src/types/database.ts` | Supabase generated types |
| `types/events.ts` | New | EventInstance, RecurrenceRule, CalendarView, EditMode types |
| `utils/recurrence.ts` | Extracted from `src/lib/recurrence.ts` | RRULE expansion, building, instance exceptions |
| `utils/time.ts` | Extracted from event-form helpers | 5-min interval generation, duration calc |
| `utils/timezone.ts` | New | toHouseholdTime, toUTC, formatEventTime, DST handling |
| `utils/colors.ts` | Extracted from member color logic | Member color palette, contrast utils |
| `constants/index.ts` | New | Roles, meal types, task categories, notification types, deep link paths |

---

## Risk Register

| Risk | Impact | Mitigation |
|------|--------|------------|
| **Monorepo migration breaks web deployment** | High | Isolated PR with Vercel preview verification gate. Pre-monorepo branch tagged for revert. |
| **Supabase Realtime connection limits** | High | Supabase Pro: 500 concurrent. At 10K households (~30K connections), need Enterprise or self-hosted. Budget and plan tier upgrade at 1K households. |
| **Offline sync data loss** | High | Field-level merge (not row-level last-write-wins). SQLite local cache from Phase 2. Conflict log for audit. Manual resolution UI in Phase 5. |
| **Apple Sign-In missing = App Store rejection** | High | Implemented in Phase 1 as non-negotiable requirement. |
| **OAuth PKCE not implemented = security vulnerability** | High | All mobile OAuth uses PKCE flow via expo-web-browser. No implicit grants. |
| **expo-secure-store 2KB limit breaks auth** | Medium | Validate JWT size in Phase 1. Chunked storage adapter as fallback. |
| **OAuth flows differ on mobile vs web** | Medium | Use expo-web-browser for all OAuth (not expo-auth-session). Test both platforms in Phase 1. |
| **Real-time sync battery drain** | Medium | Disconnect Realtime on background. Reconnect on foreground. No polling. |
| **EAS Build queue times (free tier)** | Medium | Use paid priority queue for development. Budget $99/mo for EAS. |
| **Expo SDK widget support immature** | Medium | Evaluate in Phase 5. Defer to v1.1 if expo-widgets is not production-ready. Native fallback documented. |
| **React Native version incompatibilities** | Medium | Pin all native module versions. Test on both platforms before each phase. |
| **App Store rejection (other reasons)** | Medium | Review Apple/Google guidelines in Phase 1. Account deletion, privacy policy, ATT all implemented. |
| **Kroger API deprecation/rate limits** | Low | Graceful degradation: show "Kroger unavailable" toast. Grocery features degrade to manual list only. |
| **Client-side recurrence expansion at scale** | Low | Paginate: expand only for visible date range. For agenda view, limit to 3-month lookahead. Server-side expansion via Edge Function for reports (v2). |

---

## Infrastructure Requirements

| Service | Tier | Purpose | Est. Cost |
|---------|------|---------|-----------|
| Supabase | Pro ($25/mo) | Database, Auth, Realtime, Storage, Edge Functions | $25/mo |
| Supabase | Enterprise | Required at 500+ concurrent Realtime connections | Contact sales |
| EAS Build | Priority ($99/mo) | Fast CI builds for mobile | $99/mo |
| Apple Developer | Individual ($99/yr) | App Store distribution | $99/yr |
| Google Play | One-time ($25) | Play Store distribution | $25 |
| Sentry | Free tier | Crash reporting (up to 5K events/mo) | Free |
| PostHog | Free tier | Analytics (up to 1M events/mo) | Free |

---

## Success Metrics

- App Store rating >= 4.5
- <3s cold launch to calendar view
- <500ms event creation round-trip
- Push notification delivery >95%
- Crash-free rate >99.5%
- Offline-to-online sync success >99%
- Accessibility: VoiceOver/TalkBack usable for all core flows
- Force-update adoption: >95% on latest version within 7 days

---

## Non-Goals (v1)

- Photo/media management in mobile app (stretch goal, v2)
- Wall display kiosk app (separate project)
- Apple Watch / Wear OS companion
- Tablet-optimized layouts (iPad safe area handling included, but no split-view layout)
- In-app purchases or subscription billing
- i18n / multi-language (architecture should support it, but v1 is English-only)
- Multi-account switching on single device (v2)

---

## Future Considerations (v2)

- i18n architecture (externalized strings from v1 onward)
- Multi-account / profile switching
- Tablet-optimized split-view layouts
- Server-side recurrence expansion for large date ranges
- Redis caching layer for Edge Functions
- Apple Watch companion
