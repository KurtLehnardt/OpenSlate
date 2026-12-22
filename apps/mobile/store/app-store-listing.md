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
| Promotional Text | 170 chars | **156** | see below |
| Description | 4,000 chars | **3,544** | see below |
| Keywords | 100 **bytes** | **95** | see below |
| What's New | 4,000 chars | **330** | see below |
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
One shared family calendar on everyone's phone — plus chores worth stars,
a shopping list that stays in sync, and next week's dinners, all planned
together.
```

### Description

```
OpenSlate keeps a household on the same page.

One calendar everybody can see, chores that are actually worth something, a
shopping list for the whole family, and a meal plan for the week ahead. It is
local first: everything is stored on your device, with no account to create.

A SHARED FAMILY CALENDAR
See the week in whichever view fits: month, week, day, or a running agenda.
Add an event in a few taps, give it to a family member, and it appears in their
colour. All-day events, events that run past
midnight, and events from calendars you subscribe to (a school, team or Google Calendar link,
which the app downloads straight from the address you paste and only reads) all
show up in the same place.

YOUR IPAD'S OWN CALENDARS
Turn on the iCloud, Google, Outlook or Exchange calendars already set up on your device, give each one to a family member, and add or change events in them from OpenSlate. Calendar data is read and written on this device only. OpenSlate never sends it anywhere, and you choose which calendars it can see.

CHORES THAT EARN STARS
Set up the jobs that need doing, decide what each one is worth from one to five
stars, and assign them — or leave them open to whoever gets there first. Swipe
to mark one done. Stars land in that person's balance immediately, and every
completion is kept, so you can see who did what and when.

REWARDS WORTH SAVING FOR
Build a list of rewards with a star price on each: screen time, a trip to the
pool, picking Friday's dinner. Kids can see how close they are and put in a
request when they can afford it. Grown-ups review requests from the web
dashboard.

LISTS FOR EVERYTHING
Groceries, packing, the hardware store. Add items, tick them off as you go and
clear the list when you are done.

PLAN THE WEEK'S MEALS
A simple grid — seven days, four meal slots. Drop in a saved recipe or just
type what you're making. Add a recipe's ingredients straight to a shopping
list. Short on ideas? Describe what you have and what you feel like, and
OpenSlate will write a recipe for it.

BUILT FOR A HOUSEHOLD
Add the family, give each person a colour and a role. Admins can lock the
settings behind a PIN. There is no OpenSlate account to create.

LOCAL FIRST, WORKS OFFLINE
Everything is stored on your iPad or iPhone, so OpenSlate works with no signal
at all. Your data is not uploaded anywhere. Back it up to a file whenever you
like, and restore it from that file.

A COMPANION TO THE OPENSLATE WALL DISPLAY
OpenSlate also runs on a screen in the kitchen, showing the same calendar,
chores, and lists to the whole house. This app is how everyone keeps it up to
date from wherever they are. The wall display, external calendar sync, photos,
and grocery ordering are set up from the OpenSlate web dashboard.

LABS (OPTIONAL, OFF BY DEFAULT)
Kroger grocery cart: sign in with your Kroger account or connect your own Kroger
developer app, search Kroger for the items on a shopping list, pick the products
you want, and add them to your Kroger cart. When you tap Search, the item names
on the list and your chosen store are sent from your device to Kroger. If you
choose Sign in with Kroger, the one-time sign-in code and renewal token pass
through the OpenSlate token server, which stores neither (its host may log your
IP address); your list items still go straight to Kroger. Your Kroger sign-in
details stay on your device, in the iOS Keychain. OpenSlate never checks out for
you.

