# Skylite Mobile App — Verification & Handoff Prompt

Use this prompt to onboard a new Claude session to verify and continue the mobile app work.

---

## Prompt

You are picking up an in-progress mobile app build for Skylite, a family calendar product. Your job is to verify the current state, identify any issues, and continue development.

### What is Skylite?
Skylite is a large-format digital family calendar displayed on a wall in the home. It runs as a Next.js web app deployed on Vercel. The mobile app (iOS + Android) is a companion that lets household members manage the calendar from their phones.

### What has been built
A complete React Native + Expo mobile app was built across Phases 1-5 by a swarm of parallel Claude agents. The work lives on branch `build/mobile-app-foundation` and is open as PR #11.

**PR:** https://github.com/KurtLehnardt/skylite/pull/11

**Branch:** `build/mobile-app-foundation` (39 commits ahead of main, 70 mobile app files)

**Worktree location:** `.claude/worktrees/mobile-app/`

### Architecture
- **Monorepo:** pnpm workspaces + Turborepo — web app at `apps/web/`, mobile at `apps/mobile/`
- **Shared package:** `@skylite/shared` — database types, recurrence utils, timezone helpers, time utils, constants, deep links
- **Mobile framework:** React Native 0.76+ with Expo SDK 52, Expo Router, New Architecture enabled
- **Data layer:** Supabase client → TanStack Query → SQLite offline cache
- **Offline:** SQLite mutation queue as single source of truth (TanStack Query reads from SQLite, never manages independent optimistic state)
- **Auth:** Apple Sign-In + Google PKCE OAuth + email/password + biometric unlock
- **Realtime:** Supabase Realtime with foreground/background lifecycle management
- **State:** TanStack Query for server state, React Context for auth/household

### What's in the mobile app (by phase)

**Phase 1 — Foundation:**
- Monorepo setup (pnpm + Turborepo)
- `@skylite/shared` package (types, recurrence, timezone, time, constants)
- Expo scaffold with tab navigation (Calendar, Tasks, Lists, Meals, More)
- Supabase client with chunked SecureStore adapter (Android 2KB workaround)
- Auth/Household contexts, Realtime hook, SQLite cache, offline queue
- Auth screens: login, signup, forgot-password, Google PKCE, Apple Sign-In, biometric, parental lock, onboarding
- 5 Supabase Edge Functions: ai-recipe, weather, kroger-proxy, send-push, delete-account
- 3 DB migrations: 00018 (mobile push), 00019 (account deletion), 00020 (app config)

**Phase 2 — Calendar:**
- 4 calendar views: MonthView, WeekView (with overlap algorithm), DayView, ScheduleView
- EventForm with recurrence builder, duration quick-select, recurring edit modes (this/following/all)
- Event data hooks (useEventsQuery, useEventMutations) with SQLite offline fallback
- Calendar tab with view switcher, FAB, Today button

**Phase 3 — Tasks, Lists, Meals:**
- Tasks: CRUD + swipe-to-complete + star gamification + filters
- Lists: Shopping lists with checkable items, swipe-to-delete
- Meals: Week grid (7 days × 4 meal types) + AI recipe generation via Edge Function
- Recipe detail with "add ingredients to list"

**Phase 4 — Notifications, Devices, Settings:**
- Push notification registration (Expo push tokens → push_subscriptions table)
- Device pairing (QR scanner + manual code entry)
- Notification preferences (reminders, digest, quiet hours)
- Rewards (star balance, redemption, reward cards)
- More tab with: profile, household settings, about, force update, account deletion

**Phase 5 — Polish:**
- Theme system (colors.ts, spacing.ts)
- Shared UI components (EmptyState, LoadingScreen)
- ErrorBoundary wrapping root Stack
- Accessibility: labels, roles, 44pt tap targets across all screens
- Type safety: zero `any` types, proper interfaces everywhere
- Network sync: NetInfo listener triggers offline queue flush on reconnect

### Review history
- **Architect review:** 9.8/10 (4 rounds: 7.6 → 9.3 → 9.5 → 9.8)
- **Expert mobile architect review:** 6.8/10 — found 10 critical/high issues
- **All 10 issues fixed:** SQL injection whitelist, push token registration, notification navigation, useWindowDimensions, SQLite read fallback, deduplicated Google OAuth, fixed import paths, NetInfo listener, stale closure fix, ErrorBoundary

### Known issues / tech debt
- Theme tokens (colors.ts, spacing.ts) are defined but not yet consumed by all screens — most still use inline hex values
- `crypto.randomUUID()` may need a polyfill for older Hermes runtimes
- Overlap algorithm in WeekView/DayView only compares against last item in group (not all)
- Calendar views don't use `toHouseholdTime` for timezone conversion yet
- No Detox E2E tests written yet
- No CI/CD pipeline configured yet
- EAS config has placeholder values (project ID, Apple ID) — needs real values before building

### Environment setup
The mobile app is local first and reads no Supabase credentials. The only variable it needs is `EXPO_PUBLIC_EAS_PROJECT_ID` in `apps/mobile/.env` (see `apps/mobile/.env.example`).

The web app `.env` is at the repo root.

### How to run
```bash
# From repo root
cd .claude/worktrees/mobile-app

# Install dependencies
pnpm install

# Run mobile app
cd apps/mobile
npx expo start
# Scan QR with iPhone → opens in Expo Go

# Run web app (if needed)
cd apps/web
npx next dev
```

### Web app known issue
Next.js 16 Turbopack has a bug with server action imports in client components. `turbopack: false` is set in `next.config.ts` on main. Do not re-enable Turbopack.

### Current state of main
- Main is clean and deployed to Vercel
- The Turbopack fix is the latest commit on main
- The mobile app work is on `build/mobile-app-foundation` (PR #11) — not yet merged to main

### What to verify
1. `pnpm install` succeeds from monorepo root
2. `npx expo start` launches in `apps/mobile/`
3. App renders in Expo Go with tab navigation
4. Login with email/password connects to Supabase
5. Calendar tab shows events from the database
6. Creating an event writes to Supabase
7. Tasks, Lists, Meals tabs render correctly
8. Settings/More tab renders with all menu items

### Next steps (prioritized)
1. **Test on real device** — verify all screens render and data flows work
2. **Apply DB migrations** (00018-00020) to the live Supabase instance
3. **Deploy Edge Functions** to Supabase
4. **Consume theme tokens** — refactor screens to use colors.ts/spacing.ts instead of inline hex
5. **Add timezone support** — use `toHouseholdTime` in all calendar view date comparisons
6. **Fix overlap algorithm** — proper interval tree in WeekView/DayView
7. **Set up EAS** — replace placeholder config values, create Apple Developer account
8. **TestFlight build** — first real build for iOS testing
9. **CI/CD** — GitHub Actions for lint/typecheck/test on PR
10. **E2E tests** — Detox test suite for critical flows

### Roadmap documents
The full technical roadmap and action plan are in the worktree:
- `.claude/worktrees/mobile-app/docs/mobile-roadmap.md`
- `.claude/worktrees/mobile-app/docs/mobile-action-plan.md`

These were architect-reviewed to 9.8/10 and contain the complete Phase 1-6 plan including phases not yet built (Phase 6: Testing & Launch).
