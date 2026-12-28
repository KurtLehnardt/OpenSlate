# App Store Connect listing — OpenSlate (iOS)

Field limits below were verified against Apple's current documentation:
[App Information](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information/),
[Platform Version Information](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/),
[Product Page](https://developer.apple.com/app-store/product-page/).
Character counts in the "used" column were computed from the exact text in this
file.

> Read [`README.md`](./README.md) first. The app name carries a live trademark
> risk, and the copy deliberately omits every web-only feature.

---

## Metadata

| Field | Limit | Used | Value |
|---|---|---|---|
| App Name | 2–30 chars | **26** | `OpenSlate: Family Calendar` |
| Subtitle | 30 chars | **26** | `Chores, lists & meal plans` |
| Promotional Text | 170 chars | **155** | see below |
| Description | 4,000 chars | **3,969** | see below |
| Keywords | 100 **bytes** | **96** | see below |
| What's New | 4,000 chars | **264** | not shown for 1.0; copy for 1.0.1 below |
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
The family calendar, chores that earn stars, shopping lists and a week of meals in one app. Everything is stored on your device, with no account to create.
```

### Description

```
OpenSlate keeps a household on the same page.

A family calendar you can read at a glance, chores that are actually worth something, shopping lists, and a meal plan for the week ahead. No account to create.

A FAMILY CALENDAR
See the week in whichever view fits: month, week, day, or a running schedule. Add an event in a few taps, give it to a family member, and it shows in their colour. Repeating events, all-day events and events that run past midnight all show up in the same place. Tap a name to see one person's week.

YOUR OWN CALENDARS
Turn on the iCloud, Google, Outlook or Exchange calendars already set up on your device, give each one to a family member, and add or change events in them from OpenSlate. Calendar data is read and written on this device only, and you choose which calendars OpenSlate can see.

SCHOOL AND TEAM CALENDARS
Paste a school, team or Google Calendar link and its events appear next to yours. The app downloads the calendar straight from the address you paste and only reads it. Got a school letter instead? Import its dates from a photo or a PDF: the text is read on your device, and you check each event before it is added.

CHORES THAT EARN STARS
Set up the jobs that need doing, decide what each one is worth in stars, and assign them, or leave them open to whoever gets there first. Morning, afternoon and evening routines keep the day in order. Mark a chore done and the stars land in that person's balance straight away. Every completion is kept, so you can see who did what.

REWARDS WORTH SAVING FOR
Build a list of rewards with a star price on each: screen time, a trip to the pool, picking Friday's dinner. Kids can see how close they are and ask for a reward when they have saved enough. A grown-up approves it.

LISTS FOR EVERYTHING
Groceries, packing, the hardware store. Add items, tick them off as you go, and clear the list when done.

PLAN THE WEEK'S MEALS
Seven days, four meal slots. Drop in a saved recipe or type what you are making, and add a recipe's ingredients straight to a shopping list. Save recipes by typing them, pasting the text, importing them from a web page, or taking a photo of a recipe card, which is read on your device. Keep track of what is in the pantry too.

AT HOME ON THE KITCHEN COUNTER
Leave OpenSlate open where everyone can see it. When nobody is using it, a screensaver shows the time and your family photos, and sleep mode dims it overnight.

BUILT FOR A HOUSEHOLD
Add the family, give each person a colour and a role, and pick a colour theme. Set a PIN to keep settings and reward approvals for grown-ups. Reminders are scheduled on the device itself.

LOCAL FIRST, WORKS OFFLINE
Everything is stored on your device, so OpenSlate works with no signal. Your data is not uploaded to OpenSlate. Back it up to a file whenever you like, and restore it from that file.

WEATHER (OPTIONAL, OFF BY DEFAULT)
Turn it on in Settings, choose your town, and see today's forecast on the Calendar, with 7 days one tap away. With Weather on, a rounded location (about 1 km, for the town you chose, never your device's location) is sent from your device to Open-Meteo, a free weather service with no account. Nothing goes through OpenSlate. Weather data by Open-Meteo.com (CC BY 4.0).

LABS (OPTIONAL, OFF BY DEFAULT)
Kroger grocery cart: sign in with your Kroger account or connect your own Kroger developer app, search Kroger for the items on a shopping list, pick the products you want, and add them to your Kroger cart. When you tap Search, the item names on the list and your chosen store are sent from your device to Kroger. With Sign in with Kroger, the one-time sign-in code and renewal token pass through the OpenSlate token server, which stores neither (its host may log your IP address). Your Kroger sign-in details stay in the iOS Keychain. OpenSlate never checks out for you.

