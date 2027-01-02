# App Store Connect: App Privacy answers

The answers for App Store Connect > your app > **App Privacy**, for the iPhone and
iPad build with Household sharing and Sign in with Kroger (issue #258, decision of
28 December 2026). The evidence for each fact is in
[`data-safety.md`](./data-safety.md) and in Part 1 of
[`PRIVACY.md`](../../../PRIVACY.md). If the code changes what it sends, update all
three together.

These answers are statements that the owner of the developer account makes to
Apple. This file recommends them; the owner confirms them.

## The answers to enter

| Question | Answer |
|---|---|
| Privacy Policy URL | `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md` |
| User Privacy Choices URL (optional) | Leave blank |
| Do you or your third-party partners collect data from this app? | **Yes, we collect data from this app** |

Then select exactly these two data types and answer the same three questions for
each of them:

| Data type | Section in the form | Used for | Linked to the user's identity? | Used for tracking? |
|---|---|---|---|---|
| **Device ID** | Identifiers | App Functionality | Yes | No |
| **Other Diagnostic Data** | Diagnostics | App Functionality | Yes | No |

The product page then shows "Data Linked to You: Identifiers, Diagnostics" and no
"Data Used to Track You".

`app.config.ts` (`collectedData`) writes the same two types into the app's
privacy manifest in a store build. If the owner decides on other answers, change
that function and this table together.

## Why, with Apple's words

