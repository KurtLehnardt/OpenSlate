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
| Do you or your third-party partners collect data from this app? | **No, we do not collect data from this app**, if the decision rule below allows it. Otherwise Yes, as the rule says. |
| Resulting label | **Data Not Collected** (subject to the rule) |
| Data used to track you | None |
| Data linked to you | None |
| Data not linked to you | None |

Answering "No" skips the per-data-type questions (type, linked to the user,
used for tracking, purposes), so there is nothing else to fill in.

### Why each network call is not collection

| What leaves the device | Where it goes | Why it is not "collected" |
|---|---|---|
| Household data (events, tasks, lists, recipes, names, photos) | Nowhere, in builds without household sync (every build published so far). Local SQLite database and app storage only. | Never transmitted. Backups are files the user shares by hand through the share sheet. |
| Photos and videos of the albums chosen for the screensaver (from the Photos library, iCloud Photos included; iOS only) | Nowhere. Read from the photo library on the device and shown there. Only the album references (name, kind, on-device id) are stored, as a device setting that is not backed up or synced. | Never transmitted by the app. When iCloud Photos keeps only a small copy, iOS downloads the user's own original from the user's own iCloud account, as the Photos app does; that is Apple's system service, and neither the developer nor a partner can access it. See `data-safety.md`, item 6. |
| Speech, while the user says which ingredients they have (iOS only) | Nowhere. Turned into text on the device by Apple's speech recognition with `requiresOnDeviceRecognition`. The audio is not stored; the words are held in memory only. | Never transmitted, not even to Apple. Data processed only on the device is not "collected", so "Audio Data" is not declared. |
| Ingredients, diets, foods to leave out and a wish, for a recipe by Apple's on-device model (iOS only, off by default) | Nowhere. The language model of iOS works on the device (Foundation Models, `SystemLanguageModel`). Held in memory only; a recipe is stored on the device when the user saves it. | Never transmitted, not even to Apple. Data processed only on the device is not "collected", so "Health" and "Other User Content" are not declared. |
| Household rows (not photos), with Household sharing on (only in builds made with `OPENSLATE_ICLOUD_SYNC=1`) | The user's own iCloud private database (CloudKit), on the Apple Account the device is signed in to | The developer cannot read records in a user's private database; the CloudKit Console shows only usage metadata. CloudKit is Apple's framework, not a third-party SDK. See `data-safety.md`, item 11. |
| Recipe web page address (Import from a web page) | The website the user typed, directly from the device | User-initiated request to a site the user chose. The developer and no partner can access it. |
| Calendar subscription address (ICS) | The calendar server the user pasted, directly from the device | Same as above. Refreshed while the app is open, never in the background. |
| Recipe source link, privacy policy, Kroger cart page | Opened in the system browser, outside the app | Ordinary link out. The developer receives nothing. |
| Report an issue: the text the user typed and a diagnostics block (app version, build, OS version, device type, schema number, theme), in the page address | GitHub, in the system browser or the GitHub app | The user writes it, reads it and taps to send it each time, and it goes to GitHub, not to the developer's systems. GitHub is not a "third-party partner" (no GitHub code is in the app), and the developer reads the issue only as a public GitHub issue the user chose to post, so this is not collection by the app. Apple's optional-disclosure rule would not cover it on its own: the report meets every criterion (not for tracking or advertising, infrequent, not the app's main function, optional, shown to the user, sent by the user's choice each time) except that the form does not display "the user's name or account name" (GitHub shows the account only on its own page). If the owner counts the posted issue as collection, declare Other User Content and Other Diagnostic Data, App Functionality, Linked to You (the issue carries the GitHub account), not used for tracking. |
| Reward picture from a web address (older rewards only) | The web host of that address, directly from the device | Only for a reward saved by an earlier version or restored from a backup; the reward form no longer takes an address. The host sees the request and the device's IP address. The developer receives nothing. |
| Kroger product pictures (Labs, off by default) | kroger.com, directly from the device, while the Send to Kroger screen shows search results | Kroger sees the device's IP address with each picture request. The developer receives nothing. |
| Weather: a typed town, then rounded coordinates (2 decimal places, about 1 km) | Open-Meteo, directly from the device. Off by default. | Open-Meteo is an API the app calls, not a vendor whose code is in the app, and the developer never receives the data. See the open point below. |
| Kroger (Labs, off by default): list item names, words typed to search for an item, store id, ZIP code, product codes | Kroger, directly from the device | A service the user turned on and signs in to on Kroger's own page. The developer never receives it. |
| Sign in with Kroger: one-time sign-in code, code verifier, refresh token, device IP address | The OpenSlate token server (`apps/web/src/app/api/grocery/kroger/token`), then Kroger | Processed in real time and not stored by the server. The server has no database, logs only fixed words and numbers (`apps/web/src/lib/kroger-broker/server.ts`), and holds the IP address only in memory as a rate-limit key that is never logged (`broker.ts`, `clientKeyFrom`). Its host's logs and Firewall records are a separate question: see the decision rule below. |
| AI with your own key (Labs, off by default): the user's own API key, to test it and list the models, with the device's languages and the names and versions of the app and the system, which iOS adds to every request. No recipe or family data in this version | Anthropic (`api.anthropic.com`), directly from the device | A service the user has their own account and contract with, used only after a parent read what is sent and agreed. No Anthropic code is in the app, and the developer never receives anything. See point 4 below. |
| Crash reports and usage statistics | Apple, if the user turned on Share With App Developers | Apple's own mechanism, not code in the app. Not declared by developers. |

