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
| A | ~~A working backend.~~ **Not needed.** The app is local first and talks to no backend of its own. | none | none |
| B | **App icons.** Real icons exist (letter-S stopgap derived from the web icon); a designer-made mark is still open. | designer | days |
| C | **Privacy policy: done** (`PRIVACY.md`, linked from the About screen; have it reviewed first). The listings no longer link `https://skylite.app/terms`, which does not resolve. | none | none |
| D | ~~A public account-deletion page.~~ **Not needed.** The app has no accounts, so neither store's account-deletion rules apply. Erase all data is the in-app path. | none | none |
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

### 0.2 No backend to stand up

The app is local first. It has no account system, no Supabase client and no
remote push, so there is nothing to deploy before a build. The only variable
the build needs is `EXPO_PUBLIC_EAS_PROJECT_ID` (see
[`.env.example`](./.env.example)), which links the app to its expo.dev project.

### 0.3 Seed a demo household

You need this for screenshots. App Review needs no demo account, because the
app has no sign-in: the reviewer sets up a household in about a minute (see
[`store/review-notes.md`](./store/review-notes.md)).

Seed it with four or five members in different colours, a dozen events spread
across the current week, several chores with completion history, two or three
rewards with a non-zero star balance, a populated shopping list, and a filled
meal plan.

### 0.4 Icons and the two web pages

- Hand [`store/assets-spec.md`](./store/assets-spec.md) to a designer. It has
  exact sizes, formats, alpha requirements, and the Android safe-zone geometry.
- The privacy policy is [`PRIVACY.md`](../../PRIVACY.md) at the repository root; the About screen links to its GitHub address (see [`store/privacy-policy.md`](./store/privacy-policy.md)). There are no accounts, so no account-deletion page is needed for the App Store, and the listings no longer link a terms page. Apple's named rejection causes include broken links.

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
unset, so that `eas build` and `eas submit` always know which project they
belong to. The side effect is that every EAS CLI command that reads the config
fails until the variable is set. (Confirmed: `npx eas-cli config` errors with
exactly that message.)

A throwaway value gets past that check but does **not** create or link a
project: a fake UUID only satisfies the config check, and any later lookup of
that ID (`eas project:info`, `eas build`) errors because no such project
exists. So create the project on the Expo website first.

**If the project already exists** (it does for this repository: slug `skylite`,
owner `@xxkazunarixx`, ID `1c7684bb-ea2e-4896-ba3c-e12085c11f3d`, with
`EXPO_PUBLIC_EAS_PROJECT_ID` already created as an EAS env var for
`production` and `preview`), skip to step 3.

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
   `apps/mobile/.env`**. `EXPO_PUBLIC_EAS_PROJECT_ID` must be exported in the
   shell:

   ```bash
   cd apps/mobile
   set -a; . ./.env; set +a
   ```

   Repeat this in every new terminal. (`.env` stays the place Expo itself, e.g.
   `expo start`, reads values from; it is not read by the EAS CLI.)
5. **Set the EAS env var** `EXPO_PUBLIC_EAS_PROJECT_ID`, for both the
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

### 1.3 Make the environment variable available on EAS's build servers

**This will otherwise fail your first build.** `.env` is gitignored, so it is
not uploaded, so `app.config.ts` runs on EAS's builder with
`EXPO_PUBLIC_EAS_PROJECT_ID` unset and throws.

Register the variable with EAS so it is injected at build time (load `.env`
into the shell first, as in 1.2 step 4):

```bash
cd apps/mobile
set -a; . ./.env; set +a
npx eas-cli@latest env:create --name EXPO_PUBLIC_EAS_PROJECT_ID --value "<uuid>" --environment production --visibility plaintext

npx eas-cli@latest env:list --environment production
```

Repeat for `--environment preview` (the preview profile builds need it too). It
is an `EXPO_PUBLIC_*` value and ends up in the client bundle regardless, so
plaintext visibility is correct.

Older notes may mention `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`
and `EXPO_PUBLIC_APP_URL`. The app no longer reads any of them. If they were
created as EAS env vars earlier, delete them with `eas env:delete`; they are
harmless but unused.

### 1.4 Universal links — optional, and not wired up

OpenSlate claims **no https links** today: `android.intentFilters` declares
only the `skylite` custom scheme, and `ios.associatedDomains` is unset. The
app is local only and has no household invites, so there is no link a
recipient would open.

If a feature ever needs universal links, it needs all of the following and a
domain you control:

1. `ios.associatedDomains: ['applinks:<domain>']`, plus the Associated Domains
   capability on the App ID in the Apple Developer portal.
2. `https://<domain>/.well-known/apple-app-site-association` — JSON, served as
   `application/json`, **no** `.json` extension, no redirects, listing
   `<teamId>.com.openslate.app` and the paths to open.