Quotations are from Apple's
[App privacy details](https://developer.apple.com/app-store/app-privacy-details/),
read on 2026-12-28.

> "Collect" refers to transmitting data off the device in a way that allows you
> and/or your third-party partners to access it for a period longer than what is
> necessary to service the transmitted request in real time.

> "Third-party partners" refers to analytics tools, advertising networks,
> third-party SDKs, or other external vendors whose code you've added to your app.

### (a) The family's own iCloud: the household is not collected

With Household sharing on, the household goes to the private CloudKit database of
the family's own Apple Account, and to the people the owner invites. The developer
cannot open those records, so they are not data that "allows you ... to access it".
CloudKit is Apple's framework and no partner's code is involved. Nothing about the
content of the household is declared: no names, events, photos or lists.

The developer can see something else. Apple's
[CloudKit logs](https://developer.apple.com/icloud/logs/) show the developer one
line for each request, with the time, the platform, the system version, the type of
operation and an "anonymous, container-specific" CloudKit user ID, and "not the
actual data that has changed". Apple's page on App Privacy says about its own services:

> You use Apple frameworks or services, such as MapKit, CloudKit, or App Analytics.
> If you collect data about your app from Apple frameworks or services, you should
> indicate what data you collect and how you use it. You are not responsible for
> disclosing data collected by Apple.

| Option | Reasoning |
|---|---|
| Declare nothing for sharing | Defensible: Apple collects these log lines, not the app. |
| **Declare Other Diagnostic Data (recommended)** | Cautious: the developer can read the lines for days and would use them to find a fault in sharing. |

**Linked to the user: Yes.** Each line carries a CloudKit user ID. It is anonymous, but
it stays the same for one Apple Account in this app, so all lines of one person can be
put together.

### (b) The Kroger token server: the tokens are not collected, the IP address is

With Sign in with Kroger, the one-time code, its verifier and the refresh token
pass through the developer's server to Kroger. The server stores none of them and
logs only fixed words and numbers (`apps/web/src/lib/kroger-broker/server.ts`).
Apple names this case:

> For example, if an authentication token or IP address is sent on a server call
> and not retained, or if data is sent to your servers then immediately discarded
> after servicing the request, you do not need to disclose this in your answers in
> App Store Connect.

The IP address is different, because the server's host keeps it where the developer
can read it. Vercel's
[Firewall page](https://vercel.com/docs/vercel-firewall/firewall-observability)
groups requests by "Client IP Addresses", "User Agents" and "Country" and shows the
past day by default. Its
[runtime logs](https://vercel.com/docs/logs/runtime) are kept for 1 hour to 30 days
depending on the plan; their documented fields do not include the address. No setting
is documented that hides the addresses on the Firewall page. Apple says:

> You collect and store IP address from your users. Declare the relevant data types
> based on how you use IP address, such as precise location, coarse location, device
> ID, or diagnostics.

| Option | Reasoning |
|---|---|
| Declare nothing | Only true if the developer cannot read any stored address. Vercel documents no way to reach that. |
| **Declare Device ID (recommended)** | Apple asks to declare the address "based on how you use" it. The only use is to limit requests for each device, and of Apple's examples that is device ID. |
| Declare Device ID and Coarse Location | The wider answer. The same page of the host also shows the country of each request. Nothing uses the country, but Apple also says "Please disclose all data collected from your app". |

**Linked to the user: Yes.** Apple says that "'Personal Information' and 'Personal
Data', as defined under relevant privacy laws, are considered linked to the user",
and an IP address is personal data under the GDPR.

### (c) Everything else is not collected

| What leaves the device | Where it goes | Why it is not declared |
|---|---|---|
| Kroger: item names, words typed to search, store, ZIP code, product codes | Kroger, directly from the device | The developer never receives it. Kroger is not a "partner" in Apple's sense: none of its code is in the app. |
| Weather: the town that is typed, then rounded coordinates | Open-Meteo, directly from the device | The same: none of Open-Meteo's code is in the app, and the developer never receives the place. |
| Address of a recipe page, a calendar subscription or an older reward picture | The website the user chose | The same. |
| Report an issue: the text the user typed and a diagnostics block (app version, build, OS version, device type, schema number, theme), in the page address | GitHub, in the system browser or the GitHub app | The user types it in the app's own form, can read and edit it there, and taps a button each time. The app puts the text into the address of GitHub's page, so GitHub receives it when the page loads, before the user submits the issue there. It goes to GitHub and not to the developer's systems. GitHub is not a "third-party partner" (none of its code is in the app), and the developer reads the text only if the user posts it as a public issue. Apple's rule for optional disclosure would not cover it on its own: the form does not display "the user's name or account name", because GitHub shows the account only on its own page. **The alternative answer:** if the owner counts a posted issue as collection, declare Other User Content and Other Diagnostic Data, App Functionality, linked to the user (the issue carries the GitHub account), not used for tracking. |
| Photos and videos of the albums chosen for the screensaver | Nowhere | Never transmitted by the app. iOS may download the user's own originals from the user's own iCloud. |
| Speech, while the user says which ingredients they have (microphone and speech recognition) | Nowhere | Never transmitted, not even to Apple: every request demands recognition on the device, the sound is not stored, and the words stay in memory. Apple: "Data that is processed only on device is not 'collected'". So Audio Data is not declared. |
| What the user says to Siri, or enters in an OpenSlate action of the Shortcuts app, to add to the grocery list or hear it, to add an event, or to hear what is on today or for dinner (iOS 17 or later) | Nowhere, unless Household sharing is on: then the items and events are in the user's own iCloud with the rest of the household, see (a). An event goes into a calendar of the device if the user chose one for new events | Siri is part of iOS: Apple handles the speech under its own terms, and no code of ours or of a partner receives anything off the device. The app gets text and keeps it in its own storage like a typed item. Its answers are text for Siri or the user's own shortcut. A locked device says events and meals only if the user turned that on. iOS reports the lock some seconds late, and never for a device without a passcode, which therefore answers as if it were unlocked. The developer cannot read it in either place. So no new data type. |
| The small copy of the next seven days for the Home Screen widgets (event titles and times, names, chore counts), only in a build with widgets | Nowhere | It stays in a part of the device that only the app and its widgets can read, outside device backups. The widgets have no network code. Apple: "Data that is processed only on device is not 'collected'". So there is no new data type. |
| A link, text, pictures, a PDF or a calendar file that the user shares to OpenSlate from another app, only in a build with the share sheet | Nowhere by the share sheet, which has no network code. The page of a shared link: as the address of a recipe page above | They wait in a part of the device that only the app can read, outside device backups, until the user opens the app. What is older than seven days is deleted the next time the app or its share sheet runs. In the app they are what the user would have typed or chosen in the recipe import or the event import. So there is no new data type. |
| AI with your own key | Nowhere in the store build, which has no AI | Not in this version. See "AI is not in this version" below. |
| Crash reports and usage statistics | Apple, if the user allows it | "You are not responsible for disclosing data collected by Apple." |

## What the owner confirms

1. The recommended answers above, instead of the other options in (a) and (b): nothing
   for sharing, or Coarse Location as well for the token server.
2. That nobody turned on anything at Vercel that keeps more: no Log Drain, and no
   analytics on the token route.
3. That a report through Report an issue is not declared, or that the alternative answer
   in (c) is used.

## Related answers

| Question | Answer |
|---|---|
| Tracking (App Tracking Transparency) | Not used. There is no tracking SDK and no usage text for it. |
| Account deletion (Guideline 5.1.1(v)) | Does not apply: the app creates no account. See [`review-notes.md`](./review-notes.md). |
| Export compliance | `usesNonExemptEncryption: false`. See [`review-notes.md`](./review-notes.md). |
| Required-reason APIs | Each library declares its own; Expo merges them. App Store Connect sends an `ITMS-91053` email when one is missing. |

## When this file must change

- Any new network request, SDK, permission or Keychain item.
- AI is switched on in a later version (the next section).
- An error log with a Send report button (#268).
- The token server moves to another host, or starts to keep anything.

## AI is not in this version

The code has a Labs feature, AI with your own key, which talks directly from
the device to Anthropic (`api.anthropic.com`), OpenAI (`api.openai.com`) or an address that
the user enters. The production profile sets
`EXPO_PUBLIC_OPENSLATE_AI` to `off`. The store build then has no switch and no
screen for it, except to remove a key that another version saved, and the app refuses
every such request (`lib/ai/build.ts`). A store
build without that setting stops (`scripts/store-build-check.js`). So the answers
above do not cover AI.

The same setting leaves out recipes by Apple's on-device model (`docs/specs/recipe-ideas.md`,
section 5.2). In other builds that model works on the device only and nothing is sent.
Apple: "Data that is processed only on device is not 'collected'". So it would change
no answer.

Before a version with AI is submitted, the owner decides whether to declare more:

- **The test of a key** sends the provider the user's own API key and what iOS adds to
  every request. That changes no answer.
- **"Ask AI to change this plan"** (#88) also sends titles, main ingredients and general
  tags of recipes, and the wish that was typed. It sends no diets, foods to leave out or
  photos.
- **A new recipe on "What can I make?"** (#187) sends the ingredients that were chosen,
  the family's diets and foods to leave out, and the wish that was typed. It sends no
  photos.
- **Finding the foods in a photo on "What can I make?"** (#187) sends a photo of the
  fridge or pantry, made smaller and without its place, time and camera, after a parent
  has seen it and agreed, for each photo. Whatever can be seen in it goes with it.
- **Reading a photographed recipe in the photo import** (#187) sends the photos of its
  pages in the same way, after a parent has seen them and agreed.
- **Reading a document in Import events** (#183) sends the whole text of it, or one photo
  of it, after a parent has seen it and agreed, for each document. Names, addresses, phone
  numbers and notes about health that are in the document go with it. Web and email
  addresses are taken out of the text where the app recognizes them.
- **For recipes, diets, foods to leave out, a document or a photo:** one reading is
  that nothing is declared, because Apple's "third-party partners" are vendors whose
  code is in the app, no provider's code is, and the family has its own contract
  with the provider. The cautious reading is to declare Other User Content, Health if
  diets, allergies or a document are sent, and Photos or Videos if a photo is sent. Recommended:
  the cautious one. The question is also in `docs/specs/recipe-ideas.md`, section 9.
