# OpenSlate — store submission assets

Everything in this directory is **copy and disclosure material**, not code. It
exists so that when an Apple Developer and a Google Play Console account are in
hand, filling in the two store listings is transcription rather than authorship.

| File | What it is |
|---|---|
| [`app-store-listing.md`](./app-store-listing.md) | Apple App Store metadata: name, subtitle, promo text, description, keywords, categories, age-rating answers, URLs |
| [`play-store-listing.md`](./play-store-listing.md) | Google Play metadata: app name, short/full description, category, tags, contact details |
| [`assets-spec.md`](./assets-spec.md) | The icon brief for a designer; the screenshot sizes, the list of pictures, the demo household and the script that takes them |
| [`privacy-policy.md`](./privacy-policy.md) | Pointer to the privacy policy (`PRIVACY.md` at the repository root), written from what the code actually does |
| [`data-safety.md`](./data-safety.md) | What each feature sends and stores, as evidence for the privacy answers; draft Play Data Safety answers |
| [`app-privacy.md`](./app-privacy.md) | The App Store Connect App Privacy answers in questionnaire order, with the points the owner must confirm |
| [`review-notes.md`](./review-notes.md) | App Review Information: the reviewer notes to paste, sign-in setting and export compliance |
| [`../../../docs/support.md`](../../../docs/support.md) | The App Store support page (Support URL): contact methods and common questions |
| [`IAP-ASSESSMENT.md`](./IAP-ASSESSMENT.md) | Apple Guideline 3.1.1 risk analysis for the planned Stripe monetization layer, and the recorded decision: iOS v1 ships with no premium gating and no purchase surface |

The one ordered checklist, with what is done and who does what, is one level up:
[`../SUBMIT.md`](../SUBMIT.md).

---

## Read this before using any of the copy

### 1. The name is a trademark risk, and it is the biggest one here

The app was renamed from **Skylite**, which was one letter from **Skylight**, an existing commercial product in
exactly this category — a wall-mounted touchscreen family calendar sold by
Skylight Frame, Inc. This repository contains a competitive teardown of that
product (`docs/competitive-analysis.md`), so the resemblance was not
coincidental. The rename to OpenSlate removes that resemblance, but the new name has not been searched or cleared.

App Store Review Guideline 5.2.1 and Play's Impersonation / Intellectual
Property policies both cover this, and both stores act on trademark complaints
from the rights holder without adjudicating them first. The realistic outcomes
are: rejection at review, removal after a complaint, or a demand letter.

**This needs a decision from a human before submission, ideally with a
trademark attorney.** Nothing in this directory can resolve it. All the copy
below uses "OpenSlate", the current name. The bundle identifier is `com.openslate.app`. The URL scheme (`skylite://`) and the domain were not renamed. If the name changes again, the name, the keywords, the bundle identifier, and the domain all change with it — which is much cheaper to do
before the first submission than after.

### 2. The copy describes the mobile app, not the product

OpenSlate is two things: a web dashboard that drives a wall display, and this
phone app. **A large share of the product's marketable features exist only on
the web.** Store copy that describes the product rather than the app is
Guideline 2.3.1 ("misleading users") and a Play "misrepresentation" violation,
and it is also the fastest route to one-star reviews.

Every claim in `app-store-listing.md` and `play-store-listing.md` was checked
against the mobile source on 2026-12-28 (#258, #296). These are
**not in the shipped app and are deliberately absent from the copy**:

| Not claimed | Why |
|---|---|
| Live sync, or sync in the background | Household sharing works while the app is open, and once right after something is added with Siri or a shortcut. The copy says so. |
| Sharing with Android or the web | Household sharing uses iCloud. |
| A web dashboard, wall-display pairing, Google Photos or Drive import, Instacart | Web app only (`apps/web`), a separate product. The mobile app points to none of them. |
| AI meal plans, AI recipes (recipes by Apple's on-device model too), AI with your own key | Not in the store build: the production profile sets `EXPO_PUBLIC_OPENSLATE_AI` to `off` (`lib/ai/build.ts`). |
| Cloud backup | The only backup is a file the user saves and restores by hand. Household sharing is not called a backup, because a deletion reaches every device. |

And these are in the app and **claimed**, so keep them working:

| Claimed | Where |
|---|---|
| Month, week, day and schedule views; repeating events; member filter | `app/(tabs)/calendar/index.tsx`, `lib/recurrence.ts`, `components/calendar/MemberFilterBar.tsx` |
| Device calendars (EventKit) and iCal subscriptions | More > Calendars & weather |
| Import events from a photo or PDF, read on the device (iOS only) | Calendar > + > Import events |
| Chores with stars, routines, rewards with adult approval behind the PIN | Tasks tab, `components/rewards/RewardsView.tsx` |
| Wall display of the chores, one column for each person | Tasks tab > Wall display, `components/tasks/TasksWallView.tsx` |
| Countdowns to a day, for events of OpenSlate (not of other calendars) | Calendar > an event > Show countdown, `components/events/EventForm.tsx` |
| Recipes typed, pasted, from a web page, or from a photo (photo is iOS only); pantry | Meals tab |
| Say which ingredients you have, recognised on the device (iOS only) | Meals tab > Recipes > What can I make? > Speak |
| Household sharing through the user's iCloud, inviting another parent (iOS, in the production build) | More > Security & data > Household sharing |
| Plan my week, starter recipes, What can I make? | Meals tab; Recipes |
| Today screen (on by default on an iPad and on a shared iPhone, off on other iPhones; a shared device opens on it) | Today tab; More > Display > Today screen. On an iPhone with Today, More is a button on Today |
| Screensaver with photos, sleep mode, colour themes | More > Display |
| Security PIN set on the device | More > Security & data |
| Weather and Kroger Labs, both off by default | More > Calendars & weather > Weather; More > Help & about > Labs (Kroger is iPad and iPhone only) |

### 3. Links in the copy must resolve before you submit

Both listings reference the privacy policy at
**`https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md`** (the `PRIVACY_URL` constant, which `app/settings/about.tsx` opens from inside the app; it resolved on 2026-12-22). The listings no longer link a terms page: `https://skylite.app/terms` did not resolve on 2026-12-22, so it was removed from both descriptions. Apple requires the privacy policy both in the
listing metadata *and* reachable in the app (5.1.1(i)); Play requires it in the
listing and in the app. The page must resolve before
submission — a dead privacy link is one of Apple's named common rejections.
`PRIVACY.md` at the repository root is the policy text; `privacy-policy.md` here only points to it.

### 4. The forms may look a little different

The app record exists in App Store Connect. Character counts are tested
(`lib/store-listing.test.ts`); category availability, age-rating
question wording, and form field layouts were verified against Apple's and
Google's published documentation (cited inline in each file) but **not against
the actual Console UI**. Expect small wording differences in the forms.