WEATHER (OPTIONAL, OFF BY DEFAULT)
Weather: turn it on in Settings, choose your town, and see today's forecast on
the Calendar, with a 7 day forecast one tap away. With Weather on, a rounded location
(about 1 km, for the town you chose, never your device's location) is
sent from your device to Open-Meteo, a free weather service with no account.
Nothing goes through OpenSlate. Weather data by Open-Meteo.com (CC BY 4.0).

OpenSlate is free to use.

Privacy policy: https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md
Terms of service: https://skylite.app/terms
```

### Keywords

Comma-separated, **no spaces** — every space costs a byte against the 100-byte
budget. Terms already in the name or subtitle are omitted because Apple indexes
those fields too.

```
chores,household,kids,stars,allowance,routine,todo,shared,organizer,planner,grocery,tasks,chart
```

### What's New (version 1.0.0)

```
First release.

OpenSlate brings the family calendar to your phone: month, week, day and agenda
views, chores that earn stars, a rewards list to spend them on, shopping
lists and a weekly meal planner. Everything is stored on your device, so it
works offline, and there is no account to create.
```

---

## Categories

Apple has **no** Parenting, Family, or House & Home category — that list is
Play's. The full iOS list is at
[developer.apple.com/app-store/categories](https://developer.apple.com/app-store/categories/).

| | Choice | Why |
|---|---|---|
| Primary | **Productivity** | Where Cozi, FamilyWall, and the rest of this category sit. |
| Secondary | **Lifestyle** | Broader household/family discovery. |

**Do not choose the Kids category.** It triggers Guidelines 1.3 and 5.1.4 —
no third-party analytics, no behavioural advertising, parental gates on every
external link, and a much harsher review. OpenSlate is used *by* families; it is
not a children's app in Apple's sense.

Subcategories exist only for Games and Stickers, so there is nothing further to
pick.

---

## URLs

| Field | Required? | Value |
|---|---|---|
| Privacy Policy URL | **Mandatory** (Guideline 5.1.1(i)) | `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md` |
| Support URL | **Mandatory** — "must lead to actual contact information" | `https://github.com/KurtLehnardt/OpenSlate/issues` (GitHub issues; the app's Report an issue opens a prefilled issue here) |
| Marketing URL | Optional | `https://skylite.app` |

All three must resolve over HTTPS before submission. Apple lists broken links
and empty websites among its most common rejection causes, and Guideline 2.1
requires placeholder content to be "scrubbed before submission".

The privacy policy must also be reachable **inside** the app. It already is:
`app/settings/about.tsx` opens the same URL (`PRIVACY_URL` in `lib/constants.ts`).
The repository must be public for it to resolve.

---

## Age rating questionnaire

Apple replaced the old bands on **24 July 2025**: the tiers are now **4+, 9+,
13+, 16+, 18+**; 12+ and 17+ are gone
([Apple Developer News](https://developer.apple.com/news/?id=ks775ehf)).

Answers below are derived from the mobile source. Where the honest answer
depends on a product decision rather than on code, that is called out.

### In-App Controls
| Question | Answer | Basis |
|---|---|---|
| Parental Controls | **Yes** | `components/ParentalLock.tsx` gates admin actions behind a household PIN. See the caveat below. |
| Age Assurance | **No** | No age verification of any kind. |

> **Caveat on "Parental Controls".** On mobile the PIN can only be *verified*,
> not *set* — setting it is a web-dashboard action — and
> `verify_parental_pin` returns `true` when a household has no PIN configured,
> so on a household that never set one the dialog opens for anyone. Answering
> "Yes" is defensible because the control exists and is enforced server-side,
> but if an App Review tester taps into settings on a fresh household and walks
> straight through the "lock", expect a question. Fixing the mobile-side PIN
> setup before submission is the cleaner answer.

### Capabilities

> **Unrestricted Web Access is Yes since the recipe source link (#148).**
> Apple treats an app that can open arbitrary web pages as giving unrestricted
> web access, and this answer raises the age rating it computes. Check the
> rating shown after the questionnaire before submitting. If a lower rating is
> needed, the source link would have to open in the system browser
> (`Linking.openURL`, outside the app) instead of the in-app browser.
| Question | Answer | Basis |
|---|---|---|
| Unrestricted Web Access | **Yes** | A recipe's source link is any `http://` or `https://` address the user typed or imported (`recipes.source_url`). Tapping it on the recipe screen opens that address with `expo-web-browser` `openBrowserAsync` (SFSafariViewController, `lib/open-source-url.ts`), where the user can follow links to any site. Report an issue also opens GitHub in the same in-app browser. The app has no filter or allow-list for these pages. See the note below on the age rating. |
| User-Generated Content | **Yes** | Event titles and descriptions, task titles, list items, recipes, reward names, and member names are all free text typed by users. |
| **Social Media** | **No** — but see below | There is no feed, no profiles, no following, no comments, no cross-household visibility. Content is visible only to members of one household, all invited by an admin. |
| Social Media Disabled for Users Under 13 | n/a | Only asked if the Social Media answer is Yes. |
| Messaging and Chat | **No** | There is no chat feature and no messages table anywhere in the schema. |
| Advertising | **No** | No ad SDK, no ad inventory, no sponsored content. |

> **The Social Media question is new and is now compulsory.** Apple added it in
> June 2026, and as of **September 2026 it must be answered for new
> submissions, updates, and notarization**
> ([Apple Developer News](https://developer.apple.com/news/?id=tlur8uvi)).
> Declaring it adds a Social Media content descriptor to the product page.
> "No" is the right answer for a closed, invite-only household, but be ready
> to explain the household-invite model if asked.

### Mature Themes / Sexuality / Violence / Chance-Based Activities
All **No**. The app ships no editorial content of any kind — every word on
screen is either UI chrome or something a household member typed.

There is one AI surface: `app/recipe/generate.tsx` sends a cuisine, dietary
restrictions, ingredients, and a serving count to a Supabase edge function
which calls Anthropic, and displays the returned recipe. It is constrained to
recipes and is not a general-purpose chat. It is still worth mentioning in the
App Review notes, because reviewers increasingly ask about generative features.

### Expected rating

**4+**, with a User-Generated Content declaration. UGC is the one thing that
could push it higher, and for a household-scoped, invite-only app it normally
does not.

You may raise the rating manually above Apple's computed value if you want a
higher stated minimum age; you cannot lower it.

---

## App Review Information (the reviewer-facing form, not the public listing)

This is where Apple's single largest rejection bucket lives — over 40% of
unresolved issues are Guideline 2.1 App Completeness, and "missing demo
account" is a named cause. Fill in **all** of it:

- **Sign-in required:** Yes.
- **Demo account:** create a real account on the production Supabase project,
  seeded with a household that has several members, a handful of events across
  the current week, four or five chores with completions, two rewards, a
  populated shopping list, and a meal plan. An empty account looks like a
  broken app.
- **Notes:** explain (a) that OpenSlate also runs as a web wall display and that
  calendar sync, photos, and grocery ordering are configured there, not in the
  app; (b) that the AI recipe generator calls Anthropic's API with the
  parameters the user selects; (c) that account deletion is under
  More → Delete Account and is permanent.
- **Contact:** a phone number and email that a human answers.