OpenSlate is free to use.

Privacy policy: https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md
```

> **Two versions of the Labs paragraph.** The description above assumes the
> release build offers Sign in with Kroger (any build that is not option (a)
> of the decision rule in `app-privacy.md`). If the release build does not set
> `EXPO_PUBLIC_KROGER_CLIENT_ID` and `EXPO_PUBLIC_KROGER_BROKER_URL` (option
> (a)), replace the LABS paragraph with this one before pasting, because the
> description cannot change without a new version (Guideline 2.3.1). The
> description is then 3,797 characters.
>
> ```
> LABS (OPTIONAL, OFF BY DEFAULT)
> Kroger grocery cart: connect your own Kroger developer app, search Kroger for the items on a shopping list, pick the products you want, and add them to your Kroger cart. When you tap Search, the item names on the list and your chosen store are sent from your device to Kroger. Your Kroger sign-in details stay in the iOS Keychain. Nothing goes through OpenSlate. OpenSlate never checks out for you.
> ```

> **Copy rule (#296).** Describe only what the shipped build does. Household
> sync (`docs/specs/household-sync.md`) is not shipped and is off, so the copy
> does not say the calendar or lists are shared across family members' devices,
> and there is no web dashboard to point to. When sync ships, add a sync
> section back and update the promotional text, which can change without a
> new build.
>
> **AI with your own key is not in the description on purpose.** It is in Labs,
> off by default, and in this version it only stores and tests a key. Recipes by
> Apple's on-device model are not in it either: they are off by default and exist
> only on devices with Apple Intelligence, so most readers would look for them in
> vain. The review notes and the privacy answers do name both.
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
chores,household,kids,stars,allowance,routine,todo,recipes,organizer,planner,grocery,tasks,chart
```

### What's New (copy for version 1.0.1)

Apple: this field "isn't available for the first version of the app", so it
stays empty for 1.0.0. Use this copy for the first update, edited to say what
changed.

```
OpenSlate is a family calendar with month, week, day and schedule views,
chores that earn stars, a rewards list to spend them on, shopping lists and a
weekly meal planner. Everything is stored on your device, so it works offline,
and there is no account to create.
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
| Privacy Policy URL | **Mandatory** (Guideline 5.1.1(i)) | `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md` (resolved, HTTP 200, on 2026-12-22) |
| Support URL | **Mandatory**: "must lead to actual contact information" | `https://github.com/KurtLehnardt/OpenSlate/blob/main/docs/support.md` (resolves once this file is on `main`). It names the contact methods: Report an issue in the app, GitHub issues, and private security reports. A bare issues list may be challenged as not being contact information. Before submitting, the owner turns on private vulnerability reporting (repository Settings > Security) so that link works, and may add GitHub Discussions or a project contact address (never a personal one) to the page. |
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
policy, the Kroger cart page, the Kroger developer site, the Anthropic pages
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
| User-Generated Content | **No** | Apple's definition is "the broad distribution of content created by users". Everything users type stays on the one device (and in backup files the user shares by hand); nothing is published or shown to anyone outside the device. Household sync is not shipped. Revisit when it ships: even then the content is shared only inside one household. |
| Social Media | **No** | No feed, no profiles, no following, no comments, no distribution to other users. This question has been compulsory since September 2026 ([Apple Developer News](https://developer.apple.com/news/?id=tlur8uvi)). |
| Messaging and Chat | **No** | No chat or messaging feature. |
| Shared Location | **No** | The app does not use the device's location. Weather uses a town the user types, rounded to about 1 km, and sends it only to Open-Meteo. |
| Advertising | **No** | No ad SDK, no ad inventory, no sponsored content. |

### Mature Themes / Medical or Wellness / Sexuality or Nudity / Violence / Chance-Based Activities
All **None** or **No**. The app ships no editorial content of any kind: every
word on screen is either interface text or something a household member
typed, with one exception. On a device with Apple Intelligence, a parent can let
Apple's on-device model write a recipe (off by default, each request by a
parent). Its text is a recipe, it is checked against the family's food settings,
and a person reads it before it is saved. It gives no health advice, and there is no
chat. AI with your own key (Labs, off by default) only stores and tests a key.
**This is the first build in which an AI model writes something: the owner answers the
questionnaire again before submitting it, with this paragraph at hand.** Stars and rewards are a chore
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
  each feature, that Weather and the two Labs features are off by default, and
  that the Kroger feature needs the reviewer's own Kroger account and AI with
  your own key an Anthropic key, so both can be skipped).
- **Contact:** a phone number and email that a human answers. These are
  private to Apple; do not put them in this repository.
