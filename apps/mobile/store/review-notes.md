# App Review Information

What to enter in App Store Connect > your app > the version > **App Review
Information**. The block under "Notes" is ready to paste (under the 4,000
character limit). Contact details are private to Apple: enter them in App Store
Connect only, never in this public repository.

| Field | Value |
|---|---|
| Sign-in required | **Off** (unchecked). There is no OpenSlate account. Leave User name and Password empty. |
| Contact first and last name, phone, email | The owner's details, entered in App Store Connect only. A human must answer them during review. |
| Notes | The block below. |
| Attachment | Optional. A short screen recording of the Calendar, Tasks and Meals tabs on an iPad helps if review asks for one. |

## Notes (paste this)

```
OpenSlate is a family organizer for iPhone and iPad: a family calendar, chores that earn stars, rewards, shopping lists, and a weekly meal planner with recipes. It is local first. Everything is stored on the device. There is no OpenSlate account, no ads, no analytics and no in-app purchases.

GETTING STARTED (about one minute)
On first launch, setup asks for a household name and one or more family members (any names). The Security PIN and reminders steps can be skipped.

WHERE EACH FEATURE IS
- Calendar tab: month, week, day and schedule views. Tap + then New event to add one and assign it to a member, or + then Import events to read dates from a photo, PDF or pasted text, on the device.
- Tasks tab: chores with star values. Mark one done to add stars. The Rewards segment at the top lists rewards; a child can ask for one, and an adult approves it.
- Lists tab: shopping and to-do lists.
- Meals tab: weekly meal grid, All recipes and Pantry. Recipes can be typed, pasted, imported from a web page address, or read from a photo of a recipe card (on the device, with Apple Vision). All recipes > What can I make? finds recipes for the ingredients you pick, type or say.
- More tab: Settings in six groups. Family & members (profile, household). Calendars & weather (the device's own calendars after the user allows access, iCal calendar subscriptions, local reminders, Weather). Display (theme, screensaver, sleep mode, photo albums). Tasks & meals (routines, meal planning). Security & data (Security PIN; Backup & Restore with Erase all data). Help & about (About, Report an issue, Labs).

OFF BY DEFAULT
- Weather (More > Calendars & weather > Weather): when turned on, the town the user types and a rounded location (about 1 km) are sent to Open-Meteo, a free weather service with no account.
- Labs > Kroger grocery cart (More > Help & about > Labs): an experimental feature for Kroger shoppers in the United States. It needs a Kroger account, so it can be skipped; nothing else depends on it. If tested: turn it on, open More > Tasks & meals > Grocery store, tap Sign in with Kroger (Kroger's own sign-in page opens in a system sheet), choose a store by ZIP code, then open a shopping list and tap Send to Kroger. The app adds items to the user's Kroger cart and never checks out or takes payment. List item names go straight from the device to Kroger; the sign-in code and renewal token pass through the developer's token server, which stores nothing.
- Labs > AI with your own key: an experimental setting for parents. It needs a Security PIN and the user's own Anthropic API key, so it can be skipped; nothing else depends on it. It opens More > Tasks & meals > AI with your own key, which first shows what is sent to Anthropic and asks for consent. In this version it only tests the key. No recipe or family data is sent.
- Recipe ideas (More > Tasks & meals), on devices with Apple Intelligence: a parent can turn on recipes by Apple's on-device model. Nothing is sent.

PERMISSIONS
Notifications (only when a reminder is turned on), Calendars (only after tapping Allow calendar access), Camera (only for Take a photo when importing a recipe or events), Face ID (only for Forgot PIN), Microphone and Speech Recognition (only after tapping Speak on What can I make?; recognition runs on the device only, audio is never stored or sent, and the button is hidden where the device cannot do that). Photos use the system picker. Location is not used.

LINKS
Web links (a recipe's source link, Report an issue, the privacy policy, Kroger cart page) open in Safari, outside the app. There is no in-app browser.

DATA
Account deletion does not apply, because there are no accounts. More > Security & data > Backup & Restore > Erase all data deletes everything on the device. Privacy policy: https://github.com/KurtLehnardt/OpenSlate/blob/main/PRIVACY.md

The app is open source: https://github.com/KurtLehnardt/OpenSlate
```

## Export compliance

`app.config.ts` sets `ios.config.usesNonExemptEncryption: false`, which writes
`ITSAppUsesNonExemptEncryption = NO` into the build's Info.plist. App Store
Connect then shows "Missing Compliance" as answered for every build, and no
export compliance documentation is needed. The basis: the app uses only the
operating system's HTTPS. The Security PIN hash (PBKDF2) and the Kroger PKCE
code challenge (SHA-256) are hashing for authentication, which is exempt. If a
build asks the question anyway, answer **None of the algorithms mentioned
above** / **No** to proprietary or non-standard encryption.

## Before pasting, check against the build

- The menu paths above match `lib/settings/menu.ts` on `main` as of
  2026-12-22 (six groups). If the More tab changes, update the Notes.
- Kroger test account: Apple may ask for one under Guideline 2.1. If the
  build offers Sign in with Kroger, the owner can create a separate test
  Kroger account (never a personal one) and give it in App Store Connect only,
  in the Notes there (Sign-in required stays off, because the app itself has
  no sign-in). Never put it in this repository.
- If the release build does not set `EXPO_PUBLIC_KROGER_CLIENT_ID` and
  `EXPO_PUBLIC_KROGER_BROKER_URL` (option (a) of the decision rule in
  `app-privacy.md`), there is no Sign in with Kroger button. Replace the
  Kroger bullet in the Notes with: "Labs > Kroger grocery cart (More > Help &
  about > Labs): an experimental feature for Kroger shoppers in the United
  States. Connecting needs the user's own Kroger developer app and a Kroger
  account, so it can be skipped; nothing else depends on it. List item names
  go straight from the device to Kroger, and nothing goes through the
  developer."
- Recipes by Apple's model: the reviewer needs a device with Apple Intelligence. On any other
  device there is no switch and no button, which is intended.
- AI with your own key: the Notes say that this version only tests the key. When
  a build has a screen that sends recipe data, change that sentence, say how to
  reach the feature and that consent is asked first (Guideline 5.1.2(i)), and
  give the reviewer a test key with a small spending limit, in App Store Connect
  only, never in this repository.
- If household sync is turned on in a later build, add how to test it (two
  devices, two Apple accounts) and say that it uses the user's own iCloud.