---

## Points the owner must confirm before answering

These are the only places where "Data Not Collected" depends on something the
code cannot prove.

1. **Sign in with Kroger and the token server.** Apply this rule, which is the same in `data-safety.md` and `SUBMIT.md`:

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

2. **Weather and Coarse Location.** Apple defines Coarse Location as location
   "with lower resolution than a latitude and longitude with three or more
   decimal places". The forecast request sends two decimal places to
   Open-Meteo. Open-Meteo is not a "third-party partner" under Apple's
   definition (no Open-Meteo code is in the app) and the developer never
   receives the coordinates, so the recommended answer stays **Data Not
   Collected**. The conservative alternative is to declare **Location > Coarse
   Location**, purpose **App Functionality**, **Not linked**, **Not used for
   tracking**. This is the owner's call; it was left open in `data-safety.md`.
3. **Privacy manifest.** Required-reason APIs (file timestamps, user defaults,
   disk space, system boot time) are declared by each library's own privacy
   manifest, which Expo merges at build time. App Store Connect emails an
   `ITMS-91053` warning if one is missing. Build 3 was accepted; check the
   email for that build for any `ITMS-9105x` warning before submitting.
4. **AI with your own key (Labs).** In this version the app sends Anthropic only
   the user's own API key, together with the languages of the device and the
   names and versions of the app and the system, which iOS adds to every
   request, so the recommended answer stays **Data Not
   Collected**. The first version that sends recipe data, the family's diets and
   foods to leave out (which can be about health) or a photo needs a decision by
   the owner before it is submitted. Reasons to keep the answer: Apple's
   "third-party partners" are vendors whose code is in the app, there is none of
   Anthropic's, and the family has its own contract with it. Reason to declare:
   Apple also says that an app with a feature for uploading photos must disclose
   that type. This is question 1 for the owner in `docs/specs/recipe-ideas.md`.

## Related answers elsewhere in App Store Connect

| Question | Answer | Where |
|---|---|---|
| Tracking (App Tracking Transparency) | Not used. No `NSUserTrackingUsageDescription`, no tracking SDK. | `app.config.ts` |
| Account deletion (Guideline 5.1.1(v)) | Not applicable: no accounts. Settings > Security & data > Backup & Restore > Erase all data deletes everything on the device. | [`review-notes.md`](./review-notes.md) |
| Export compliance | `usesNonExemptEncryption: false`. The app uses only the system's HTTPS. The PIN hash (PBKDF2) and the Kroger PKCE code challenge (SHA-256) are hashing for authentication, which is exempt. | `app.config.ts` |
| Age rating | See [`app-store-listing.md`](./app-store-listing.md), "Age rating questionnaire". | — |

## When this file must change

- Household sync reaches a release build (today it is only in builds made with
  `OPENSLATE_ICLOUD_SYNC=1`, between devices on one Apple Account and the people
  the owner invites; see `data-safety.md`, item 11). Sync goes through the
  user's own iCloud account (CloudKit private and shared databases, private
  shares only), which the developer cannot read, so it is expected to stay
  "Data Not Collected"; invitations (#280) did not change that. They add the
  household's name as the share's title, a plain field that Apple encrypts with
  its own keys and that the people invited see, and an invitation QR code
  picture in the app's caches. Re-check it when photos (#281) ship.
- An on-device error log with a Send report option (#268) ships. It stays "Data
  Not Collected" only if nothing is sent without the user's tap each time.
- A screen that sends recipe data or a photo to an AI provider (point 4 above).
- Any new network request, SDK, permission or Keychain item.
