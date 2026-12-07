# OpenSlate mobile — zero to submitted

An ordered runbook. Follow it top to bottom; the ordering is load-bearing,
because one step has a **14-day clock** on it and several others cannot start
until a backend exists.

Everything in [`store/`](./store/) — listing copy, privacy policy, data-safety
answers, icon and screenshot specs, IAP analysis — is written and ready to
paste. This file is about getting from here to a build in review.

---

## Where things stand

### Done — no account required, already in the repository

| # | Item | Where |
|---|---|---|
| 1 | `eas.json` made **valid**. It was not: `eas build` failed schema validation before doing any work. | `eas.json` |
| 2 | `app.config.ts` cleaned: bogus `NOTIFICATIONS` Android permission removed, inert `autoVerify` removed, `expo-tracking-transparency` + `NSUserTrackingUsageDescription` removed (nothing ever called it), export-compliance declared | `app.config.ts` |
| 3 | `credentials/` gitignored so the Play service-account key cannot be committed | `.gitignore` |
| 4 | Full App Store listing copy, within every character limit | [`store/app-store-listing.md`](./store/app-store-listing.md) |
| 5 | Full Play listing copy, within every character limit | [`store/play-store-listing.md`](./store/play-store-listing.md) |
| 6 | Privacy policy, derived from the code | [`PRIVACY.md`](../../PRIVACY.md) (see [`store/privacy-policy.md`](./store/privacy-policy.md)) |
| 7 | Play Data Safety + Apple Privacy Nutrition Label answers, with evidence | [`store/data-safety.md`](./store/data-safety.md) |
| 8 | Icon and screenshot specifications, and an audit of current assets | [`store/assets-spec.md`](./store/assets-spec.md) |
| 9 | Apple IAP / Guideline 3.1.1 risk analysis and decision — **v1 ships ungated, no purchase surface** | [`store/IAP-ASSESSMENT.md`](./store/IAP-ASSESSMENT.md) |
| 10 | Age-rating questionnaire answers, including the new compulsory social-media questions | [`store/app-store-listing.md`](./store/app-store-listing.md) |

### Requires a human — nothing below can be automated away

| # | Blocker | Cost | Lead time |
|---|---|---|---|
| A | **A working backend.** The Supabase project was deleted. Nothing — sign-in, screenshots, demo account, testing — works until one exists. | Free tier | hours |
| B | **App icons.** Real icons exist (letter-S stopgap derived from the web icon); a designer-made mark is still open. | designer | days |
| C | **Privacy policy: done** (`PRIVACY.md`, linked from the About screen; have it reviewed first). **`https://skylite.app/terms` must still exist** if the listings reference it. | hosting | hours |
| D | **A public account-deletion page.** Play requires one *in addition to* the in-app path. | hosting | hours |
| E | **Expo account** — needed for the project ID and every build | Free | minutes |
| F | **Apple Developer Program** | **$99/yr** | hours–days (identity verification) |
| G | **Google Play Console** | **$25 once** | hours–days |
| H | **Play closed test: 12 testers, 14 continuous days** — new personal accounts only | — | **14+ days** |
| I | **Screenshots**, captured on real device sizes against a seeded household | — | hours, after A + B |
| J | **Trademark clearance for the app name.** The app was renamed from "Skylite" (one letter from "Skylight", a real product in this exact category) to "OpenSlate". OpenSlate has not been cleared. See [`store/README.md`](./store/README.md). | attorney | — |

---

## Phase 0 — Before anything else

### 0.1 Start the Play clock (do this on day one)

