# OpenSlate — store submission assets

Everything in this directory is **copy and disclosure material**, not code. It
exists so that when an Apple Developer and a Google Play Console account are in
hand, filling in the two store listings is transcription rather than authorship.

| File | What it is |
|---|---|
| [`app-store-listing.md`](./app-store-listing.md) | Apple App Store metadata: name, subtitle, promo text, description, keywords, categories, age-rating answers, URLs |
| [`play-store-listing.md`](./play-store-listing.md) | Google Play metadata: app name, short/full description, category, tags, contact details |
| [`assets-spec.md`](./assets-spec.md) | Exact icon and screenshot requirements, an audit of what is in `assets/images/` today, and the spec for the art that must be supplied |
| [`privacy-policy.md`](./privacy-policy.md) | Pointer to the privacy policy (`PRIVACY.md` at the repository root), written from what the code actually does |
| [`data-safety.md`](./data-safety.md) | Filled-in Play Data Safety form answers and Apple Privacy Nutrition Label answers |
| [`IAP-ASSESSMENT.md`](./IAP-ASSESSMENT.md) | Apple Guideline 3.1.1 risk analysis for the planned Stripe monetization layer, and the recorded decision: iOS v1 ships with no premium gating and no purchase surface |

The ordered zero-to-submitted runbook is one level up:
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
against the mobile source. These features are **web-only and are deliberately
absent from the copy**:

| Not claimed | Where it actually lives |
|---|---|
| Photo slideshow and screensaver photos | web only. The app has a Photos screen (More > Display > Photos: albums and adding photos with the iOS photo picker), which the listing copy does not claim yet |
| Weather | web only — no weather code in `apps/mobile` |
| Google Calendar / Outlook / ICS sync **setup** on the web | web only. The app separately shows and edits the calendars already on the device (More > Calendars & weather > Calendars, EventKit), and the listing copy claims that |
| Google Photos / Google Drive import | web only |
| Kroger and Instacart grocery ordering | web only |
| "Magic import" of school calendars from a PDF or photo | web only |
| Wall-display pairing | web only; the app's Devices screen is an information page |
| Approving or rejecting a reward redemption | web only; the phone can request, not approve |
| Setting the Security PIN | web only; the phone can verify, not set |

And these are in the app but **too weak to advertise**:

| Not claimed | Why |
|---|---|
| Recurring events | You can create one, but no mobile calendar view expands the rule, so it shows on a single day. Claiming "repeating events" would be a live bug in the first screenshot. |
| Push reminders and the daily digest | The app only schedules local notifications on the device and has no remote push. Do not promise reminders until a delivery has been observed on a device. |
| Dark mode | `userInterfaceStyle: 'automatic'` is set but no screen has a dark palette. |
| Cloud sync or backup | The app is local first and has no sync. The only backup is a file the user saves and restores by hand. |
| Multi-member events, multi-assignee tasks | Single assignee only on mobile. |

### 3. Two things in the copy are aspirational and must be true before you submit

Both listings reference the privacy policy at
**`https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md`** (the `PRIVACY_URL` constant, which `app/settings/about.tsx` opens from inside the app) and a terms page at **`https://skylite.app/terms`**, which does not exist yet. Apple requires the privacy policy both in the
listing metadata *and* reachable in the app (5.1.1(i)); Play requires it in the
listing and in the app. Those two pages must exist and resolve before
submission — a dead privacy link is one of Apple's named common rejections.
`PRIVACY.md` at the repository root is the policy text; `privacy-policy.md` here only points to it.

### 4. Nothing here has been checked against a live store account

No Apple Developer account, no Play Console account, and no Expo account exist
yet. Character counts were computed locally; category availability, age-rating
question wording, and form field layouts were verified against Apple's and
Google's published documentation (cited inline in each file) but **not against
the actual Console UI**. Expect small wording differences in the forms.
