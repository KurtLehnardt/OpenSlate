# Data disclosures — Play Data Safety and Apple Privacy Nutrition Labels

Two forms, one set of facts. Both are filled in below from the mobile app's
actual behaviour, with the evidence for each answer.

Verified against
[Play — Provide information for Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) ·
[Play — Account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111) ·
[Apple — App privacy details](https://developer.apple.com/app-store/app-privacy-details/).

---

## The governing facts

Everything below follows from these, each confirmed by reading the source:

1. **The mobile app's only network destinations are Supabase, Apple's Sign in
   with Apple endpoint, and Google's OAuth consent page.** There is not a
   single `fetch()` to any other host in `apps/mobile`.
2. **No analytics SDK is initialised.** `posthog-react-native` is in
   `package.json` and is imported by **nothing** — the only mention anywhere in
   the app is a comment in `lib/logger.ts` saying it is where PostHog *could*
   be wired up later. No Sentry, Firebase, Amplitude, Segment, Crashlytics, or
   `expo-insights` either.
3. **No tracking.** `requestTrackingPermissionsAsync` is never called. (This
   PR removed the `expo-tracking-transparency` plugin, its dependency, and the
   `NSUserTrackingUsageDescription` string precisely so the binary stops
   implying otherwise.)
4. **No location, camera, photo library, contacts, or device-calendar access.**
   None of the corresponding Expo modules is a dependency and none of the
   corresponding permissions or usage strings is declared.
5. **Errors never leave the device.** `ErrorBoundary` and `lib/logger.ts` write
   to `console` only.
6. **All traffic is HTTPS.** The single `http://` string in `apps/mobile` is
   user-facing help text in `components/rewards/RewardForm.tsx`.
7. **Photos, weather, Google/Outlook sync, and Kroger are web-dashboard
   features.** The mobile app contains no code for any of them.

> **Scope note.** Both forms describe the **app**. OpenSlate's web dashboard
> collects more (uploaded photos, connected-calendar contents, Kroger activity)
> and is covered by the privacy policy, but it is not part of this binary and
> does not belong in these forms. The one grey area — calendar events synced in
> on the web and then *displayed* in the app — is already covered, because
> those events are household content the app reads from OpenSlate's own backend,
> not data the app collects from a third party.

---

## Google Play — Data safety form

### Data collected

| Category | Data type | Collected | Shared | Ephemeral | Required or optional | Purposes | Evidence |
|---|---|---|---|---|---|---|---|
| Personal info | **Name** | Yes | No | No | **Required** | App functionality, Account management | `app/(auth)/signup.tsx` writes `user_metadata.name`; `members.name` is `NOT NULL` |
| Personal info | **Email address** | Yes | No | No | **Required** | App functionality, Account management | Email/password sign-up, `members.email`, `household_invites.email` |
| Personal info | **User IDs** | Yes | No | No | **Required** | App functionality, Account management | Supabase `auth.users.id` and `members.id` |
| Calendar | **Calendar events** | Yes | No | No | **Optional** | App functionality | `events` table — title, description, free-text location, start/end |
| App activity | **Other user-generated content** | Yes | No | No | **Optional** | App functionality | Tasks, list items, recipes, meal plans, rewards, household and member names |
| Device or other IDs | **Device or other IDs** | Yes | No | No | **Optional** | App functionality | Expo push token + `device_id` in `push_subscriptions`; see the note below |

**Nothing is shared.** "Shared" in Play's sense means transferred to a third
party for their own use; Supabase and Expo are processors acting on our
instructions, which Play treats as collection, not sharing.

### Notes on two judgement calls

**Calendar events.** Play's Calendar category is usually associated with
reading the *device* calendar, which OpenSlate does not do — there is no
`expo-calendar` dependency and no calendar permission. But the data type is
defined by what the data *is*, not where it came from, and OpenSlate stores
events with titles, notes, and times. Declaring it is the accurate reading.
Add a line to the Data safety description making clear the app does not read
the phone's own calendar, so a reviewer comparing the declaration against the
manifest is not confused by the absence of `READ_CALENDAR`.

**Device or other IDs.** The only identifier stored is the Expo push token,
plus a `device_id` that is literally `"${platform}-${token.slice(-8)}"` —
derived from the push token itself
(`hooks/usePushRegistration.ts`). It is **not** an advertising ID, IMEI, MAC
address, or Android ID; no hardware identifier is read anywhere.
There is a defensible argument that a messaging token used only for delivery
falls outside the category. **Declare it anyway.** Under-declaring is what gets
apps suspended; over-declaring a token whose sole purpose is App functionality
costs nothing.

### Data explicitly NOT collected — do not tick these

| Category | Why not |
|---|---|
| Location (approximate or precise) | No `expo-location`, no permission, no geolocation call. The household's city/postcode is typed by a user on the **web** dashboard. |
| Financial info | No payment SDK of any kind. `households.is_premium` is a manually flipped boolean. |
| Health and fitness | No such feature. |
| **Messages** | There is no chat feature and no messages table in the schema. |
| **Photos and videos** | The mobile app has no picker, no camera, no media-library permission. The profile "Change Avatar" button is literally a "Coming Soon" alert. Photos are a web feature. |
| Audio files | None. |
| Files and docs | Document import is web-only. |
| Contacts | No `expo-contacts`, no permission. |
| App activity → App interactions / In-app search history / Installed apps | No analytics instrumentation exists to collect them. |
| Web browsing history | None. |
| **App info and performance (crash logs, diagnostics)** | Errors go to the device console and nowhere else. |
| Personal info → Phone number, Address, Race and ethnicity, Political or religious beliefs, Sexual orientation | Never collected anywhere in the schema. |

### Security practices

| Question | Answer | Basis |
|---|---|---|
| Is all user data encrypted in transit? | **Yes** | Every request is HTTPS; Supabase sessions are held in the Android Keystore via `expo-secure-store`. |
| Can users request that their data is deleted? | **Yes** | In-app: More → Delete Account, with a typed "DELETE" confirmation (`app/(tabs)/more/index.tsx`), invoking the `delete-account` edge function. |
| Has the app undergone an independent security review? | **No** | Optional question; answer honestly. |
| Do you commit to Play's Families Policy? | **No** | See the target-audience warning in [`play-store-listing.md`](./play-store-listing.md). |

### ⛔ Blocker: Play requires a **web** deletion URL as well, and it does not exist

Play's account-deletion policy requires **both** an in-app path **and** a
publicly reachable URL where deletion can be requested, the latter clearly
referencing the app or developer name. Incomplete answers here **block
publishing and every subsequent update**.

OpenSlate has the in-app path. It has no deletion web page — and the web
dashboard has no delete-account UI at all
(`apps/web/src` contains no `deleteAccount` anywhere). Before submitting,
publish something at e.g. `https://skylite.app/delete-account` that names
OpenSlate, explains the in-app route, and gives an email address for people who
no longer have the app installed.

### ⚠️ Be careful how you describe what deletion does

The `delete-account` edge function **soft-deletes the member row** (sets
`deleted_at`), deletes push subscriptions and notification preferences, and
**hard-deletes the Supabase auth user**. It does **not** delete the household's
events, tasks, lists, recipes, or photos — those belong to the shared
household. `supabase/migrations/00022_account_deletion.sql` promises
"hard deletion after a 30-day grace period (handled by cron)" and **no such
cron exists in this repository**.

So: "users can request data deletion" is true. "All your data is deleted" is
**not** true, and claiming it in the deletion description or the privacy policy
would be a false statement in a compliance form. The privacy policy in this
directory already words this accurately; keep the Play description consistent
with it.

---

## Apple — App Privacy (Privacy Nutrition Labels)

Three buckets, which remain current.

### Data Used to Track You

**None.** Nothing is linked with third-party data for targeted advertising or
measurement, and nothing is shared with a data broker. There is no advertising
identifier, no ad SDK, and no analytics.

### Data Linked to You

| Category | Type | Purpose | Evidence |
|---|---|---|---|
| Contact Info | **Name** | App Functionality | `user_metadata.name`, `members.name` |
| Contact Info | **Email Address** | App Functionality | Sign-up, `members.email`, invite emails |
| Identifiers | **User ID** | App Functionality | Supabase user id / member id |
| Identifiers | **Device ID** | App Functionality | Expo push token and the token-derived `device_id`. Apple's Device ID type covers "other device-level ID", which this is. |
| User Content | **Other User Content** | App Functionality | Events, tasks, lists, recipes, meal plans, rewards, household names |

**Purpose is "App Functionality" for every row.** Do not tick Analytics,
Product Personalization, Advertising, or Developer's Advertising or Marketing —
no code does any of those.

### Data Not Linked to You

**None.** Everything OpenSlate stores is attached to an account.

### Do NOT declare

Precise or Coarse Location · Photos or Videos · Contacts · Health & Fitness ·
Financial Info / Payment Info / Purchase History · Sensitive Info · Browsing or
Search History · Advertising Data · Product Interaction / Other Usage Data ·
Crash Data / Performance Data / Other Diagnostic Data · Emails or Text Messages
· Audio Data.

Every one of these is a claim the code contradicts. The Diagnostics group is
the easiest to get wrong out of habit — OpenSlate ships **no** crash reporter.

### Account deletion — Guideline 5.1.1(v)

**Satisfied.** The app supports account creation, and it offers in-app account
deletion under More → Delete Account, behind a typed confirmation, which
permanently deletes the authentication record. Read the caveat above about what
survives, and be prepared to explain it if a reviewer asks.

### Nutrition labels can be updated without shipping a build

Apple: *"You may update your answers at any time, and you do not need to submit
an app update in order to change your answers."* That is not a licence to guess
— but it does mean that if analytics are added later, the label can be
corrected the day it ships rather than waiting for a release.

---

## Fix before either form is submitted

| # | Item | Impact |
|---|---|---|
| 1 | **Publish a web account-deletion page.** Play requires it in addition to the in-app path; missing it blocks publishing. | **Play blocker** |
| 2 | **Publish the privacy policy and terms pages** at `https://skylite.app/privacy` and `/terms`. Both stores require the policy in the listing and inside the app; `app/settings/about.tsx` already links to both. | **Both stores** |
| 3 | **Confirm the mobile Google OAuth scopes.** `lib/auth/google.ts` passes no `scopes`, so the effective grant is whatever the Supabase dashboard's Google provider is set to. If Calendar or Drive scopes were ever configured there, both forms above under-declare. | **Accuracy risk** |
| 4 | **Decide whether `posthog-react-native` stays as a dependency.** It is currently dead weight. If analytics are ever switched on, both forms need Analytics purposes added, Apple gains Product Interaction under Data Linked to You, and the privacy policy's "we do not run analytics" sentence becomes false. | Future accuracy |
| 5 | **Web-only, but worth knowing:** `apps/web/src/components/grocery/grocery-export-dialog.tsx` renders a QR code by putting the grocery checkout URL — cart contents included — into an `<img src>` on `api.qrserver.com`, disclosing it to an unaffiliated third party. It does not affect these mobile forms, but it does affect the privacy policy for the web product. | Web privacy |