If the Play developer account will be a **personal** account created after
13 November 2023, Google requires a closed test with **at least 12 testers
opted in continuously for at least 14 days** before you may even *apply* for
production access
([official policy](https://support.google.com/googleplay/android-developer/answer/14151465)).
Organisation accounts registered to a legal entity are scoped out of that
policy page.

**This is the longest pole in the schedule.** Jump to [Phase 3](#phase-3--google-play-console) now, register the account, and come back. Everything else here
takes less than 14 days.

### 0.2 Stand up a backend

```bash
# Create a new Supabase project, then from the repo root:
PSQL=/opt/homebrew/opt/libpq/bin/psql
DB_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"

# Apply every migration in order.
for f in supabase/migrations/*.sql; do echo "== $f"; "$PSQL" "$DB_URL" -f "$f" || break; done
```

Then deploy the edge functions the app calls — `ai-recipe`
(`app/recipe/generate.tsx`), `delete-account` (`app/(tabs)/more/index.tsx`),
and `send-push` if you want notifications to actually arrive:

```bash
supabase functions deploy ai-recipe delete-account send-push
```

Note that **nothing in this repository schedules `send-push`**. Until a cron or
a pg_cron job invokes it, reminders and the daily digest will never fire. That
is why neither listing claims them.

Finally, copy [`.env.example`](./.env.example) to `apps/mobile/.env`
(gitignored) and fill it in:

```
EXPO_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon key>
EXPO_PUBLIC_APP_URL=https://<your web deployment>
```

`EXPO_PUBLIC_APP_URL` is the public origin of the **web** app, with no trailing
slash — the same value the web deployment uses for `NEXT_PUBLIC_APP_URL`
(`https://skylite-delta.vercel.app` today). Household invites are built from
it:

```
<EXPO_PUBLIC_APP_URL>/invite/accept?token=<token>&household=<household id>
```

which is the identical format `apps/web/src/lib/invites.ts` produces, so web
and mobile mint the same link. `app.config.ts` **throws** when it is unset, for
the same reason it throws on `EXPO_PUBLIC_EAS_PROJECT_ID`: there is no correct
default. The only alternative is the `skylite://` deep link, which does nothing
on a phone that does not already have OpenSlate installed — exactly the person an
invite is sent to.

### 0.3 Seed a demo household

You need this twice: once for screenshots, once as the App Review and Play
"App access" demo account. Both stores list "missing demo credentials" among
the top causes of first-submission rejection, and an empty account looks like a
broken app.

Seed it with four or five members in different colours, a dozen events spread
across the current week, several chores with completion history, two or three
rewards with a non-zero star balance, a populated shopping list, and a filled
meal plan.

### 0.4 Icons and the two web pages

- Hand [`store/assets-spec.md`](./store/assets-spec.md) to a designer. It has
  exact sizes, formats, alpha requirements, and the Android safe-zone geometry.
- The privacy policy is [`PRIVACY.md`](../../PRIVACY.md) at the repository root; the About screen links to its GitHub address (see [`store/privacy-policy.md`](./store/privacy-policy.md)). Terms at `/terms` and a deletion page at `/delete-account` are still open, and Apple's named rejection causes include broken links.

---

## Phase 1 — Expo account and the EAS project ID

### 1.1 Create the account and log in

Sign up at [expo.dev/signup](https://expo.dev/signup) (free), then:

```bash
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest whoami        # should print your username
```

### 1.2 Create the EAS project and link it

`app.config.ts` deliberately **throws** when `EXPO_PUBLIC_EAS_PROJECT_ID` is
unset — without a real project ID, `getExpoPushTokenAsync()` rejects and push
notifications silently never work, which is how this repository used to
behave. The side effect is that every EAS CLI command that reads the config
fails until the variable is set. (Confirmed: `npx eas-cli config` errors with
exactly that message.)

A throwaway value gets past that check but does **not** create or link a
project: a fake UUID only satisfies the config check, and any later lookup of
that ID (`eas project:info`, `eas build`) errors because no such project
exists. So create the project on the Expo website first.

**If the project already exists** (it does for this repository: slug `skylite`,
owner `@xxkazunarixx`, ID `1c7684bb-ea2e-4896-ba3c-e12085c11f3d`, with
`EXPO_PUBLIC_EAS_PROJECT_ID` and `EXPO_PUBLIC_APP_URL` already created as EAS
env vars for `production` and `preview`), skip to step 3.

1. **Create the project at [expo.dev](https://expo.dev)** (your account →
   Projects → Create a project). The **slug must be `skylite`**: that is the
   `slug` in `app.config.ts`, and EAS rejects a mismatch. The display name can
   be `OpenSlate`.
2. **Copy the project UUID** from the project page (Project ID).
3. **Put it in `apps/mobile/.env`:**

   ```
   EXPO_PUBLIC_EAS_PROJECT_ID=<the project uuid>
   ```

   Do **not** run `eas init --id <uuid>` for this. `app.config.ts` is a
   **dynamic** config, so EAS cannot write the ID back into it: the command
   prints "already linked" and then fails with "Cannot automatically write to
   dynamic config". The environment variable *is* the link.
4. **Load the variables into your shell before any `eas` command.** eas-cli
   runs `expo config` with `EXPO_NO_DOTENV=1`, so it **ignores
   `apps/mobile/.env`**. Both `EXPO_PUBLIC_EAS_PROJECT_ID` and
   `EXPO_PUBLIC_APP_URL` must be exported in the shell:

   ```bash
   cd apps/mobile
   set -a; . ./.env; set +a
   ```

   Repeat this in every new terminal. (`.env` stays the place Expo itself, e.g.
   `expo start`, reads values from; it is not read by the EAS CLI.)
5. **Set the EAS env vars** for the four `EXPO_PUBLIC_*` values, for both the
   `production` and `preview` environments — see 1.3. These are what EAS's
   build servers use; the shell exports above are only for the CLI on your
   machine.

Verify:

```bash
npx eas-cli@latest project:info
```

It must print the project (name, slug `skylite`, ID) with no error. This is the
real check that the ID is a project that exists and is reachable.

Optionally, `npx eas-cli@latest config --profile production --platform ios`
must print a config, not a validation error.

### 1.2a Allow the bundle id as an Apple audience in Supabase

Native Sign in with Apple sends an identity token whose audience is the app's
**bundle id**, not a web Services ID. Supabase rejects it with
`Unacceptable audience` unless the bundle id is listed. In the Supabase
dashboard: **Authentication → Providers → Apple → Client IDs** must include
`com.openslate.app` (comma-separated with any existing Services ID).

If Supabase is later replaced, this step changes to the new backend's Apple
audience setting: it must accept `com.openslate.app` as a valid token audience.

### 1.3 Make the environment variables available on EAS's build servers

**This will otherwise fail your first build.** `.env` is gitignored, so it is
not uploaded, so `app.config.ts` runs on EAS's builder with
`EXPO_PUBLIC_EAS_PROJECT_ID` and `EXPO_PUBLIC_APP_URL` unset — and throws on
the first of them.

Register the four variables with EAS so they are injected at build time (load
`.env` into the shell first, as in 1.2 step 4):

```bash
cd apps/mobile
set -a; . ./.env; set +a
npx eas-cli@latest env:create --name EXPO_PUBLIC_EAS_PROJECT_ID   --value "<uuid>"          --environment production --visibility plaintext
npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_URL     --value "<url>"           --environment production --visibility plaintext
npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "<anon key>"     --environment production --visibility plaintext
npx eas-cli@latest env:create --name EXPO_PUBLIC_APP_URL          --value "<web origin>"    --environment production --visibility plaintext

npx eas-cli@latest env:list --environment production
```

`EXPO_PUBLIC_APP_URL` is the easiest of these to forget and the most
embarrassing to get wrong: without it the build simply does not start, and
before it existed the app fell back to a `skylite://` link, so **every invite
sent from a production build was dead on arrival** for the one audience an
invite has — people who do not have the app.

Repeat for `--environment preview` (the preview profile builds need them too). All four
are `EXPO_PUBLIC_*` and end up in the client bundle regardless, so plaintext
visibility is correct; the Supabase **anon** key is designed to be public and
is protected by row-level security, not by secrecy. Never put the
**service-role** key here — the mobile app neither has nor needs one.

### 1.4 Universal links — optional, and not wired up

`app.config.ts` references this section. OpenSlate claims **no https links**
today: `android.intentFilters` declares only the `skylite` custom scheme, and
`ios.associatedDomains` is unset.

That is fine for invites. A `<EXPO_PUBLIC_APP_URL>/invite/accept?...` link
opens the web accept page, which completes the join for a recipient with no
app — the normal case. The cost is that a recipient who *does* have OpenSlate
installed still lands in a browser rather than in the app.

Closing that needs all four of the following, and a domain you control (the
`https://skylite.app` URLs elsewhere in this document are aspirational —
production is `https://skylite-delta.vercel.app` today):

1. `ios.associatedDomains: ['applinks:<domain>']`, plus the Associated Domains
   capability on the App ID in the Apple Developer portal.
2. `https://<domain>/.well-known/apple-app-site-association` — JSON, served as
   `application/json`, **no** `.json` extension, no redirects, listing
   `<teamId>.com.openslate.app` and the `/invite/accept` path.
3. An `https` entry in `android.intentFilters` with `autoVerify: true`, plus
   `https://<domain>/.well-known/assetlinks.json` carrying the SHA-256
   fingerprint of the **Play upload/signing key** — which EAS generates, so
   this cannot be written until after the first Android build.
4. A handler for `/invite/accept` in the app. `app/(auth)/join/[token].tsx`
   exists but reads a path segment, not the `?token=`/`?household=` query pair
   the web link carries, so it would need a route that accepts both shapes.

Until all four land, leave the invite link exactly as it is. A half-configured
App Link is worse than none: iOS silently falls back to Safari while Android
may hand the URL to an app that then cannot parse it.

---

## Phase 2 — Apple

### 2.1 Enrol in the Apple Developer Program — **$99/year**

[developer.apple.com/programs/enroll](https://developer.apple.com/programs/enroll/).
Enrol as an individual or as an organisation; an organisation needs a D-U-N-S
number and takes longer. Identity verification can take anything from a few
hours to several days, so start it early. The fee is per account, not per app,
and if it lapses your apps are removed from the store.

### 2.2 Register the bundle identifier

The app is `com.openslate.app` (`app.config.ts`, `ios.bundleIdentifier`).

Certificates, Identifiers & Profiles → Identifiers → **+** → App IDs → App:

- Bundle ID: **Explicit**, `com.openslate.app`
- Capabilities: tick **Sign In with Apple** (the app sets
  `ios.usesAppleSignIn: true` and uses `expo-apple-authentication`) and
  **Push Notifications**.

Do not tick App Groups, Associated Domains, or HealthKit — the app uses none of
them, and unused entitlements cause provisioning failures.

`eas build` can create this for you on first run if you let it manage
credentials. Doing it by hand first makes the capability list explicit.

### 2.3 Create the App Store Connect record

[appstoreconnect.apple.com](https://appstoreconnect.apple.com) → My Apps → **+**
→ New App:

- Platform: **iOS**
- Name: `OpenSlate: Family Calendar` (must be unique across the whole App Store —
  have a fallback ready)
- Primary language, and Bundle ID `com.openslate.app`
- SKU: any internal string, e.g. `skylite-ios-001`
- Full Access

Then fill in, from [`store/app-store-listing.md`](./store/app-store-listing.md):
subtitle, promotional text, description, keywords, support and marketing URLs,
privacy policy URL, categories (Productivity / Lifestyle), and the age-rating
questionnaire. From [`store/data-safety.md`](./store/data-safety.md): the App
Privacy section.

> The age-rating questionnaire now includes **social media capability**
> questions which, as of **September 2026, must be answered** for new
> submissions, updates, and notarization
> ([Apple](https://developer.apple.com/news/?id=tlur8uvi)). The answers are in
> the listing file.

### 2.4 Collect the values `eas.json` and `eas submit` need

| `eas.json` key | Where it comes from |
|---|---|
| `appleId` | The Apple ID **email address** of the Developer Program account. **Not stored in `eas.json`** (privacy): `export EXPO_APPLE_ID=<email>` in your shell before `eas submit`, or let the EAS CLI prompt for it |
| `ascAppId` | App Store Connect → your app → **App Information** → "Apple ID" — a ~10-digit number, not the email |
| `appleTeamId` | [developer.apple.com/account](https://developer.apple.com/account) → **Membership details** → Team ID — 10 alphanumeric characters |

`eas.json` already carries `ascAppId` (`6843408994`) and `appleTeamId`
(`KNGB46K68M`). Re-check them against App Store Connect and the Membership page
if the app record or team ever changes.

---

## Phase 3 — Google Play Console

### 3.1 Register — **$25 one-time**

[play.google.com/console/signup](https://play.google.com/console/signup).
Never renews. **Choose the account type deliberately:** a personal account is
subject to the 12-testers-for-14-days gate; an organisation account registered
to a legal entity is scoped out of that policy. If a company exists, use it.

### 3.2 Create the app and start the closed test immediately

Create the app record (name `OpenSlate: Family Calendar`, app, free), then go
straight to **Testing → Closed testing** and get 12 people opted in. The
14-day clock does not start until they are.

Run everything else in parallel while it ticks.

### 3.3 Create the service account for `eas submit`

1. In Play Console: **Setup → API access** → link (or create) a Google Cloud
   project.
2. In Google Cloud Console: **IAM & Admin → Service Accounts → Create**. No
   project roles are needed.
3. On that service account: **Keys → Add key → Create new key → JSON**.
   Download it.
4. Back in Play Console **Users and permissions**, invite the service account's
   email and grant, at minimum, *View app information* and *Release to testing
   tracks / Manage production releases* for this app.
5. Save the JSON to `apps/mobile/credentials/google-play-service-account.json`
   — the path `eas.json` expects. That directory is gitignored. **This file is
   a private key; never commit it.**

### 3.4 Fill in the Play listing

From [`store/play-store-listing.md`](./store/play-store-listing.md): app name,
short and full description, category, tags, contact details. From
[`store/data-safety.md`](./store/data-safety.md): the Data safety form.

Do not miss the other App content declarations — ads, app access credentials,
content rating questionnaire, target audience, and the data-deletion questions.
Any one of them left blank blocks publishing. **Target 13+ and do not opt into
Designed for Families**; the reasoning is in the listing file.

---

## Phase 4 — Build

```bash
cd apps/mobile
set -a; . ./.env; set +a   # eas-cli ignores .env; export the EXPO_PUBLIC_* vars

# Always re-validate after touching eas.json — an invalid file fails instantly.
npx eas-cli@latest config --profile production --platform ios

# Internal build first. Cheaper to be wrong here.
npx eas-cli@latest build --profile preview --platform all

# Then the store builds.
npx eas-cli@latest build --profile production --platform ios
npx eas-cli@latest build --profile production --platform android
```

On the first production build EAS offers to generate and store your signing
credentials — an iOS distribution certificate and provisioning profile, and an
Android upload keystore. **Let it.** Then immediately:

```bash
npx eas-cli@latest credentials
```

and download a backup of the Android keystore. If you lose it and have not
enrolled in Play App Signing, you can never update the app.

Build numbers are handled by `autoIncrement` plus
`cli.appVersionSource: "remote"` in `eas.json`. Do not set them by hand — that
is what made the file invalid before.

### Test the artefacts before submitting

Install the preview build on a real device and walk the whole app. Guideline
2.1 "App Completeness" — crashes, bugs, placeholder content — accounts for
**over 40%** of Apple's unresolved rejections
([App Review](https://developer.apple.com/distribute/app-review/)). Check
specifically: sign-in with each method, notification permission, creating an
event, completing a chore, redeeming a reward, and **account deletion**.

### iPad dev / ad-hoc install

The test iPad is an iPad 6th generation (model `iPad7,5`), which is limited to
iPadOS 17.7. Keep the iOS deployment target at 17.0 or lower; raising it above
17.x makes the app uninstallable on that iPad.

- Any internal / ad-hoc build (`distribution: "internal"`, which is the
  `preview` and `development-device` profiles) is signed with an ad-hoc
  provisioning profile that lists specific device UDIDs. Register the iPad
  **before** starting that build, or the installed app will not launch:

  ```bash
  npx eas-cli@latest device:create
  ```

  It prints a URL or QR code to open on the iPad, which installs a profile and
  reports the UDID to EAS. Build after that, so the new profile includes it.
- The `development-device` profile builds a development client, which needs
  `expo-dev-client`. That package is **not yet a dependency** of this app, so
  that profile will not produce a usable dev client until it is added. Use
  `preview` for an ad-hoc install in the meantime.
- TestFlight (`production` profile, then `eas submit`) does not need device
  registration or `expo-dev-client`.

---

## Phase 5 — Submit

```bash
cd apps/mobile
set -a; . ./.env; set +a                # eas-cli ignores .env; export the EXPO_PUBLIC_* vars
export EXPO_APPLE_ID=<apple id email>   # or let the EAS CLI prompt for it
npx eas-cli@latest submit --profile production --platform ios
npx eas-cli@latest submit --profile production --platform android
```

`eas submit` uploads the binary. It does **not** fill in listing metadata,
screenshots, or the privacy forms — do those in the two consoles first.

On iOS, after the upload processes, select the build in App Store Connect,
complete **App Review Information** (demo account, contact, notes — see the
listing file), and click Submit for Review.

On Android, `track: "internal"` in `eas.json` puts the build on the internal
track. Promote it through closed → open → production in the Console once the
testing requirement is satisfied.

---

## Costs, timelines, and what usually goes wrong

### Money

| Item | Cost |
|---|---|
| Apple Developer Program | **$99/year**, recurring, per account |
| Google Play Console | **$25**, one time, per account |
| Expo / EAS | Free tier is sufficient for a handful of builds; paid plans buy queue priority and concurrency |
| Supabase | Free tier is sufficient to launch |
| Icon design | Whatever a designer charges |
| **Minimum to get both apps submitted** | **$124 + design** |

### Time

| Stage | Realistic |
|---|---|
| Apple enrolment and identity verification | hours to several days |
| Play account registration | hours to days |
| **Play closed test (new personal accounts)** | **14 days minimum**, and it gates production access |
| Apple review | Apple publishes *"on average, 90% of submissions are reviewed in less than 24 hours"*. A first submission from a new account skews slower. |
| Google review | Play's docs allow *"up to 7 days or longer in exceptional cases"*, and specifically warn that new accounts get extra scrutiny. Developer reports of 13–15 days on a first review are common. |
| **Calendar time from today to live, assuming icons and a backend exist** | **3–4 weeks**, dominated by the Play testing gate |

### What actually causes first-submission rejections

**Apple** — from [Apple's own common-rejections list](https://developer.apple.com/distribute/app-review/):

1. **Crashes and bugs** — over 40% of unresolved issues are Guideline 2.1.
2. **Placeholder content.** All images and text must be final. *OpenSlate's
   icons are a letter-S stopgap today; the designer mark is still open.*
3. **Broken links.** Privacy policy and support URLs are mandatory and must
   resolve. *Both of OpenSlate's point at pages that do not exist yet.*
4. **Missing demo account.** OpenSlate is entirely behind sign-in, so a reviewer
   without credentials sees a login screen and stops.
5. **Screenshots that do not show the app in use** (Guideline 2.3.3) or do not
   match the device type.
6. **Privacy policy that fails to identify collected data or third-party
   sharing.**
7. **Guideline 4.2, "minimum functionality"** — repackaged websites. OpenSlate is
   a real native app with offline support, so this is low risk, but the Devices
   screen being an information page with a hardcoded URL is the kind of thing
   that invites the question.

OpenSlate-specific risks worth pre-empting:

- **The name.** Renamed from "Skylite" (too close to "Skylight", same category, Guideline 5.2.1). OpenSlate has not been cleared. Read
  [`store/README.md`](./store/README.md).
- **iPad.** `supportsTablet: true` means review happens on iPad too, and
  13-inch iPad screenshots become mandatory. Several screens have never been
  looked at on a tablet. Consider shipping iPhone-only for v1.
- **The Security PIN lock.** `verify_parental_pin` returns true when no PIN is
  configured, so on a fresh household the "lock" opens for anyone. If you
  answered "Yes" to Parental Controls in the age-rating questionnaire, a
  reviewer may test it.
- **Account deletion** must be findable. It is at More → Delete Account; say so
  in the review notes.

**Google Play** — from [Google's common policy violations](https://android-developers.googleblog.com/2020/10/developer-tips-and-guides-common-policy.html):

1. **Broken or abandoned functionality** — *"apps that crash or exhibit other
   behavior that is not consistent with a functional user experience"*. The
   single most common Play rejection.
2. **Keyword stuffing** in the description. The copy in `store/` deliberately
   avoids it.
3. **Incomplete declarations** — Data safety, ads, target audience, content
   rating. Any blank one blocks publishing.
4. **Missing the account-deletion web URL.** Play requires it *in addition to*
   the in-app path, and OpenSlate does not have one yet.

---

## Known gaps worth closing before you ship, even though they do not block

None of these will fail review, but each one is something a first user hits.
They are documented here so the decision to ship anyway is a decision.

| Gap | Effect |
|---|---|
| **Recurring events never repeat in the app.** No mobile calendar view expands the recurrence rule. | You can create a weekly event and it shows on one day. This is why neither listing mentions recurring events. |
| **Password reset cannot be completed in the app.** The email link routes back to the *request* screen; there is no set-a-new-password screen. | A locked-out user stays locked out. |
| **Sign-up does not sign you in.** It shows an alert and returns to the login screen. | Confusing first run. |
| **`send-push` is never scheduled.** | Push tokens are collected and stored but no reminder is ever delivered. |
| **The Security PIN cannot be set from the app**, and verification passes when no PIN exists. | The lock is not a lock until someone configures it on the web. |
| **Reward redemptions can be requested but not approved** from a phone. | The star economy needs the web dashboard to function. |
| **A planned meal cannot be removed or changed.** `useRemoveMeal` exists and is imported by nothing. | A typo in the meal plan is permanent. |
| **The Devices screen reads the web origin from `EXPO_PUBLIC_APP_URL` (`extra.appUrl`), but it is still one build-time origin shared by all households.** | Every household's device links point at the same deployment. Changing the origin means a new build. |
| **`notification-icon.png` had no alpha channel.** | Was a solid white square on every Android notification. Fixed: the stopgap icon has real alpha. |
| **Only the calendar reads from the offline cache.** | Tasks, lists, and meals are blank with no connection, even though writes queue correctly. |

---

## Quick reference — every credential and where it comes from

| Value | Lives in | Source |
|---|---|---|
| `EXPO_PUBLIC_EAS_PROJECT_ID` | `.env` (+ exported in shell for eas-cli) + EAS env vars | expo.dev project page, or `eas project:info` |
| `EXPO_PUBLIC_SUPABASE_URL` | `.env` + EAS env vars | Supabase dashboard → Project Settings → API |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | `.env` + EAS env vars | same page, **anon/public** key |
| `EXPO_PUBLIC_APP_URL` | `.env` + EAS env vars | public origin of the web deployment; same value as its `NEXT_PUBLIC_APP_URL` |
| `appleId` | `EXPO_APPLE_ID` env var (not stored in `eas.json`) | Apple Developer account email |
| `ascAppId` | `eas.json` | App Store Connect → App Information → "Apple ID" (numeric) |
| `appleTeamId` | `eas.json` | developer.apple.com/account → Membership details → Team ID |
| `google-play-service-account.json` | `apps/mobile/credentials/` (gitignored) | Google Cloud Console → Service Accounts → Keys → JSON |
| iOS distribution certificate + profile | EAS servers | Generated by `eas build`; back up with `eas credentials` |
| Android upload keystore | EAS servers | Generated by `eas build`; **back it up immediately** |
