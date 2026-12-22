# App Store Connect: App Privacy answers

The exact answers to paste into App Store Connect > your app > **App Privacy**
for the iPhone and iPad build. The evidence for every answer is in
[`data-safety.md`](./data-safety.md) and Part 1 of
[`PRIVACY.md`](../../../PRIVACY.md); this file is the short form. If the code
changes what it sends, update all three together.

Definitions are quoted from Apple's
[App privacy details](https://developer.apple.com/app-store/app-privacy-details/)
page, checked on 2026-12-22:

- **Collect:** "transmitting data off the device in a way that allows you
  and/or your third-party partners to access it for a period longer than what
  is necessary to service the transmitted request in real time."
- **Third-party partners:** "analytics tools, advertising networks,
  third-party SDKs, or other external vendors whose code you've added to your
  app." OpenSlate adds no such code.
- **Real-time only:** "if an authentication token or IP address is sent on a
  server call and not retained, or if data is sent to your servers then
  immediately discarded after servicing the request, you do not need to
  disclose this."

---

## The answers

| App Store Connect question | Answer |
|---|---|
| Privacy Policy URL | `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md` |
| User Privacy Choices URL (optional) | Leave blank |
| Do you or your third-party partners collect data from this app? | **No, we do not collect data from this app** |
| Resulting label | **Data Not Collected** |
| Data used to track you | None |
| Data linked to you | None |
| Data not linked to you | None |

Answering "No" skips the per-data-type questions (type, linked to the user,
used for tracking, purposes), so there is nothing else to fill in.

### Why each network call is not collection

| What leaves the device | Where it goes | Why it is not "collected" |
|---|---|---|
| Household data (events, tasks, lists, recipes, names, photos) | Nowhere. Local SQLite database and app storage only. | Never transmitted. Backups are files the user shares by hand through the share sheet. |
| Recipe web page address (Import from a web page) | The website the user typed, directly from the device | User-initiated request to a site the user chose. The developer and no partner can access it. |
| Calendar subscription address (ICS) | The calendar server the user pasted, directly from the device | Same as above. Refreshed while the app is open, never in the background. |
| Recipe source link, Report an issue, privacy policy, Kroger cart page | Opened in the system browser, outside the app | Ordinary link out. The Report an issue text goes to GitHub only if the user submits the issue there. |
| Weather: a typed town, then rounded coordinates (2 decimal places, about 1 km) | Open-Meteo, directly from the device. Off by default. | Open-Meteo is an API the app calls, not a vendor whose code is in the app, and the developer never receives the data. See the open point below. |
| Kroger (Labs, off by default): list item names, store id, ZIP code, product codes | Kroger, directly from the device | A service the user turned on and signs in to on Kroger's own page. The developer never receives it. |
| Sign in with Kroger: one-time sign-in code, code verifier, refresh token, device IP address | The OpenSlate token server (`apps/web/src/app/api/grocery/kroger/token`), then Kroger | Processed in real time and not stored. The server has no database, logs only fixed words and numbers (`apps/web/src/lib/kroger-broker/server.ts`), and holds the IP address only in memory as a rate-limit key that is never logged (`broker.ts`, `clientKeyFrom`). See the open point below. |
| Crash reports and usage statistics | Apple, if the user turned on Share With App Developers | Apple's own mechanism, not code in the app. Not declared by developers. |

---

## Points the owner must confirm before answering

These are the only places where "Data Not Collected" depends on something the
code cannot prove.

1. **Vercel request logs for the token server (Sign in with Kroger).** The
   token server keeps nothing, but its host keeps its own request logs, which
   include the device's IP address. Check what the project's Vercel plan
   retains for `/api/grocery/kroger/token` and who can read it.
   - If the logs are short-lived operational logs that are not used for
     anything: keep **Data Not Collected**. This matches Apple's "IP address
     sent on a server call and not retained" example as closely as any hosted
     server can.
   - To be conservative instead: answer **Yes, we collect data** and declare
     **Other Data > Other Data Types**, purpose **App Functionality**, **Not
     linked** to the user, **Not used for tracking**. (Not Identifiers >
     Device ID: an IP address is not a device identifier, and the server does
     not use it as one.)
   - Recommendation: keep **Data Not Collected**, and turn off or shorten log
     retention for that route if the plan allows.
2. **Whether the release build offers Sign in with Kroger at all.** It is
   offered only when `EXPO_PUBLIC_KROGER_CLIENT_ID` and
   `EXPO_PUBLIC_KROGER_BROKER_URL` are set for the EAS build. If they are not
   set, point 1 does not apply.
3. **Weather and Coarse Location.** Apple defines Coarse Location as location
   "with lower resolution than a latitude and longitude with three or more
   decimal places". The forecast request sends two decimal places to
   Open-Meteo. Open-Meteo is not a "third-party partner" under Apple's
   definition (no Open-Meteo code is in the app) and the developer never
   receives the coordinates, so the recommended answer stays **Data Not
   Collected**. The conservative alternative is to declare **Location > Coarse
   Location**, purpose **App Functionality**, **Not linked**, **Not used for
   tracking**. This is the owner's call; it was left open in `data-safety.md`.
4. **Privacy manifest.** Required-reason APIs (file timestamps, user defaults,
   disk space, system boot time) are declared by each library's own privacy
   manifest, which Expo merges at build time. App Store Connect emails an
   `ITMS-91053` warning if one is missing. Build 3 was accepted; check the
   email for that build for any `ITMS-9105x` warning before submitting.

## Related answers elsewhere in App Store Connect

| Question | Answer | Where |
|---|---|---|
| Tracking (App Tracking Transparency) | Not used. No `NSUserTrackingUsageDescription`, no tracking SDK. | `app.config.ts` |
| Account deletion (Guideline 5.1.1(v)) | Not applicable: no accounts. Settings > Security & data > Backup & Restore > Erase all data deletes everything on the device. | [`review-notes.md`](./review-notes.md) |
| Export compliance | `usesNonExemptEncryption: false`. The app uses only the system's HTTPS. The PIN hash (PBKDF2) and the Kroger PKCE code challenge (SHA-256) are hashing for authentication, which is exempt. | `app.config.ts` |
| Age rating | See [`app-store-listing.md`](./app-store-listing.md), "Age rating questionnaire". | — |

## When this file must change

- Household sync ships (it is off today). Sync goes through the user's own
  iCloud account (CloudKit private and shared databases), which the developer
  cannot read, so it is expected to stay "Data Not Collected", but confirm it
  against the sync spec and update this file and `PRIVACY.md` in the same pull
  request.
- An on-device error log with a Send report option (#268) ships. It stays "Data
  Not Collected" only if nothing is sent without the user's tap each time.
- Any new network request, SDK, permission or Keychain item.
