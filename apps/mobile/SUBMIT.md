# Submitting OpenSlate to the App Store

One ordered checklist for the iPhone and iPad app, version 1.0.0 (issue #258). It
says what is done, what the coordinator of the project does, and what only the owner
of the Apple, Expo, Vercel and Kroger accounts can do. The texts to paste are in
[`store/`](./store/README.md).

What this version is, as the owner decided on 28 December 2026: Household sharing is
on, Sign in with Kroger is in the build, and AI stays out.

## Done

| What | Where |
|---|---|
| The production profile has sharing and leaves AI out. A production build for iOS stops at once when a setting is missing. | `eas.json`, `scripts/store-build-check.js` |
| Listing: name, subtitle, description, keywords, categories, age rating, content rights | [`store/app-store-listing.md`](./store/app-store-listing.md) |
| App Privacy answers, with Apple's definitions, and the same answers in the app's privacy manifest | [`store/app-privacy.md`](./store/app-privacy.md), `app.config.ts` |
| Review notes, and which guidelines apply | [`store/review-notes.md`](./store/review-notes.md) |
| Privacy policy and support page | [`PRIVACY.md`](../../PRIVACY.md), [`docs/support.md`](../../docs/support.md) |
| Demo household for the pictures, the list of pictures and a script that takes them | [`store/assets-spec.md`](./store/assets-spec.md), section 3 |
| App record in App Store Connect (`ascAppId` and team are in `eas.json`), and build 3. Build 3 is too old to submit: it has no sharing, and it opens links inside the app. | App Store Connect |
| CloudKit schema in Production (#362) | `modules/openslate-household-sync/cloudkit-schema.ckdb` |

## Coordinator

1. [ ] Merge the pull request with this checklist. The App Store links to
   `PRIVACY.md` and `docs/support.md` on `main`, so they must be there before the
   submission.
2. [ ] Take the screenshots, as `store/assets-spec.md` section 3 describes: the
   13-inch iPad and the 6.3-inch iPhone are required. Give them to the owner.
3. [ ] Repair whatever the owner's tests in step 1 below find. A fault in sharing
   comes before the submission.

## Owner

### 1. Test sharing on two devices (#362)

Sharing is part of what the listing promises, so these tests come first. Both devices
need the same new build.

- [ ] Both devices offline, a change on each, then online again: both changes are there.
- [ ] A photo added on one device appears on the other.
- [ ] Leave the household and join it again.
- [ ] Invite somebody with another Apple Account. If Invite a parent fails, look in the
  CloudKit Console whether Production lists the record type `cloudkit.share`.
- [ ] Join from the welcome screen on a new device.

### 2. Turn on private security reports

- [ ] github.com/KurtLehnardt/OpenSlate > Settings > Security > Private vulnerability
  reporting > Enable. It was off on 2026-12-28, and the support page links to it.
  If you do not want it, remove that line from `docs/support.md`.

### 3. The token server for Sign in with Kroger

- [ ] Go through "Owner setup" in
  [`docs/specs/kroger-token-broker.md`](../../docs/specs/kroger-token-broker.md),
  steps 2, 3 and 6: the Kroger app, the settings and the rate limit at Vercel, and the
  checks with a real sign-in.
- [ ] Vercel: no Log Drain, and no analytics on the token route. The privacy answers
  assume that.

A letter of permission from Kroger is a precaution and not a condition. Its
[terms](https://developer.kroger.com/terms) ask for consent only above the usage limits
(section 2d). All families share the limits of one Kroger app.

### 4. The build

- [ ] On expo.dev, in the project's **production** environment, check that these exist:
  `EXPO_PUBLIC_EAS_PROJECT_ID`, `EXPO_PUBLIC_KROGER_CLIENT_ID` and
  `EXPO_PUBLIC_KROGER_BROKER_URL`. The Kroger client id never goes into this
  repository (Kroger's terms, section 4b).
- [ ] Check the settings without starting a build. The command names what is missing
  and prints no value:

  ```bash
  cd apps/mobile
  export EXPO_PUBLIC_EAS_PROJECT_ID=<project id from expo.dev>   # eas-cli does not read .env
  npx eas-cli@latest login
  npx eas-cli@latest env:exec production "OPENSLATE_ICLOUD_SYNC=1 EXPO_PUBLIC_OPENSLATE_AI=off node scripts/store-build-check.js --now"
  ```

- [ ] Build from an up-to-date `main`, and upload:

  ```bash
  npx eas-cli@latest build --platform ios --profile production --auto-submit
  ```

  This is the first store build with iCloud. If EAS asks to update the provisioning
  profile, agree: the profile must include iCloud with CloudKit and the container
  `iCloud.com.openslate.app`. If the build stops with "This store build is not
  complete", it names the setting.

  Home Screen widgets and the share sheet are not in the store build yet. If a build for
  your own device was made with `OPENSLATE_WIDGETS=1` or `OPENSLATE_SHARE=1` before, EAS
  turns the capability App Groups off again for `com.openslate.app`, because this build
  does not ask for it. That is expected and no data is lost. The next device build with
  one of them turns it on again and renews its profile
  ([`docs/specs/widgets.md`](../../docs/specs/widgets.md), section 3.3).
- [ ] Install that build from TestFlight and try it on an iPhone and an iPad: first
  setup, an event, a chore and a reward, Speak in What can I make?, sharing on, Sign in
  with Kroger, a recipe link (it opens in Safari), Backup & Restore, and Erase all data
  last. Labs must not show AI.

### 5. App Store Connect

**App Information** (texts in `store/app-store-listing.md`)

- [ ] Name, subtitle, and the categories Productivity and Lifestyle. Not Kids.
- [ ] Content Rights: yes, third-party content, with the necessary rights. *Your
  statement.*
- [ ] Age rating: the answers in the listing file. The expected result is 4+.
- [ ] Digital Services Act: trader or not a trader. *Your statement.* Without it the app
  is not offered in the European Union. Apple shows a trader's address, phone number and
  email address on the product page there.

**Pricing and Availability**

- [ ] Free, and the countries you want. Kroger works in the United States only.

**App Privacy** (`store/app-privacy.md`). *Your statement.*

- [ ] Privacy Policy URL: `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md`
- [ ] "Yes, we collect data", then Device ID and Other Diagnostic Data, each for App
  Functionality, linked to the user, not used for tracking. The file names the wider and
  the narrower answers, and three points for you to confirm.
- [ ] Publish the answers.

**The version page**

- [ ] Promotional text, description, keywords and the support URL
  `https://github.com/KurtLehnardt/OpenSlate/blob/main/docs/support.md`. Leave the
  marketing URL blank. Copyright: the year and your legal name or entity.
- [ ] The screenshots, 13-inch iPad and 6.3-inch iPhone at least.
- [ ] The build from step 4. If export compliance is asked, see `store/review-notes.md`.
  *Your statement.*
- [ ] App Review Information: Sign-in required off, your contact details (only here,
  never in the repository), and the notes from `store/review-notes.md`.
- [ ] Release: manually.
- [ ] Add for Review, then Submit for Review.

### Decisions that are still open

- **The name.** "OpenSlate" was never searched as a trademark. A change is cheap before
  the first submission and expensive after it ([`store/README.md`](./store/README.md)).
- **The icon** is a letter S made for the time being. Apple asks for final artwork
  (Guideline 2.1). A designer's icon can also come with an update.
- **Diets in iCloud.** Guideline 5.1.3(ii) says that apps "may not store personal health
  information in iCloud". With Household sharing on, the household's diets and foods
  to leave out are stored there. The app offers common allergens for that and says "For
  allergies, use Leave out below". The facts and the possible answers are in the table of
  `store/review-notes.md`. Decide this before the submission.

## If Apple asks or rejects

- A question about Kroger or a test account: `store/review-notes.md`, "Before pasting"
  and the row for Guideline 5.2.2.
- Any other rejection: put Apple's text into a comment on #258, without names or contact
  details. The coordinator prepares the answer, and the owner sends it.

## When AI is switched on

AI with your own key is not in this version. A later version that has it needs all of
this in one pull request:

- `EXPO_PUBLIC_OPENSLATE_AI` out of the production profile in `eas.json`, and its rule
  out of `scripts/store-build-check.js`;
- the owner's decision on more App Privacy answers (`store/app-privacy.md`, "AI is not in
  this version") and the age rating questionnaire again;
- the listing, the review notes (how to reach AI, and what is sent to whom) and
  `PRIVACY.md`.

## Later

- #272: Apple will ask for a newer SDK in April 2027. The `sdk-54` image has Xcode 26,
  which today's rule asks for
  ([upcoming requirements](https://developer.apple.com/news/upcoming-requirements/)).
- `EXPO_PUBLIC_IOS_APP_STORE_ID` in the production environment, once the app is public.
  The app then opens its own page in the App Store and not a search.
- Recipes by Apple's on-device model need Xcode 27 with Swift 6.4. In an EAS build with the
  `sdk-54` image the module reports "unsupported" on every device, so nothing is shown.
- #268: an error log with a Send report button changes the privacy answers.

## Reference

### Accounts and settings

| Value | Where it lives |
|---|---|
| `EXPO_PUBLIC_EAS_PROJECT_ID` | `apps/mobile/.env` for local use; the production and preview environments on EAS; exported in the shell before an `eas` command, because eas-cli does not read `.env`. The project's slug is `skylite`. `eas init` cannot write to this app's dynamic config. |
| `appleId` for `eas submit` | `export EXPO_APPLE_ID=<email>` in the shell, or answer the question of the EAS CLI. Never in `eas.json`. |
| `ascAppId`, `appleTeamId` | `eas.json` |
| Distribution certificate and profile | On EAS, made by the first build. `npx eas-cli@latest credentials` shows them. |
| Build numbers | EAS counts them (`autoIncrement`). Do not set them by hand. |

After a change in `eas.json`, run
`npx eas-cli@latest config --profile production --platform ios`: a file with a mistake
stops every build.

### The wall iPad

It is an iPad of the 6th generation and stays on iPadOS 17.7. Keep the deployment target
at 17.0 or lower. TestFlight builds need no registration of the device; ad-hoc builds
(`preview`) do, with `npx eas-cli@latest device:create`. The `development-device`
profile gives no usable development client, because `expo-dev-client` is not installed.

### Google Play

Not part of this submission. The Android app has neither Household sharing nor Kroger.
The texts are in [`store/play-store-listing.md`](./store/play-store-listing.md) and
[`store/data-safety.md`](./store/data-safety.md). Points that are easy to miss:

- A personal developer account made after 13 November 2023 must first run a closed test
  with 12 testers for 14 days in a row
  ([policy](https://support.google.com/googleplay/android-developer/answer/14151465)).
- `eas submit` needs a service account key at
  `credentials/google-play-service-account.json`. The folder is ignored by git. The key
  is a secret.
- Back up the upload keystore that EAS makes (`eas credentials`).
- Fill in every App content declaration. Target 13 and older, and do not join Designed
  for Families.
