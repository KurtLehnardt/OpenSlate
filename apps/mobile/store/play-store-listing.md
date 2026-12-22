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
| Short description | 80 chars | **76** | see below |
| Full description | 4,000 chars | **3,669** | see below |

### App name — `OpenSlate: Family Calendar`

Identical to iOS so the two listings are recognisably the same product.

### Short description

The first text a user sees on the detail page, and the line that shows in
search results. 80 characters is tight; this spends them on the four things the
app does.

```
Shared family calendar, chores that earn stars, lists and weekly meal plans.
```

### Full description

Play indexes the app name, short description, and full description for search —
there is no keyword field. Resist the urge to pad: "text blocks or lists that
contain repetitive or unrelated keywords" is Play's second most-cited policy
violation.

```
OpenSlate keeps a household on the same page.

One calendar everybody can see, chores that are actually worth something, a
shopping list that updates on every phone at once, and a meal plan for the week
ahead. Everything is shared across the household the moment it changes.

A SHARED FAMILY CALENDAR
See the week in whichever view fits: month, week, day, or a running agenda. Add
an event in a few taps, give it to a family member, and it appears in their
colour on everyone's phone straight away. All-day events, events that run past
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

LISTS THAT STAY IN SYNC
Groceries, packing, the hardware store. Add an item on your phone and it is on
everybody else's before they reach the shop. Tick things off as you go.

PLAN THE WEEK'S MEALS
A simple grid — seven days, four meal slots. Drop in a saved recipe or just
type what you are making. Add a recipe's ingredients straight to a shopping
list. Short on ideas? Describe what you have and what you feel like, and
OpenSlate will write a recipe for it.

BUILT FOR A HOUSEHOLD
Invite the family, give each person a colour and a role, and everyone sees the
same thing. Admins can lock the settings behind a PIN. Sign in with Google or
an email address. Everything updates live across devices.

WORKS WHEN THE SIGNAL DOESN'T
Add an event on the train or in a car park and OpenSlate queues it, then sends it
as soon as you are back online. Nothing is lost and nothing needs re-typing.

A COMPANION TO THE OPENSLATE WALL DISPLAY
OpenSlate also runs on a screen in the kitchen, showing the same calendar,
chores, and lists to the whole house. This app is how everyone keeps it up to
date from wherever they are. The wall display, external calendar sync, photos,
and grocery ordering are set up from the OpenSlate web dashboard.

LABS (OPTIONAL, OFF BY DEFAULT)
Kroger grocery cart (iPad and iPhone only): sign in with your Kroger account or
connect your own Kroger developer app, search Kroger for the items on a shopping
list, pick the products you want, and add them to your Kroger cart. When you tap
Search, the item names on the list and your chosen store are sent from your
device to Kroger. If you choose Sign in with Kroger, the one-time sign-in code
and renewal token pass through the OpenSlate token server, which stores neither
(its host may log your IP address); your list items still go straight to Kroger.
Your Kroger sign-in details stay on your device. OpenSlate never checks out for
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

The Android copy drops the "Sign in with Apple" mention (iOS-only,
`app/(auth)/login.tsx` renders that button only on iOS) and swaps "the
underground" for "the train". Everything else matches the iOS description
deliberately — divergent store copy for the same app looks like two products.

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
| Website | Optional, "highly recommended" | `https://skylite.app` |
| Phone | Optional | leave blank unless a line is actually answered |
| Privacy policy URL | **Mandatory** for this app | `https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md` |

OpenSlate handles accounts, personal names, email addresses, and household
calendar content, so the privacy policy is not optional in practice. It must
also be linked **inside** the app — `app/settings/about.tsx` already does.

---

## Other App Content declarations that gate publishing

Play blocks publishing until each of these is answered. None of them is
optional and all of them are easy to forget:

| Declaration | Answer for OpenSlate | Basis |
|---|---|---|
| **Privacy policy** | URL above | — |
| **Ads** | **No ads** | No ad SDK anywhere in `apps/mobile`. |
| **App access** | Provide credentials | Everything is behind sign-in. Supply the same seeded demo account given to Apple. |
| **Content rating questionnaire** | Complete it | Leaving it unanswered lists the app as "Unrated", which suppresses distribution in several countries. |
| **Target audience and content** | **Ages 13+**, *not* "designed for families" | See the warning below. |
| **Data safety** | See [`data-safety.md`](./data-safety.md) | — |
| **Government apps / financial features / health** | No to all | — |

### Warning: do not opt into the Designed for Families programme

It is tempting — the app is for families. It would be a mistake, and it hinges
on a specific fact about the code:

Children in OpenSlate normally exist as a **row in the `members` table with no
login** — a parent types their name and picks a colour, and `user_id` stays
null. That model has no children's accounts and no children's data in the
COPPA sense.

But an admin can also **invite someone with the `child` role**
(`components/household/InviteMemberModal.tsx`), and accepting that invite
creates a real `auth.users` record with that person's own email and password.
So the app *can* have self-registered child accounts.

Declaring a target audience that includes under-13s pulls OpenSlate into Play's
Families policy and COPPA: verifiable parental consent, a families-compliant
SDK list, no collection of persistent identifiers from children, and a separate
review track. **Target 13+ and leave Designed for Families off.**

If you ever want the under-13 audience, the prerequisite is removing `child`
from the invite role options in *both* apps, so that children provably cannot
hold accounts — and then re-verifying that claim rather than asserting it.
