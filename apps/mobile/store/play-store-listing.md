# Google Play Console listing — OpenSlate (Android)

Field limits verified against
[Create and set up your app](https://support.google.com/googleplay/android-developer/answer/9859152),
[Choose a category and tags](https://support.google.com/googleplay/android-developer/answer/9859673),
and [Store listing contact details](https://support.google.com/googleplay/android-developer/answer/113469).

> Read [`README.md`](./README.md) first. The app name carries a live trademark
> risk, and the copy deliberately omits every web-only feature.

---

## Metadata

| Field | Limit | Used | Value |
|---|---|---|---|
| App name | 30 chars | **26** | `OpenSlate: Family Calendar` |
| Short description | 80 chars | **78** | see below |
| Full description | 4,000 chars | **3,787** | see below |

### App name — `OpenSlate: Family Calendar`

Identical to iOS so the two listings are recognisably the same product.

### Short description

The first text a user sees on the detail page, and the line that shows in
search results. 80 characters is tight; this spends them on the four things the
app does.

```
Family calendar, chores that earn stars, shopping lists and weekly meal plans.
```

### Full description

Play indexes the app name, short description, and full description for search —
there is no keyword field. Resist the urge to pad: "text blocks or lists that
contain repetitive or unrelated keywords" is Play's second most-cited policy
violation.

```
OpenSlate keeps a household on the same page.

A family calendar you can read at a glance, chores that are actually worth something, shopping lists, and a meal plan for the week ahead. No account to create, nothing to sign in to.

A FAMILY CALENDAR
See the week in whichever view fits: month, week, day, or a running schedule. Add an event in a few taps, give it to a family member, and it shows in their colour. Repeating events, all-day events and events that run past midnight all show up in the same place. Tap a name to see one person's week.

YOUR OWN CALENDARS
Turn on the Google, Outlook or Exchange calendars already set up on your device, give each one to a family member, and add or change events in them from OpenSlate. Calendar data is read and written on this device only, and you choose which calendars OpenSlate can see.

SCHOOL AND TEAM CALENDARS
Paste a school, team or Google Calendar link and its events appear next to yours. The app downloads the calendar straight from the address you paste and only reads it.

CHORES THAT EARN STARS
Set up the jobs that need doing, decide what each one is worth in stars, and assign them, or leave them open to whoever gets there first. Morning, afternoon and evening routines keep the day in order. Mark a chore done and the stars land in that person's balance straight away. Every completion is kept, so you can see who did what.

REWARDS WORTH SAVING FOR
Build a list of rewards with a star price on each: screen time, a trip to the pool, picking Friday's dinner. Kids can see how close they are and ask for a reward when they have saved enough. A grown-up approves it.

LISTS FOR EVERYTHING
Groceries, packing, the hardware store. Add items, tick them off as you go, and clear the list when done.

PLAN THE WEEK'S MEALS
Seven days, four meal slots. Drop in a saved recipe or type what you are making, and add a recipe's ingredients straight to a shopping list. Save recipes by typing them, pasting the text or importing them from a web page. Keep track of what is in the pantry too.

AT HOME ON THE KITCHEN COUNTER
Leave OpenSlate open where everyone can see it. When nobody is using it, a screensaver shows the time and your family photos, and sleep mode dims it overnight.

BUILT FOR A HOUSEHOLD
Add the family, give each person a colour and a role, and pick a colour theme. Set a PIN to keep settings and reward approvals for grown-ups. Reminders are scheduled on the device itself.

LOCAL FIRST, WORKS OFFLINE
Everything is stored on your device, so OpenSlate works with no signal. Your data is not uploaded anywhere. Back it up to a file whenever you like, and restore it from that file.

WEATHER (OPTIONAL, OFF BY DEFAULT)
Turn it on in Settings, choose your town, and see today's forecast on the Calendar, with 7 days one tap away. With Weather on, a rounded location (about 1 km, for the town you chose, never your device's location) is sent from your device to Open-Meteo, a free weather service with no account. Nothing goes through OpenSlate. Weather data by Open-Meteo.com (CC BY 4.0).

LABS (OPTIONAL, OFF BY DEFAULT)
Kroger grocery cart (iPad and iPhone only): sign in with your Kroger account or connect your own Kroger developer app, search Kroger for the items on a shopping list, pick the products you want, and add them to your Kroger cart. When you tap Search, the item names on the list and your chosen store are sent from your device to Kroger. With Sign in with Kroger, the one-time sign-in code and renewal token pass through the OpenSlate token server, which stores neither (its host may log your IP address). Your Kroger sign-in details stay on your device. OpenSlate never checks out for you.

OpenSlate is free to use.

Privacy policy: https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md
```

The Android copy leaves out what the Android build does not have, or marks it:
the Kroger Labs cart is marked iPad and iPhone only (`krogerSupported`), and reading recipes and
school letters from a photo or PDF (the text recognition module,
`modules/openslate-text-recognition`, is Apple-only) and iCloud calendars are
left out.
Everything else matches the iOS description deliberately: divergent store copy
for the same app looks like two products. The same copy rule applies (#296):
household sync is not shipped, so nothing claims the calendar or lists are
shared across family members' devices, and there is no web dashboard to point
to. Add a sync section back when sync ships.

Android behaviour has not been verified for the privacy answers
([`data-safety.md`](./data-safety.md)), so check the Android build before
using this listing.

---

## Category and tags

Unlike Apple, Play offers exactly **one** category plus up to **five** tags
picked from a fixed list.

| | Choice | Why |
|---|---|---|
| Category | **Productivity** | Where the competition sits, and the broadest relevant audience. |
| Alternative | **Parenting** | Play does have this category, unlike Apple. It is a much smaller pond — better ranking, far less traffic. Worth testing after launch; category can be changed later without a new release. |

Suggested tags (choose from Play's picker — the exact strings vary and cannot
be confirmed without Console access):
**Calendar**, **To-do lists**, **Family**, **Household**, **Meal planning**.

---

## Contact details

| Field | Required? | Value |
|---|---|---|
| Email address | **Mandatory** | Play requires one and shows it publicly. Set a monitored address in the Play Console only; the app no longer has a support email. In-app support: Settings > About > Report an issue, which opens a prefilled issue at `https://github.com/KurtLehnardt/OpenSlate/issues` |
| Website | Optional, "highly recommended" | Leave blank until a site exists (`https://skylite.app` did not resolve on 2026-12-22). |
| Phone | Optional | leave blank unless a line is actually answered |
| Privacy policy URL | **Mandatory** for this app | `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md` |

OpenSlate stores personal names and household calendar content on the device,
so the privacy policy is not optional in practice. It must
also be linked **inside** the app — `app/settings/about.tsx` already does.

---

## Other App Content declarations that gate publishing

Play blocks publishing until each of these is answered. None of them is
optional and all of them are easy to forget:

| Declaration | Answer for OpenSlate | Basis |
|---|---|---|
| **Privacy policy** | URL above | — |
| **Ads** | **No ads** | No ad SDK anywhere in `apps/mobile`. |
| **App access** | All functionality is available without special access | There is no sign-in to OpenSlate. The Kroger Labs cart (Sign in with Kroger) is iPad and iPhone only, so it is not in the Android build. |
| **Content rating questionnaire** | Complete it | Leaving it unanswered lists the app as "Unrated", which suppresses distribution in several countries. |
| **Target audience and content** | **Ages 13+**, *not* "designed for families" | See the warning below. |
| **Data safety** | See [`data-safety.md`](./data-safety.md) | — |
| **Government apps / financial features / health** | No to all | — |

### Warning: do not opt into the Designed for Families programme

It is tempting, because the app is for families. Hold off for v1:

Children in OpenSlate exist only as a **member row on the device**: a parent
types their name and picks a colour (`components/household/AddMemberModal.tsx`).
There are no accounts at all, so no child signs up or signs in, and the app
sends nothing about them to the developer.

Declaring a target audience that includes under-13s still pulls OpenSlate into
Play's Families policy: a families-compliant SDK list, extra review, and
policy obligations that would also have to hold for the Kroger and weather
features and for household sync when it ships. **Target 13+ and leave Designed
for Families off** until that review has been done on purpose.