3. An `https` entry in `android.intentFilters` with `autoVerify: true`, plus
   `https://<domain>/.well-known/assetlinks.json` carrying the SHA-256
   fingerprint of the **Play upload/signing key** — which EAS generates, so
   this cannot be written until after the first Android build.
4. A route in the app that handles the link.

A half-configured App Link is worse than none: iOS silently falls back to
Safari while Android may hand the URL to an app that then cannot parse it.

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
- Capabilities: the app needs none beyond the defaults. It does not use Sign In
  with Apple (the plugin and entitlement were removed). The notifications
  plugin still adds the `aps-environment` entitlement, so tick **Push
  Notifications** if the signing step asks for it; the app itself only
  schedules local notifications.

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
specifically: first-run setup, notification permission, creating an event,
completing a chore, redeeming and approving a reward, opening a recipe's source
link (it must open in Safari), Backup & Restore, and **Erase all data**.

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

On iOS, after the upload processes, follow the
[App Store Connect checklist](#app-store-connect-checklist-owner) below:
select the build, complete **App Review Information** (no demo account; notes
from [`store/review-notes.md`](./store/review-notes.md)), and click Submit for
Review.

On Android, `track: "internal"` in `eas.json` puts the build on the internal
track. Promote it through closed → open → production in the Console once the
testing requirement is satisfied.

---

## App Store Connect checklist (owner)

Build 3 (version 1.0.0) is already on App Store Connect through EAS (`ascAppId` 6843408994, team KNGB46K68M). Everything below happens in App Store Connect unless it says otherwise. The files named are in `apps/mobile/store/`.

**0. Before you start**
- [ ] Merge the pull request that adds this checklist, so the privacy policy URL shows the current text.
- [ ] Production build environment: `OPENSLATE_ICLOUD_SYNC` is unset or `0` (household sync stays off). Check whether `EXPO_PUBLIC_KROGER_CLIENT_ID` and `EXPO_PUBLIC_KROGER_BROKER_URL` are set: that decides whether Sign in with Kroger is in the build (see `app-privacy.md` point 2 and `review-notes.md`).
- [ ] Make a new build after the merge (`eas build -p ios --profile production --auto-submit` from `apps/mobile`). Build 3 still opens recipe links and Report an issue in an in-app browser, so it does not match the "Unrestricted Web Access: No" answer, and its camera and photo permission texts mention only recipes although event import also uses them (the new texts in `app.config.ts` are native settings that only a new build carries). Submit the new build, not build 3.

**1. App Information (General > App Information)**
- [ ] Name `OpenSlate: Family Calendar`, subtitle `Chores, lists & meal plans` (`app-store-listing.md`, Metadata). Trademark clearance for the name is still open (`README.md`).
- [ ] Primary category **Productivity**, secondary **Lifestyle**. Not Kids.
- [ ] Content Rights: "Does your app contain, show, or access third-party content?" **Yes** (Kroger product data and pictures, Open-Meteo weather under CC BY 4.0 with credit in the app, recipe pages and calendars the user chooses), then confirm you have the necessary rights. The Kroger part is why step 5 matters.
- [ ] **Age rating > Set Up Age Ratings**, answers in `app-store-listing.md` > "Age rating questionnaire":
  - In-app controls: Parental Controls **Yes** (or No; neither changes the rating), Age Assurance **No**.
  - Capabilities: Unrestricted Web Access **No**, User-Generated Content **No**, Social Media **No**, Messaging and Chat **No**, Shared Location **No**, Advertising **No**.
  - Every Mature Themes, Medical or Wellness, Sexuality or Nudity, Violence and Chance-Based Activities question: **None** or **No**.
  - Age Categories and Override: **Not Applicable**. Expected calculated rating **4+**. If it shows anything else, recheck the answers before saving.

**2. Pricing and Availability**
- [ ] Price **Free** (the USD 0.00 price point). No in-app purchases (`IAP-ASSESSMENT.md`).
- [ ] Availability: all countries is fine for the app itself. The Kroger Labs feature works only with Kroger-family stores, which are in the United States.
- [ ] **EU Digital Services Act trader status** (App Store Connect > Business, or the prompt in App Information). Without a status, the app is not offered in EU storefronts. Choose on purpose: a trader's address, phone and email are shown publicly on EU product pages; a free, non-commercial open-source app can usually declare non-trader. This is the owner's call (and a legal one if unsure).

**3. App Privacy**
- [ ] Privacy Policy URL: `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md`.
- [ ] Decide Sign in with Kroger first. The same rule is in `app-privacy.md` and `data-safety.md`:

> **Decision rule: Sign in with Kroger and the App Privacy label (owner decision).**
> "Data Not Collected" holds only if one of these is true for the release build:
>
> - **(a)** The release build does not set `EXPO_PUBLIC_KROGER_CLIENT_ID` and `EXPO_PUBLIC_KROGER_BROKER_URL`. Sign in with Kroger is then not offered, Kroger Labs works only with the user's own Kroger developer app, and the app sends the developer nothing.
> - **(b)** The release build sets them, and both the request logs for `/api/grocery/kroger/token` and the Vercel Firewall records of client IP addresses for that route are turned off or cannot be read by the developer. (b) may not be achievable on Vercel: no setting is known that hides the client IP addresses on the Firewall Traffic page, so in practice the choice may be between (a) and declaring.
>
> Otherwise, answer **Yes, we collect data** and declare the IP address as Apple's guidance says: "Declare the relevant data types based on how you use IP address, such as precise location, coarse location, device ID, or diagnostics." The address to declare is the one kept in Vercel's logs and Firewall records, not the token server's in-memory rate-limit key. Default answer: **Other Data > Other Data Types** (or **Diagnostics** if those records are used to diagnose problems), purpose **App Functionality** (which covers security measures), **Linked to You**, **Not used for tracking**; also declare **Location > Coarse Location** if the Vercel dashboard shows the address's country or city. On linking: Apple says "'Personal Information' and 'Personal Data', as defined under relevant privacy laws, are considered linked to the user", and an IP address is personal data under the GDPR, so the answer is likely **Linked to You** unless legal advice says otherwise.
>
> Facts for the decision, from Vercel's documentation checked on 2026-12-22: runtime logs are kept for 1 hour on Hobby, 1 day on Pro, 3 days on Enterprise, and 30 days with Observability Plus. On all plans, the Firewall Traffic page groups requests by Client IP Addresses, and its default view covers the past day. The token server writes no IP address into its own log lines (`apps/web/src/lib/kroger-broker/server.ts`). Whether Vercel's own request records for the route show the client address is for the owner to check in the dashboard.
>
> Neither option is recommended over the other here; the owner chooses. With (a), use the bring-your-own Labs paragraph in `app-store-listing.md` and the matching sentence in `review-notes.md`.

- [ ] "Do you or your third-party partners collect data from this app?": **No** (label **Data Not Collected**) only if (a) or (b) above holds; otherwise **Yes**, declared as the rule says.
- [ ] Weather: keep "Data Not Collected", or declare Coarse Location as the conservative option (`app-privacy.md` point 2).
- [ ] AI with your own key (Labs): keep "Data Not Collected" while the build only tests the key. If a build sends recipe data or a photo to an AI provider, decide `app-privacy.md` point 4 first and answer the age rating questionnaire again.

**4. Version page (iOS App > 1.0 Prepare for Submission)**
- [ ] Private vulnerability reporting is on (the docs/support.md security link works). Repository Settings > Code security > Private vulnerability reporting, or `gh api -X PUT repos/KurtLehnardt/OpenSlate/private-vulnerability-reporting`. If you do not want it, delete the security bullet from `docs/support.md` instead.
- [ ] Labs paragraph: if the release build has no Kroger variables (option (a) in step 3), paste the bring-your-own LABS paragraph from `app-store-listing.md` instead of the default one, and use the matching sentence in `review-notes.md`.
- [ ] Promotional text, description, keywords, support URL (`https://github.com/KurtLehnardt/OpenSlate/blob/main/docs/support.md`) from `app-store-listing.md`. Leave the marketing URL blank. Copyright: your legal name or entity.
- [ ] Screenshots: **13" iPad** (2064×2752) and **6.3" iPhone** (1206×2622) are required by Apple's current page, and **6.9" iPhone** (1320×2868) is recommended. Use 1 to 10 per set (aim for at least 3), from a filled demo household and with no real names. See `assets-spec.md` section 3 for the screens and the `simctl` commands.
- [ ] App Review Information: Sign-in required **off**. Paste the Notes block from `review-notes.md`. Enter a contact name, phone and email (in App Store Connect only). If the build offers Sign in with Kroger, you may add a separate test Kroger account (not your own) in the App Review Notes only (Sign-in required stays off, because the app itself has no sign-in), in App Store Connect only, never in this repository; or choose option (a) in step 3.
- [ ] Build: choose the new build from step 0. The **export compliance** question is already answered, because `usesNonExemptEncryption: false` sets `ITSAppUsesNonExemptEncryption = NO`. If App Store Connect asks anyway, answer that the app uses no non-exempt encryption.
- [ ] Release: Manual release is safest for a first version.
- [ ] Add for Review, then Submit.

**5. Kroger (recommended before submitting)**
- [ ] Get written confirmation from Kroger (developer support at developer.kroger.com) that a free public App Store app may use the Kroger public API this way: Sign in with Kroger through the project's Kroger app and token server, product search, and adding to the user's own cart, with the Kroger name shown in the app. Guideline 5.2.2 says an app that uses a third-party service must be "specifically permitted to do so under the service's terms of use", and "authorization must be provided upon request". Keep the reply ready in case App Review asks.
- [ ] If you do not have it yet, either submit anyway (the feature is Labs, off by default, and the reviewer can skip it), or choose option (a) of the decision rule in step 3 (no Kroger variables in the release build, so Sign in with Kroger is not offered).

**6. Only when household sync ships (not for this submission)**
- [ ] CloudKit Console, container `iCloud.com.openslate.app`: import `modules/openslate-household-sync/cloudkit-schema.ckdb` into Development (Console, or `xcrun cktool import-schema` after `xcrun cktool save-token`), then **Deploy Schema Changes to Production**. Check that Production then lists `cloudkit.share`; without it Invite a parent fails. Builds are pinned to Production and cannot create the record types themselves (`docs/specs/household-sync.md` sections 6 and 18).
- [ ] Build with `OPENSLATE_ICLOUD_SYNC=1`, add the sync copy back to both listings (#296), and recheck `app-privacy.md` and the age rating answers.

**Later, not blocking this submission**
- [ ] #272: move the production EAS image to Xcode 27 / the iOS 27 SDK before April 2027 (ITMS-90725).
- [ ] #268: an on-device error log with Send report. It keeps "Data Not Collected" only if nothing is sent without a tap.

---

## Costs, timelines, and what usually goes wrong

### Money

| Item | Cost |
|---|---|
| Apple Developer Program | **$99/year**, recurring, per account |
| Google Play Console | **$25**, one time, per account |
| Expo / EAS | Free tier is sufficient for a handful of builds; paid plans buy queue priority and concurrency |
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
   resolve. *Both of OpenSlate's resolve (GitHub); the dead `skylite.app`
   links were removed from the listings.*
4. **Missing demo account.** Not applicable: OpenSlate has no sign-in. Say so
   in the review notes (`store/review-notes.md`).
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
- **The Security PIN lock.** The PIN is optional and set on the device
  (More > Security & data > Security PIN). Until one is set, admin screens are
  open. If you answer "Yes" to Parental Controls, a reviewer may test it.
- **Account deletion** does not apply (no accounts). Erase all data is under
  More > Security & data > Backup & Restore; the review notes say so.
- **Age rating.** Unrestricted Web Access is answered No because every web
  link opens outside the app (#216). `lib/no-in-app-browser.test.ts` guards
  it.

**Google Play** — from [Google's common policy violations](https://android-developers.googleblog.com/2020/10/developer-tips-and-guides-common-policy.html):

1. **Broken or abandoned functionality** — *"apps that crash or exhibit other
   behavior that is not consistent with a functional user experience"*. The
   single most common Play rejection.
2. **Keyword stuffing** in the description. The copy in `store/` deliberately
   avoids it.
3. **Incomplete declarations** — Data safety, ads, target audience, content
   rating. Any blank one blocks publishing.
4. **Missing the account-deletion web URL.** Play requires it only for apps
   that let users create accounts. OpenSlate has none, so it does not apply.

---

## Known gaps worth closing before you ship, even though they do not block

None of these will fail review, but each one is something a first user hits.
They are documented here so the decision to ship anyway is a decision.

| Gap | Effect |
|---|---|
| **Household sync is not shipped.** Each device holds its own household. | Families with several devices enter data on each one. The listings do not claim sharing (#296). |
| **A planned meal cannot be removed or changed.** `useRemoveMeal` exists and is imported by nothing. | A typo in the meal plan is permanent. |
| **`notification-icon.png` had no alpha channel.** | Was a solid white square on every Android notification. Fixed: the stopgap icon has real alpha. |

---

## Quick reference — every credential and where it comes from

| Value | Lives in | Source |
|---|---|---|
| `EXPO_PUBLIC_EAS_PROJECT_ID` | `.env` (+ exported in shell for eas-cli) + EAS env vars | expo.dev project page, or `eas project:info` |
| `appleId` | `EXPO_APPLE_ID` env var (not stored in `eas.json`) | Apple Developer account email |
| `ascAppId` | `eas.json` | App Store Connect → App Information → "Apple ID" (numeric) |
| `appleTeamId` | `eas.json` | developer.apple.com/account → Membership details → Team ID |
| `google-play-service-account.json` | `apps/mobile/credentials/` (gitignored) | Google Cloud Console → Service Accounts → Keys → JSON |
| iOS distribution certificate + profile | EAS servers | Generated by `eas build`; back up with `eas credentials` |
| Android upload keystore | EAS servers | Generated by `eas build`; **back it up immediately** |
