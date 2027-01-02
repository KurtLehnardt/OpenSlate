# App Store Connect listing — OpenSlate (iOS)

Field limits below were verified against Apple's current documentation:
[App Information](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information/),
[Platform Version Information](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/),
[Product Page](https://developer.apple.com/app-store/product-page/).
Character counts in the "used" column were computed from the exact text in this
file.

> Read [`README.md`](./README.md) first. The app name has not been cleared as a
> trademark, and the copy leaves out every web-only feature on purpose.
>
> The copy is for a build with Household sharing and Sign in with Kroger (issue
> #258, decision of 28 December 2026). `lib/store-listing.test.ts` checks the
> limits and the counts below.

---

## Metadata

| Field | Limit | Used | Value |
|---|---|---|---|
| App Name | 2–30 chars | **26** | `OpenSlate: Family Calendar` |
| Subtitle | 30 chars | **26** | `Chores, lists & meal plans` |
| Promotional Text | 170 chars | **168** | see below |
| Description | 4,000 chars | **3,892** | see below |
| Keywords | 100 **bytes** | **97** | see below |
| What's New | 4,000 chars | **154** | not shown for 1.0; copy for 1.0.1 below |
| Copyright | — | — | `2026 OpenSlate` — replace with the legal entity name once one exists |

Promotional text is the **only** field on this list that can be changed without
submitting a new build ("You can update promotional text at any time without
having to submit a new version of your app"). Everything else is tied to a
version submission, so get it right the first time.

### App Name — `OpenSlate: Family Calendar`

Apple indexes the app name and subtitle for search, so the words "OpenSlate",
"Family", and "Calendar" do **not** need to appear in the keyword field.

### Subtitle — `Chores, lists & meal plans`

Names the three things the app does that the word "calendar" does not cover.

### Promotional Text

```
The family calendar, chores that earn stars, shopping lists and a week of meals in one app. Share the household through your own iCloud. No OpenSlate account to create.
```

### Description

```
OpenSlate keeps a household on the same page.

A family calendar you can read at a glance, chores that are actually worth something, shopping lists, and a meal plan for the week ahead. No OpenSlate account to create.

A FAMILY CALENDAR
See the month, the week, the day or a running schedule. Add an event in a few taps, give it to a family member, and it shows in their colour. Tap a name to see one person's week. An event you add in OpenSlate can count down the days, to a birthday or a trip.

YOUR OTHER CALENDARS
Turn on the iCloud, Google, Outlook or Exchange calendars already set up on your device, and add or change their events from OpenSlate. Calendar data is read and written on this device only, and you choose which calendars OpenSlate can see. Paste a school or team calendar link and its events appear next to yours. Got a school letter instead? Import its dates from a photo or a PDF, and check each one before it is added.

CHORES THAT EARN STARS
Decide what each job is worth, and assign it, or leave it open to whoever gets there first. Routines keep morning, afternoon and evening in order. Every completion is kept, so you can see who did what. A wall display shows each person's chores side by side.

REWARDS WORTH SAVING FOR
Give each reward a star price: screen time, a trip to the pool, picking Friday's dinner. Kids ask for a reward when they have saved enough. A grown-up approves it.

LISTS FOR EVERYTHING
Groceries, packing, the hardware store. Tick items off as you go.

THE WEEK'S MEALS
Let Plan my week suggest meals from your own recipes, swap what you don't like, and add the ingredients to a shopping list. Start with the starter recipes, or add yours by typing, pasting, from a web page or from a photo of a recipe card. Keep a pantry, and each recipe shows what you already have and what is missing. "What can I make?" finds recipes for what you have in the kitchen: pick it, type it or say it. Speech is turned into text on your device, and the sound is never stored or sent.

SHARE THE HOUSEHOLD (OPTIONAL)
Turn on Household sharing to keep your iPhone and iPad in step through your own iCloud, and invite the other parent to the same household. Only the people you invite can open it. OpenSlate cannot see it. Needs iCloud on each device; changes travel while the app is open, and right after you add something with Siri.

ON THE KITCHEN COUNTER
Leave an iPad where everyone can see it. The Today screen shows the day's events, chores and dinner. When nobody is using it, a screensaver shows the time and your family photos, and sleep mode dims it overnight. A PIN keeps settings and reward approvals for grown-ups.

WORKS OFFLINE
Your household is stored on your device, and in your own iCloud only if you turn on sharing. No ads and no tracking. Back up to a file whenever you like.

WEATHER (OPTIONAL, OFF BY DEFAULT)
Choose your town and see the forecast on the Calendar. With Weather on, a rounded location (about 1 km, for the town you chose, never your device's location) is sent from your device to Open-Meteo, a free weather service with no account. Weather data by Open-Meteo.com (CC BY 4.0).

LABS (OPTIONAL, OFF BY DEFAULT)
Kroger grocery cart, for shoppers in the United States: sign in with your Kroger account, search Kroger for the items on a shopping list, pick the products you want, and add them to your Kroger cart. When you tap Search, the item names on the list and your chosen store are sent from your device to Kroger. With Sign in with Kroger, the one-time sign-in code and renewal token pass through the OpenSlate token server, which stores neither (its host may log your IP address). Your Kroger sign-in details stay in the iOS Keychain. OpenSlate never checks out for you. OpenSlate is not made or endorsed by Kroger.

OpenSlate is free to use.

Privacy policy: https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md
```

> **Copy rule (#296).** Describe only what the build in review does. The LABS
> paragraph is true only for a build with Sign in with Kroger, and the SHARE THE
> HOUSEHOLD paragraph only for a build with Household sharing. The production
> build has both, or it does not start (`scripts/store-build-check.js`). There is
> no web dashboard and no AI feature in the copy, because this version has
> neither.
>
> **No AI in the texts.** The store build has no AI (`EXPO_PUBLIC_OPENSLATE_AI`
> is `off`, `lib/ai/build.ts`). Do not name AI in the description, the keywords,
> the screenshots or the review notes until a store build has it.
>
> **No Terms of service line.** `https://skylite.app/terms` did not resolve when
> checked on 2026-12-22, and a dead link in the description invites a
> Guideline 2.1 rejection. Without a custom licence agreement, Apple's standard
> EULA applies, which is fine for a free app with no accounts. Add the line
> back only once the page exists.

### Keywords

Comma-separated, **no spaces**: every space costs a byte against the 100-byte
budget. Terms already in the name or subtitle are omitted because Apple indexes
those fields too.

```
pantry,household,kids,stars,countdown,routine,todo,recipes,organizer,planner,grocery,tasks,shared
```

### What's New (copy for version 1.0.1)

Apple: this field "isn't available for the first version of the app", so it
stays empty for 1.0.0. Use this copy for the first update, edited to say what
changed.

```
This version brings fixes and small improvements. Thank you to everyone who
reported a problem: More > Help & about > Report an issue reaches us directly.
```

---

## Categories

Apple has **no** Parenting, Family, or House & Home category; that list is
Play's. The full iOS list is at
[developer.apple.com/app-store/categories](https://developer.apple.com/app-store/categories/).

| | Choice | Why |
|---|---|---|
| Primary | **Productivity** | Where Cozi, FamilyWall, and the rest of this category sit. |
| Secondary | **Lifestyle** | Broader household/family discovery. |

**Do not choose the Kids category** (and choose "Not Applicable", not "Made
for Kids", at the end of the age rating questionnaire). Kids triggers
Guidelines 1.3 and 5.1.4: parental gates on every external link and a much
harsher review, and the choice cannot be undone after approval. OpenSlate is
used *by* families; it is not a children's app in Apple's sense.

Subcategories exist only for Games and Stickers, so there is nothing further to
pick.

---

## URLs

| Field | Required? | Value |
|---|---|---|
| Privacy Policy URL | **Mandatory** (Guideline 5.1.1(i)) | `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md` (opens without a sign-in, because the repository is public) |
| Support URL | **Mandatory**: "must lead to actual contact information" | `https://github.com/KurtLehnardt/OpenSlate/blob/main/docs/support.md`. It names the contact methods: Report an issue in the app, GitHub issues, and private security reports. A bare issues list may be challenged as not being contact information. Before submitting, the owner turns on private vulnerability reporting (repository Settings > Security) so that link works, and may add GitHub Discussions or a project contact address (never a personal one) to the page. |
| Marketing URL | Optional | Leave blank. `https://skylite.app` did not resolve on 2026-12-22. |

All URLs entered must resolve over HTTPS before submission. Apple lists broken
links and empty websites among its most common rejection causes.

The privacy policy must also be reachable **inside** the app. It already is:
`app/settings/about.tsx` opens the same URL (`PRIVACY_URL` in `lib/constants.ts`).
The repository must be public for it to resolve.

---

## Age rating questionnaire

Apple replaced the old bands on **24 July 2025**: the tiers are now **4+, 9+,
13+, 16+, 18+**; 12+ and 17+ are gone
([Apple Developer News](https://developer.apple.com/news/?id=ks775ehf)).
Definitions are from
[Age ratings values and definitions](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/),
checked on 2026-12-22.

### Unrestricted Web Access: No (decision #216)

Apple's definition: "Users can navigate to any webpage within the app or freely
browse the web. *May include: embedded browser functionality or browser app.*"
It puts an app in the **16+** tier on its own.

Earlier builds opened a recipe's source link (any address a user typed or
imported) and the Report an issue page in an in-app browser
(SFSafariViewController through `expo-web-browser` `openBrowserAsync`). That
is browsing "within the app", so the honest answer was Yes and the rating 16+.

Since #216 every web link opens **outside** the app with `Linking.openURL`
(Safari or the user's default browser): the recipe source link
(`lib/open-source-url.ts`), Report an issue (`lib/open-issue.ts`), the privacy
policy, the Kroger cart page, the Kroger developer site, the Anthropic and OpenAI pages
for keys, prices and stored data, the weather credit links and the App Store link. `lib/no-in-app-browser.test.ts` fails if an
in-app browser or a web view comes back. The remaining web surfaces are not
browsing:

- **Kroger sign-in** (Labs, off by default, behind the PIN when one is set)
  uses `WebBrowser.openAuthSessionAsync`, the system sign-in sheet
  (ASWebAuthenticationSession), for Kroger's own sign-in page. It closes when
  sign-in finishes and has no address bar.
- **Recipe import from a web page** and **calendar subscriptions** download
  one address the user typed, read it as data on the device and show no web
  page.
- **Pinterest links** are recognised from the text and never fetched; the app
  tells the user to find the original recipe site in Pinterest instead.

If a build ever brings back an in-app browser, the answer becomes Yes and the
rating 16+.

### In-App Controls
| Question | Answer | Basis |
|---|---|---|
| Parental Controls | **Yes** | The optional Security PIN (Settings > Security & data > Security PIN, also offered during setup) is set on the device and gates admin settings, Labs, reward approvals and marking chores done for someone else (`lib/pin-guard.ts`, `components/ParentalLock.tsx`). It is off until an adult sets one. "No" is also defensible, because the PIN restricts settings rather than content. Neither answer raises the rating. |
| Age Assurance | **No** | No age verification of any kind. |

### Capabilities
| Question | Answer | Basis |
|---|---|---|
| Unrestricted Web Access | **No** | See the section above. |
| User-Generated Content | **No** | Apple's definition is "the broad distribution of content created by users". What people type stays on their devices and, with Household sharing on, in the private iCloud of one household. Only people the owner invites by name can open it: there is no public link, no search and no way to find another household. That is private use, not broad distribution. |
| Social Media | **No** | No feed, no profiles, no following, no comments, no distribution to other users. This question has been compulsory since September 2026 ([Apple Developer News](https://developer.apple.com/news/?id=tlur8uvi)). |
| Messaging and Chat | **No** | No chat or messaging feature. An invitation to a household is sent by the owner from Messages or Mail, outside the app. |
| Shared Location | **No** | The app does not use the device's location. Weather uses a town the user types, rounded to about 1 km, and sends it only to Open-Meteo. |
| Advertising | **No** | No ad SDK, no ad inventory, no sponsored content. |

### Mature Themes / Medical or Wellness / Sexuality or Nudity / Violence / Chance-Based Activities
All **None** or **No**. The app ships no editorial content of any kind: every
word on screen is either interface text or something a household member
typed, plus 16 plain starter recipes. This version has no AI or generative
feature: the store build leaves AI with your own key out. **Answer the questionnaire
again before the first build with AI.** Stars and rewards are a chore
chart, not a contest, gambling or loot box: nothing is random and nothing is
bought.

### Age Categories and Override
**Not Applicable.** Do not choose Made for Kids (it cannot be undone after
approval) and do not override.

### Expected rating

**4+.** Check the calculated rating shown under Additional Information before
saving. If it is higher than 4+, one of the answers above was entered
differently.

---

## App Review Information (the reviewer-facing form, not the public listing)

Paste from [`review-notes.md`](./review-notes.md). In short:

- **Sign-in required:** No. There is no OpenSlate account, so leave the demo
  account fields empty.
- **Notes:** the text in `review-notes.md` (what the app does, how to reach
  each feature, how to see Household sharing with one device, and that the
  Kroger feature is optional).
- **Contact:** a phone number and email that a human answers. These are
  private to Apple; do not put them in this repository.

---

## Content rights

App Store Connect > App Information > **Content Rights** asks whether the app
contains, shows or accesses third-party content.

Recommended answer: **Yes, it contains, shows, or accesses third-party content,
and I have the necessary rights.** This is a statement of the owner. The facts:

| Content | Basis |
|---|---|
| Weather forecasts from Open-Meteo | CC BY 4.0, credited in the app; the free service allows non-commercial use, and the app is free, without ads and purchases (`docs/specs/weather.md`). |
| Kroger product names, prices and pictures | Kroger's public API under its developer terms, shown to the person who signed in and never stored (`docs/specs/kroger-token-broker.md`). Guideline 5.2.2 asks that the terms permit the use, and that proof can be shown on request. |
| Recipes and calendars from an address the user types | The user's own choice, for their own household; the app publishes nothing. |
| Starter recipes, icons and themes | Written for this project or under a licence that allows it. |
