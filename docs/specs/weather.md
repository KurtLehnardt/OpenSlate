# Weather on the calendar (Open-Meteo, no account)

Closes issues #181 and #182. The mobile app is local first: no server, no account. Weather is an opt-in feature that talks straight from the iPad to Open-Meteo.

## Scope decisions

Issue #181 also asks for a second provider (OpenWeatherMap with the user's own key in SecureStore), hourly data, a 30 minute cache and a coordinate-only privacy claim. Issue #182 asks for an hourly view and a widget on the iPad rail. This change deliberately narrows that, and the narrowing is listed under "Deferred" so nothing is lost silently:

- One provider, Open-Meteo, which needs no key. So there is no secret to store, nothing new in SecureStore and nothing to keep out of backups.
- Daily forecast only (7 days), plus today's high and low. No hourly data.
- The cache is kept for one hour and refreshed at most hourly (the owner's requirement for this change), not 30 minutes.
- The chip sits in the calendar header. The iPad rail placement is deferred.

## Phase A: Open-Meteo terms, read on 2026-12-20

Sources read: the terms page (https://open-meteo.com/en/terms), the licence page (https://open-meteo.com/en/licence), the forecast API docs (https://open-meteo.com/en/docs) and the geocoding API docs (https://open-meteo.com/en/docs/geocoding-api).

| Question | Answer | Source |
|---|---|---|
| Is an API key needed? | No, not for the free non-commercial tier. The optional `apikey` parameter and a `customer-` server prefix exist only for commercial use. | docs, geocoding docs |
| Free for non-commercial use? | Yes. | terms |
| What does "non-commercial" mean? | It follows Creative Commons' reading. Open-Meteo's own examples of non-commercial use are "Private or non-profit websites or apps that do not have subscriptions or advertising", personal home automation, public research, educational content and tip-jar donations. Commercial examples are "Websites or apps that have subscriptions or display advertisements." | terms |
| Does a free open-source app qualify? | Yes, as long as the app is free to use, has no advertising and has no subscription. Open-Meteo does not mention open-source apps by name, so this rests on the "private or non-profit apps without subscriptions or advertising" wording. | terms |
| What if the app is ever sold? | Selling the app, adding a paid tier, a subscription or ads makes it commercial. The owner would then need a paid Open-Meteo plan. The plan is keyed (`apikey`), and the app has no server to hold a key safely: a key shipped inside the app can be extracted. So a paid OpenSlate would need either a different provider, a small proxy that the owner runs (which breaks the "no backend" rule), or the user's own key. This is a real constraint on the repo's `docs/monetization-plan.md`, which lists subscription tiers. Nothing in this change blocks that, but the weather feature would have to be removed or re-sourced before any paid tier ships. | terms, pricing wording |
| Attribution? | The data is CC BY 4.0. The licence page says the credit must "provide a link to the licence" and "indicate if changes were made", and asks for a link "next to any location Open-Meteo data are displayed", for example "Weather data by Open-Meteo.com" linking to open-meteo.com. | licence |
| Where to show it in this app | Directly under the forecast in the forecast sheet, and in Settings, Weather. Both are links that open the system browser. The header chip is a small glance into the sheet and not a place where the data is shown as text beside a location, so the credit is on the sheet it opens. | design choice, see R12 |
| Rate limits (free tier) | Fewer than 10,000 calls per day, 5,000 per hour and 600 per minute, counted per IP address and application. One iPad refreshing hourly makes about 24 calls a day. Typing a town makes one geocoding call per search tap (R5), not per keystroke. | terms |
| Is geocoding by place name allowed? | Yes. `https://geocoding-api.open-meteo.com/v1/search?name=...&count=...&language=...` searches by place name or postal code with no key. Two characters match exactly, three or more match as a prefix, and single-character searches return nothing. Place data comes from GeoNames. The geocoding API is under the same non-commercial rule. | geocoding docs |
| Caching or storage rules? | None are stated on the pages read. The app stores only its own derived forecast (day, code, high, low) and keeps no raw responses. | terms |

Conclusion: the terms fit a free, open-source, ad-free, subscription-free app. No stop condition was hit. The two follow-ups for the owner are the commercial note above and the App Store privacy label (see "Privacy and store copy").

## Requirements

Settings and storage

- R1. Weather is off by default. Nothing is requested from Open-Meteo until the user turns it on and has chosen a place.
- R2. Settings, Weather (a new screen reached from More, Preferences) has: an on/off switch, a place search, the chosen place, units, and the attribution line. It sits behind the same admin gate as other settings screens.
- R3. The user chooses a place by typing a town or postal code and tapping Search. The app calls Open-Meteo geocoding once per tap, shows at most 5 results labelled "Name, region, country", and the user taps one. There is no device location: `expo-location` is not a dependency of this app, so "Use my location" is skipped. Nothing is added.
- R4. Units are Fahrenheit or Celsius. The default follows the device region (Fahrenheit for the United States, Liberia and Myanmar, Celsius otherwise), and an explicit choice is kept.
- R5. The search runs only on an explicit Search tap or the keyboard's Search key, never as the user types, and ignores a query shorter than 2 characters. It is also disabled while Weather is off (the text is never sent then), with the hint "Turn on Show weather to search".
- R6. Stored: one kv key `weather.settings` holding JSON `{ enabled, unit, place }`, where `place` is `{ name, lat, lon }` with lat and lon rounded to 2 decimals (about 1 km). The place name is stored as the user saw it. No country code, timezone or other geocoder field is kept. The key is in `BACKUP_KV_KEYS`. Values read back from a backup are never trusted: anything malformed reads as the default (off, no place).
- R7. The forecast cache is a separate kv key `weather.cache` (device only, not in backups, deleted by Erase all data because eraseAll clears kv). It holds `{ fetchedAt, lat, lon, unit, days, zone }`. A cache whose place differs from the current settings is ignored. A cache in the other unit is kept and its numbers are converted on the device (R12a).

Fetching

- R8. The only network calls are `GET https://api.open-meteo.com/v1/forecast` and `GET https://geocoding-api.open-meteo.com/v1/search`. The request carries only the rounded coordinates (or the search text) and fixed parameters. No device or household identifier is sent.
- R9. Requests use the existing hardened pieces: https only, the origin checked against an allow-list of those two hosts, no redirects followed, no cookies, a 15 second timeout that covers the body, a 256 KB body cap, and a JSON content type. Failures become fixed messages that never contain the request.
- R10. The forecast is refreshed when the app comes to the foreground if the cache is older than 1 hour, and, while the app stays open, a check every 30 minutes that asks Open-Meteo only if the cache is over an hour old (so a request happens at most about once an hour). There are no background tasks. With weather off or no place chosen there is no timer and no request.
- R11. Offline or failed: the last cached forecast stays on screen with "Updated <time>" in the user's time format. The last failure message is kept in memory only (never stored) and shown as plain text in the sheet with a Try again button (and pull to refresh); the chip stays, muted, when there is a failure and a saved forecast for today, and becomes a muted "Weather" chip when there is a failure and none. With no failure and no forecast for today the chip is hidden. A failed try counts as the hour's try: the time of the last attempt is kept in memory per place and unit, and a foreground or timer refresh within an hour of it does nothing (this is the backoff). Only the user's pull to refresh or Try again, a change of place or unit, or a restart of the app asks sooner.

Display

- R12a. "Today" is the date at the forecast's own place: the answer's `timezone` name (with `utc_offset_seconds` as the fallback when the name is missing or unknown) is kept with the cache, and today's chip and the sheet's "Today" and "Tomorrow" use that date, re-read every minute. A cache saved without a zone uses the household's today. Switching units uses the saved forecast converted on the device (once, to a whole degree), so it works offline; the next refresh replaces it with the service's own numbers.
- R12. A weather chip in the calendar header row shows today's icon and "high/low" in the chosen unit. It is hidden when weather is off, when no place is chosen, or when there is no forecast at all. Tapping it opens a forecast sheet. The sheet lists 7 days (weekday, icon, short condition, high and low), then "Updated <time>", then the attribution link "Weather data by Open-Meteo.com" (CC BY 4.0).
- R13. The week view shows each day's icon in its day header when a forecast covers that day. The month view is not changed (see Deferred).
- R14. Icons come from the already installed Ionicons set, mapped from WMO weather codes by one pure table. Unknown codes map to a neutral cloud icon and the label "unknown" ("Unknown" at the start of a line).
- R15. Accessibility: the chip reads "Today, sunny, high 54, low 38" (a negative number is read as "minus 3"), the sheet rows read "Tuesday, light rain, high 48, low 39", the chip and every row target is at least 44 pt, and decorative icons are hidden from VoiceOver.
- R16. Design rules: theme tokens only (the colour-literal guard passes with no new allowlist entry), the sheet uses `usePresented`, times go through `useTimeFormat` (the time-format guard passes with no new allowlist entry), and the screensaver, sleep mode and idle timer are unaffected (a new sheet only blocks the screensaver while it is visible, like every modal).

Guards and privacy

- R9a. Both requests send `Cache-Control: no-store`. The geocoding service answers `Cache-Control: public, max-age=86400`, and expo/fetch does not pass the `cache` option on to iOS, so the header is a request, not a guarantee. The privacy policy says iOS may keep a temporary copy if it is not honoured, and the device check at the end of the manual checklist is REQUIRED before a release.
- R17. `lib/no-cloud-code.test.ts` keeps blocking the removed cloud packages everywhere, and gains a narrow Open-Meteo allowance: the two host names may be written only in `lib/weather/client.ts`, nothing else under `lib/weather` may call `fetch`, `expo/fetch` may be bound only in `components/weather/weatherRuntime.ts`, and the Open-Meteo names may appear in no other source file (the link to open-meteo.com for attribution lives in one constant in `lib/weather/attribution.ts`). Mutation tests prove each rule.
- R18. `PRIVACY.md` and the byte-identical `docs/privacy-policy.md`, `apps/mobile/store/data-safety.md` and both store listings say: weather is off by default; when on, the rounded place coordinates (2 decimals) or the town text you search are sent from the device to Open-Meteo, which also sees the device's IP address; nothing goes through the developer; only the place name, rounded coordinates, unit and the last forecast are stored; the place is in backups, the forecast is not. A document test pins these.

## Privacy and store copy

Open-Meteo receives an approximate location (2 decimals is about 1 km) and the IP address. The developer receives nothing, so the developer-collected "Data Not Collected" answer stays true in the same way it does for the Kroger Labs feature. Apple's App Privacy label asks about data sent to third-party services as well. Whether approximate location sent to a service the user switched on must be declared there is the owner's call. This change records the question in the data safety notes and in the PR description and does not decide it.

## Test plan (written before the code)

Unit tests (Vitest, run with `pnpm --filter @skylite/mobile test`):

- `lib/weather/codes.test.ts`: every WMO code in the Open-Meteo table maps to an icon and a label, unknown codes fall back, labels are plain words.
- `lib/weather/units.test.ts`: default unit by region, temperature rounding and the spoken form.
- `lib/weather/parse.test.ts`: recorded forecast fixture parsed to days, with missing or mismatched arrays, nulls, non-numbers, too many days and junk returning a clean failure; geocoding fixture parsed to places with rounding, de-duplication, the 5 result cap and missing fields.
- `lib/weather/settings.test.ts`: defaults, round trip, rounding on save, malformed and hostile stored JSON, lat/lon range checks, and the backup key list.
- `lib/weather/cache.test.ts`: round trip, mismatch of place or unit, staleness at the 1 hour boundary, future `fetchedAt`.
- `lib/weather/client.test.ts`: exact URLs and parameters, host allow-list, refusal of other hosts and http, no redirect following, timeout, body cap, content type, status mapping, no secret or request text in errors.
- `lib/weather/refresh.test.ts`: the backoff after 5xx, 429 and timeout, joining only a wanted request for the same place and unit; `hooks/useWeather.test.ts`: the settings-change-during-fetch sequence, foreground and timer ticks after failures, and the unit conversion; nothing while off, no request while the cache is fresh and fits, a request when it is an hour old or for another place or unit, the old cache kept on failure, one request for two triggers, and a late answer dropped when the settings changed.
- `lib/weather/labels.test.ts`: the spoken labels for the chip and rows, and which days show.
- `lib/no-cloud-code.test.ts`: the Open-Meteo allowance and its mutation tests.
- `lib/db/backup.test.ts` and a weather settings test: `weather.settings` travels with a backup and `weather.cache` does not.
- `lib/weather/privacy-docs.test.ts`: the policy, data safety notes and listings say what R18 requires, and the two policy copies are byte-identical.
- Existing guards run unchanged: colour literals, time format, cloud code.

Checks: `pnpm --filter @skylite/mobile typecheck`, `lint`, `test`, and CI green.

## Manual iPad checklist (not run in this change; no device was available)

1. Fresh install: no weather chip, Settings, Weather is off, and a network inspector shows no call to Open-Meteo.
2. Turn weather on with no place: still no chip and no request.
3. Search "Denver", pick a result, and the chip appears with an icon and high/low in the right unit.
4. Switch units to the other one and the chip and the sheet change at once.
5. Tap the chip: the sheet opens with 7 days, "Updated ..." in the 12 or 24 hour format chosen in Settings, and a working "Weather data by Open-Meteo.com" link.
6. VoiceOver reads the chip as "Today, sunny, high 54, low 38" (or the real values), and each sheet row in full.
7. Airplane mode, then relaunch: the chip still shows the last forecast and the sheet says when it was updated.
8. Leave the app open for over an hour, or background it and return after an hour: the forecast refreshes once. Return after a minute: no new request.
9. Week view shows a small icon in each day header and the headers still fit at the narrowest iPad split width.
10. Dark theme and a large Dynamic Type size: the chip and the sheet stay readable and nothing is clipped.
11. Idle until the screensaver starts and until sleep mode: both still work, and with the sheet open the screensaver does not start.
12. Make a backup, erase all data, restore: the place and unit return, the weather switch returns as it was, the cached forecast does not, and the next foreground fetches again.
13. Turn weather off: the chip disappears at once and no further request is made.
14. REQUIRED before release. Check whether iOS's URL cache keeps the answers: after searching for a town and loading a forecast, inspect the app container (Xcode, Devices and Simulators, Download Container) and look in `Library/Caches/<bundle id>/Cache.db` for an entry for `geocoding-api.open-meteo.com` or `api.open-meteo.com`. Requests send `Cache-Control: no-store`, but expo/fetch passes on only credentials, headers, method and redirect, so the `cache: 'no-store'` option does not reach iOS and the header is only a request, and the geocoding service itself answers `Cache-Control: public, max-age=86400`. There must be no entry. If there is one, the app must clear it or the privacy policy must say so more strongly than its present sentence (iOS may keep a temporary copy if the header is not honoured).
15. Put the iPad in airplane mode, open the forecast sheet: it shows the saved forecast, the failure line and Try again. Switch the unit in Settings, Weather: the sheet and chip change at once with no connection.
16. Calendar header: with weather off the view switcher is centred; with weather on at full width the chip is at the right edge and the switcher is still centred; in a narrow split view the chip has its own row and "Schedule" is not clipped.

## Deferred

- OpenWeatherMap with the user's own key (issue #181), and a provider choice in Settings.
- Hourly forecast for the next 12 hours (issues #181 and #182).
- The 30 minute cache from issue #181 (this change uses one hour as requested).
- iPad rail placement of the widget (issue #182).
- A per-day icon in the month view, where the day cell is already crowded with event chips and dots.
- "Use my location" (needs `expo-location`, a new native module and a permission string).
- Postal code search quality: Open-Meteo matches postal codes only in some countries.
- A decision on the App Privacy label for approximate location.
