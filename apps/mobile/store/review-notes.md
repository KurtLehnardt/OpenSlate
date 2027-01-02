# App Review Information

What to enter in App Store Connect > your app > the version > **App Review
Information**, for the build with Household sharing and Sign in with Kroger (issue
#258, decision of 28 December 2026). The block under "Notes" is ready to paste. The
field takes 4,000 characters; `lib/store-listing.test.ts` checks that.

| Field | Value |
|---|---|
| Sign-in required | **Off** (unchecked). There is no OpenSlate account. Leave User name and Password empty. |
| Contact first and last name, phone, email | The owner's details, entered in App Store Connect only and never in this public repository. A person must answer them during review. |
| Notes | The block below. |
| Attachment | Optional: a short screen recording of Household sharing on two devices. It shows what a reviewer with one device cannot see. No real names or photos in it. |

## Notes (paste this)

```
OpenSlate is a family organizer for iPhone and iPad: calendar, chores that earn stars, rewards, lists, and a weekly meal planner. There is no OpenSlate account, no ads, no analytics and no in-app purchases. Everything except Household sharing and Kroger can be tested without signing in.

GETTING STARTED
On first launch, setup asks for a household name and one or more family members (any names). The PIN and reminders steps can be skipped.

WHERE EACH FEATURE IS
- Today: the day's events, chores and dinner. The first tab on an iPad; on an iPhone turn it on in More > Display > Today screen. More is then a button on Today.
- Calendar: month, week, day and schedule. Tap + > New event, or + > Import events to read dates from a photo, PDF or pasted text, on the device. In an event added in OpenSlate, Show countdown counts the days to it above the calendar.
- Tasks: chores with stars. Mark one done to add stars. Rewards, at the top: a child asks for one, an adult approves it. Wall display, the grid button at the top, shows each person's chores side by side on the full screen.
- Lists: shopping and to-do lists.
- Meals: the week, Plan my week, Recipes, Pantry. In Recipes, Starter recipes adds a set to try, and What can I make? finds recipes for ingredients you pick, type or say.
- More: all settings, in six groups.

HOUSEHOLD SHARING (OPTIONAL, OFF BY DEFAULT)
It keeps one household in step between the family's devices through the user's own iCloud (CloudKit, private database). We cannot read it.
With one device: sign in to iCloud in the Settings app, then in OpenSlate open More > Security & data > Household sharing > Turn on. The status shows the upload and then the time of the last sync. Under People, Invite a parent opens Apple's sharing sheet and Show QR code shows the invitation. Turn off on this device ends it and keeps the data.
Without iCloud: the screen says that the device is not signed in and how to change that. Nothing else in the app needs iCloud.
With a second device on the same Apple Account: choose "Use the household in my iCloud" on the welcome screen. Changes travel while the app is open, and once right after an item is added with Siri or a shortcut (a short background task; the app has no background mode).

KROGER (OPTIONAL, OFF BY DEFAULT)
More > Help & about > Labs > Kroger grocery cart. For Kroger shoppers in the United States. It needs the user's own Kroger customer account, so it can be skipped; nothing else depends on it. After it is on: More > Tasks & meals > Grocery store > Sign in with Kroger (Kroger's own page in the system sign-in sheet), choose a store by ZIP code, open a shopping list, tap Send to Kroger. It adds items to the user's Kroger cart and never checks out or takes payment. It uses Kroger's public API under its developer terms: https://developer.kroger.com/terms. Item names go from the device to Kroger; the sign-in code and renewal token pass through our token server, which does not store them.

WEATHER (OPTIONAL, OFF BY DEFAULT)
More > Calendars & weather > Weather. The typed town and a location rounded to about 1 km go to Open-Meteo. The device's location is not used.

PERMISSIONS
Each is asked for only when its feature is used: Notifications, Calendars, Camera (Take a photo in an import), Photos (albums for the screensaver), Face ID (Forgot PIN), Microphone and Speech Recognition (only after tapping Speak in What can I make?). Speech is recognized on the device only; the sound is never stored or sent. Speak is hidden where the device cannot recognize speech itself.

ACCOUNTS AND DELETION
The app creates no account. More > Security & data > Backup & Restore > Erase all data clears the device.

Web links open in Safari. Privacy policy: https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md
Source code: https://github.com/KurtLehnardt/OpenSlate
```

## Why these guidelines apply or do not

Quotations are from Apple's
[App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/),
read on 2026-12-28.

| Guideline | Applies? | Why, and what the app does |
|---|---|---|
| **4.8 Login Services** | No | It is about apps that use a third-party login "to set up or authenticate the user's primary account with the app". OpenSlate has no account, and signing in to Kroger unlocks nothing but the user's own Kroger cart. Apple also exempts a "client for a specific third-party service" whose users sign in to that service directly. So Sign in with Apple is not needed. |
| **5.1.1(v) Account Sign-In** | Mostly no | "If your app supports account creation, you must also offer account deletion within the app." The app creates no account, and works without any sign-in. Kroger is optional, and Disconnect removes its tokens from the device. The rule against storing tokens of social networks off the device does not concern Kroger, and the token server stores no token anyway. |
| **Deleting data** | Yes, and it is there | On the device: Backup & Restore > Erase all data. In iCloud: the owner deletes OpenSlate's data in the iOS Settings app. |
| **5.1.1(i) Privacy policy** | Yes | The link is in App Store Connect and in the app (More > Help & about > About). The policy names what is collected, by whom, and how to delete it and withdraw consent. |
| **5.1.2(i) Data sharing** | Yes | Before anything goes to Kroger, Open-Meteo or iCloud, the user turns the feature on, on a screen that says what is sent to whom. |
| **5.1.3(ii) Health data in iCloud** | Open: the owner decides | Apps "may not store personal health information in iCloud". The facts: with Household sharing on, the whole household row goes to the family's iCloud, in an encrypted field that the developer cannot read. It holds the diets ("Gluten-free", "Nut-free" and others, `lib/meal-prefs.ts`) and the foods to leave out. For these the app offers nine allergens, such as peanut, egg and sesame (`ALLERGEN_CHOICES` in `lib/meal-plan/settings.ts`), and a family can type others. The meal planning screen says "For allergies, use Leave out below, not Diet", so an entry there can say that somebody in the family has an allergy. On the other side: the settings belong to the household and name no member, the app uses them only to choose recipes and calls them "a convenience filter, not an allergy guarantee", and it does not use HealthKit. The possible answers: submit as it is and give these facts if Apple asks; or first change the code so that these settings stay on each device, which also means that every device needs its own. |
| **5.2.2 Third-party services** | Yes | An app that uses a third-party service must be "specifically permitted to do so under the service's terms of use. Authorization must be provided upon request." Kroger's public developer terms allow apps that use its API within its limits (section 2d). Section 4b forbids putting credentials in open source projects, and none is in this repository. An answer from Kroger in writing would be the easiest proof, but it is a precaution and not a condition. See `docs/specs/kroger-token-broker.md`. |
| **2.1(a) Completeness** | Yes | The notes say how to reach every feature. No demo account or demo mode is needed, because the app has no login; the demo household for the screenshots is only in development builds. If the reviewer asks for a Kroger account, see below. |
| **2.3.1(a) Hidden features** | Yes | Labs is named in the notes and in the description. The store build has no AI, and no screen offers it. The one screen left for it appears only when another version saved a key on the device, and only removes that key. |
| **3.1.1 In-app purchase** | No | Nothing is sold or locked. See `IAP-ASSESSMENT.md`. |

## Export compliance

`app.config.ts` sets `ios.config.usesNonExemptEncryption: false`, which writes
`ITSAppUsesNonExemptEncryption = NO` into the build's Info.plist. App Store
Connect then asks nothing for each build. The basis: the app contains no encryption
of its own. It uses HTTPS, the Keychain and CloudKit's encrypted fields, all of
which are part of the operating system. The Security PIN hash (PBKDF2) and the
Kroger code challenge (SHA-256) are hashes for signing in, not encryption. If a
build asks anyway, answer **None of the algorithms mentioned above**. This is a
statement of the owner.

## Before pasting, check against the build

- The menu paths match `lib/settings/menu.ts` on 2026-12-28. If a name changes,
  update the notes.
- Kroger test account: Apple may ask for one under Guideline 2.1(a). The owner
  can make a separate Kroger customer account (never a personal one) and give it
  in App Store Connect only. "Sign-in required" stays off, because the app itself
  has no sign-in. It is not needed for the first submission.
- When AI is switched on in a later version, the notes must say how to reach it.
  See "When AI is switched on" in [`../SUBMIT.md`](../SUBMIT.md).
