# Smart home and voice: decision document and build plan

Issue: #512. Status: phase 2 has begun. The command layer is built with the groceries (S2, section 5.1) and with adding an event, today and dinner (S3, section 5.3), and so are the bridge between it and App Intents (S1 and S4, section 5.2), the first Siri actions with their settings page (S5, section 5.4), the sync after a write by voice (S6, section 5.5), and the Siri actions for an event, today and dinner (S7, section 5.6). On an iPhone with iOS 27.3.1 the phrases of S5 and S7 **do not work by voice yet** (section 5.7). Nothing else of S5, S6 and S7 has been tried on a real device; section 13 has the steps. For Alexa (#554), groceries, dinner and chores are built with a skill and a server of the family (section 10.5), and so is the page that sets up a shared calendar (section 10.4). Nothing of either has been tried with an Echo. A trial of S10 is built behind a flag and has not been tried on a device (section 5.8). What is not described in sections 5.1 to 5.8, 10.4 and 10.5 is a plan.

The order was decided by the owner: **Apple first.** Google Home (#553) and Alexa (#554) have their own issues and come later. This document therefore goes deep on Siri, Shortcuts, HomePod, the iPhone and the wall iPad. For Google, Alexa and Home Assistant it holds the comparison, the bridges that work without a server, and the server question, so that somebody can pick them up later.

All outside facts were read on **2026-12-29** in the sources of section 16. A number in square brackets points to a source. "Not found" means that no official statement was found. "To be measured" means that only a real device can answer it. Statements about our own code were read in this repository at commit `cbeef69a`.

## 1. The decision in short

1. Siri comes first, through Apple's App Intents. It needs no server, no new account and no new permission from Apple.
2. Every platform uses **one command layer** in TypeScript. Siri, a widget, and later Alexa or Google only deliver a typed command and speak the sentence that comes back.
3. Swift **never** writes to the database. It hands the command to the JavaScript of the app, which writes through the same repositories as the screens. The change log, the sync clock and the PIN rules therefore keep working without a second copy of them.
4. The first useful thing is small: add a grocery item, add an event, ask what is on today and what is for dinner.
5. For Alexa, a family can run a small server of its own for groceries, dinner and chores (10.5). The developer still runs none, and every other family has the app without it. Free-form Google requests would need one too.
6. For Google and Alexa, a calendar that both sides already know (a Google or iCloud calendar) works without a server. For Alexa, Settings has a page for it (10.4). For groceries, dinner and chores no such bridge was found, so Alexa needs the server of point 5.

## 2. What each platform can do

| Platform | What works | Needs a server of ours | What leaves the device | Who can use it | Limits |
|---|---|---|---|---|---|
| **Siri on iPhone and iPad, App Shortcuts** (iOS 16 and later; we support 17 and later) | Fixed phrases with the app name. Siri asks for the open part afterwards. No set-up by the user [1] | No | Nothing to us. Apple handles the speech under its own terms, and may extract anonymized phrases of the App Shortcuts [2] | Everybody who can use Siri on that device | At most 10 App Shortcuts and 1,000 phrases [3]. The phrase must contain "OpenSlate" [3]. Free text cannot be part of the first sentence [1]. **On our iPhone with iOS 27.3.1 no phrase has worked by voice** (5.7) |
| **Siri AI with App Schemas** (iOS 27) | Natural sentences for calendar and reminders actions, without fixed phrases [4][5][6] | No | As above. Names that we index stay in the index of the device | iPhone 15 Pro and later, iPad with M1 and later or iPad mini with A17 Pro [7] | Not on the 6th generation iPad. Not in the EU on iPhone and iPad, not under the age of 13, certain languages only [7]. No domain for recipes or meals was found |
| **Shortcuts app** | The same actions as building blocks: automations, a button on the Home Screen, own names | No | Nothing to us | Everybody on that device | The user builds the shortcut |
| **HomePod** | App Shortcuts run on the iPhone or iPad of the person who speaks; the HomePod speaks the answer [3]. Our one try failed (5.7) | No | As for Siri | People whose voice is recognized, at most six [8]. Others are guests | It cannot open the app [3]. Personal Requests must be on [8]. Siri AI only on HomePod mini 2 [9] |
| **Widgets and controls** | A button that runs the same intent, and a view of today | No | Nothing | Everybody who sees the screen | Needs an extension with an App Group. Belongs to #253 |
| **Google Home and Gemini** (#553) | Google's own calendar and lists by voice [10] | Yes, for anything of our own | With the bridge: only what the family already keeps at Google | People with a linked voice | New integrations of App Actions and Conversational Actions are not accepted [11]. So no custom voice request to OpenSlate from a Google speaker |
| **Alexa** (#554) | Alexa's own calendar function with a linked calendar [12]. A custom skill for our own commands | Yes, for a skill | With the bridge: the calendar, which Amazon copies to its cloud [12]. With a skill: every request in plain text | Everybody near the speaker, unless a voice ID is used | The list skills and the list interface have not been supported since 1 July 2024, and no new Alexa-hosted skills since 8 December 2026 [13] |
| **Home Assistant** | Its own to-do lists, calendars, webhooks and voice assistant [14][15] | No server of ours, but the family must run one at home | Stays at home, unless the family uses the Home Assistant cloud | Families that already run it | Its list of what Google Home can see contains no to-do list and no calendar [16] |
| **Matter** | Nothing for us. It connects lights, locks, climate, cameras, appliances [17] | - | - | - | No device type for a calendar or a list was found |

Two questions were asked and have a clear answer:

- **Can a Google or Alexa speaker talk to OpenSlate directly, without a server?** No.
- **Can Siri?** Yes by Apple's documentation, because Siri runs our code on the family's own device. On our iPhone with iOS 27.3.1 it did not do so yet (5.7).

## 3. What the family can say

These are the phrases of the first phases. The words in *italics* are a second step, because classic Siri cannot take free text in the first sentence. The table is what we built and plan, not what was heard: on iOS 27.3.1 the phrases of phase 2 have not worked by voice (5.7).

| Phase | Said | Answer |
|---|---|---|
| 2 | "Add to groceries in OpenSlate" - "What should I add?" - *"Milk and eggs"* | "Added 2 things to Groceries: milk and eggs." |
| 2 | "Add an event in OpenSlate" - "What and when?" - *"Dentist tomorrow at three"* | "Dentist, tomorrow, Wednesday, December 30, at 3 PM. Shall I add it?" - *"Yes"* - "Added." |
| 2 | "What's on today in OpenSlate" | "Three things today. Next is Soccer at 4 PM, then Choir at 6:30 PM and Book club at 8 PM." |
| 2 | "What's for dinner in OpenSlate" | "Tacos, with green salad." |
| 3 | "Add milk to my groceries in OpenSlate" in one sentence, on a device with Siri AI | "Added milk to Groceries." |
| 3 | "Move the dentist to four", "Delete the dentist" | The change is read back. A delete is always confirmed |
| 4 | "What is Sam doing right now in OpenSlate" | "Sam has soccer until 5 PM." or "I don't see anything on the calendar for Sam right now." |
| 6 | "Where is everyone" | Only after its own privacy review |

A family that finds the app name in the phrase tiresome can make its own shortcut in the Shortcuts app from the same action and give it a short name. Section 5.7 has the steps.

## 4. The way an intent writes safely

### 4.1 The three ways that were compared

| Way | For | Against | Decision |
|---|---|---|---|
| **A. Swift writes SQLite**, in an App Group or in the app | Fast, works without JavaScript | expo-sqlite brings its own copy of SQLite. Two copies in one process on one file can corrupt it [18]. In an App Group a second process joins, and iOS ends an app that holds a lock on a shared file while it is suspended [19]. The write rules (validation, series, PIN, change log) would exist twice. The database would have to move | **Rejected** |
| **B. Swift only puts the command in a queue** and the app applies it when it is opened next | Very simple and safe | Siri could only say "saved". Questions could not be answered. The wall iPad would see the item only after somebody opens the app | **Kept as the safety net** |
| **C. iOS starts the app in the background**, JavaScript starts without a screen and runs the command | One set of rules. Siri can say truthfully "added". Questions work | React Native must be able to start without a scene, which our app does not do today (4.3). Starting takes time | **Chosen**, on top of B |

### 4.2 The path of one command

1. iOS runs the intent in the process of the main app. The intents are compiled into the **main app target**: no extension, no App Group, no second process.
2. Swift collects the values (Siri asks for what is missing) and builds a **command envelope**: version, random id, kind, values, time of creation, time zone, source, and whether the device is locked.
3. Commands that only add something are first written as one small file each to a queue folder in the app's own container, with an atomic write. The files are readable after the first unlock since the device was started, like the database [20], and are excluded from device backups, so that a copied device does not run them again.
4. Swift starts the JavaScript host if it is not running, and waits until the command handler has registered.
5. JavaScript runs the command layer (section 5): understand, find, decide, check the rules, write, make the sentence.
6. Directly before the write, JavaScript **claims** the command. The native side is the only referee: a command can be claimed once, and not after Swift has given up on it.
7. The write and the note "this id has been applied" happen in **one transaction**. The note lives in the `kv` table under a new key, `commands.applied`. That needs no migration, does not sync and is not in backups.
8. The result goes back to Swift, the queue file is deleted, and Siri speaks the sentence.
9. After a write, one short sync run follows (4.5).

### 4.3 Starting React Native without a screen

Before issue #556, `modules/openslate-scene-delegate` started React Native when a scene connected. Apple says that an app that is started in the background for an intent comes up "without scenes being brought up" [21]. Our JavaScript would then never start, and the intent would wait for nothing.

Measured on simulators with iOS 26.4 and 27.0 (#556): when Shortcuts runs an intent and the app is not running, iOS does connect a scene, but it leaves the scene in the background. Both cases must work. A scene in the background must not show the app either: that would open the database and start the sync and the refreshes for each command.

React Native 0.81 has a public method that starts the JavaScript host without a view: `initializeReactHostWithLaunchOptions:` of `RCTRootViewFactory`. A view that is created later uses the same host. The plan is:

- One Swift function "make sure the host runs", used by the scene delegate and by the intents.
- `index.ts` registers the command handler when the bundle loads, outside of the React tree. No screen, no context and no hook is needed for a command.
- The scene delegate makes the window and the view when the scene comes to the foreground, not when it connects. The view is attached to the host that runs already. The Expo path that creates a root view asserts in Debug builds that no host exists yet, so the scene delegate must not take that path a second time.
- The startup watchdog must not report a stall while there is no scene.

This is the largest technical risk of the plan. Therefore it is the first issue, it is proven on real devices before anything else is built on it, and it has a way out: if it fails, way B remains. Siri then says that the item is saved, and questions open the app.

### 4.4 Exactly once, and never a wrong "done"

| What happens | What is done | What Siri says |
|---|---|---|
| Everything works | Applied, noted, queue file deleted | "Added milk to Groceries." |
| JavaScript does not answer in time, not yet claimed, the command **adds** something | It stays in the queue and is applied at the next start or return to the foreground | "I saved that. OpenSlate will add it when it opens next." |
| The same, and the command is an **event** that nobody has confirmed yet | It stays in the queue and is not added by itself. The app shows it and asks | "I saved that. OpenSlate will ask you about it when it opens next." |
| The same, but it is a **question, a change or a delete** | It is withdrawn. It can no longer be claimed | "OpenSlate didn't answer. Nothing was changed." |
| Claimed, but no result in time | The queue file stays for an add. The note in `commands.applied` prevents a second write | "I'm not sure that worked. Please check in OpenSlate." |
| The app is ended after the commit and before the queue file is deleted | The next run finds the id in `commands.applied` and only deletes the file. This holds even if somebody deleted the item in the meantime | - |
| An add is older than seven days when it is found | It is not applied silently. The app shows it and asks | - |
| A backup, restore, erase or joining of a household is running | The command does not run. An add stays in the queue. A restore, an erase and joining a household delete the commands that their question mentioned | A question: "OpenSlate is busy. Please try again." An add: "I saved that. OpenSlate will add it when it opens next." |

An intent has 30 seconds [22]. Our limit is much lower and is set by the measurement of the first issue. iOS 27 has a way to extend the time [22]. We do not use it: nobody waits that long in front of a speaker.

**One exception.** If the new-event default of the device is a calendar of iOS and not OpenSlate, the event is written by EventKit and not by our database, so one transaction is impossible. Such a command is marked as started before the write, and a started one is never repeated by itself. The app shows it and asks the person to look into the calendar first (section 5.3).

### 4.5 The other devices of the household

Built as section 5.5 describes. Before, sync ran only while the app was open. An item that is spoken to a locked iPhone would then reach the wall iPad only after somebody opens OpenSlate on the phone. For the main use, that is not good enough.

The proposal was: a **write by voice**, and only that, is followed by one sync run through `syncNow()` of the existing runtime, protected by a background task of iOS. It starts after Siri's answer, so that a slow network never delays the answer. If iOS ends it early, the normal sync finishes the work later. The sync marker in the Keychain is already readable on a locked device after the first unlock. The wall iPad asks iCloud about once a minute, or every five minutes while the screensaver or sleep mode is on, so the item appears there within that time.

This changed a promise in PRIVACY.md ("never in the background"), so it was a decision for the owner (section 15, number 2), and the text changed in the same pull request.

### 4.6 Locked devices

- By default an intent may run on a locked device [23]. The database is readable after the first unlock.
- The PIN, the Kroger tokens and the AI keys are readable only while the device is unlocked. That stays as it is. `hasPinOrUnknown` already treats an unreadable PIN as "a PIN is set", so a locked device refuses instead of allowing too much.
- Before the first unlock after a restart the database cannot be read. The command must fail with a sentence and must not report a broken database. To be measured.

### 4.7 Entitlements, profiles and App Store builds

- Apple describes the Siri entitlement for Intents extensions that handle SiriKit requests [24]. App Intents in the main app do not need it. No new capability and no new provisioning profile is therefore expected for phases 2 to 4. The first issue proves this with the present signing.
- An extension (widgets, #253) has its own bundle identifier and its own profile, and needs an App Group to share data. App Groups are available to a free developer account; Siri, CloudKit and push are not [25].
- The deployment target of the project is iOS 15.1. All intent code is marked `@available(iOS 17.0, *)`, and code for schemas `@available(iOS 27.0, *)`, so the app still starts on older systems.
- App Store rule 2.5.11: only intents that people expect from the app, phrases without foreign app names, the direct way to the result, no advertising in between [26].
- Every issue that adds or changes an intent needs a **native rebuild**. Changes of the command layer alone do not.
- Expo has an `expo-app-intents` package, in alpha and documented for SDK 58 [27]. The app is on SDK 54. The package hands an intent over without waiting for the result, so Siri could not say truthfully that something was added. We build a small module of our own now and look at it again when the SDK is upgraded.

## 5. One command layer for all platforms

Folder: `apps/mobile/lib/commands/`. It is plain TypeScript without React, and it can be tested in Node with the existing database harness.

```ts
type Command =
  | { kind: 'grocery.add'; items: string }
  | { kind: 'grocery.read' }
  | { kind: 'event.add'; text: string; confirmed?: string }
  | { kind: 'event.add'; title: string; start: string; end?: string; allDay?: boolean; confirmed?: string }
  | { kind: 'agenda.read' }
  | { kind: 'dinner.read' }
  // later: event.change, event.delete, grocery.remove, meal.plan, recipe.add, member.now

type Outcome =
  | { kind: 'done' | 'answer'; sentence: string }
  | { kind: 'choose'; sentence: string; options: { id: string; label: string }[] }
  | { kind: 'confirm'; sentence: string; token: string; event?: EventDraft }
  | { kind: 'missing'; sentence: string; what: 'title' | 'day' | 'time' | 'again' }
  | { kind: 'open'; sentence: string; route: string }
  | { kind: 'refused' | 'failed'; sentence: string }
```

| Step | What it does | What it reuses |
|---|---|---|
| 1. Understand | Turns text into a typed command. "Milk and eggs" becomes two items. "Dentist tomorrow at three" becomes a title and a time. Without AI | `lib/event-import/{dates,times,title}.ts` |
| 2. Find | Finds the list, event or person that is meant | `resolveTargetListId`, `groceryList`, the agenda of Today |
| 3. Decide | One match: go on. Several: `choose`, with at most five options. None: say so | - |
| 4. Check the rules | Section 6 | `lib/device-mode.ts`, `lib/pin-guard.ts`, `lib/delete-guard.ts` |
| 5. Confirm | Always for a delete and for an event that was read from free text. The token holds what was shown; if the row has changed since, it asks again | - |
| 6. Write | In one transaction, then `emit` so that open screens refresh | `getRepos()`, `createEvent`, `updateEvent`, `deleteEvent` |
| 7. Answer | One sentence that can be heard without seeing a screen, in the time format of the household | `lib/today/words.ts`, `lib/meal-sheet.ts` |

Rules of the layer:

- A platform never decides about a rule, a match or a sentence. It only asks and speaks.
- The layer imports neither React nor a screen. A static test guards this.
- Nothing that was said is logged. The log gets the kind of the command, the outcome and the time it took.
- Groceries go to the list that the app already uses for meal plans. If there is none, `Groceries` is created, as the app does today.
- "Add to the store cart" is a grocery item first. Choosing the product and sending it to Kroger stays in the app, because it needs a choice of a person and a sign-in that is readable only on an unlocked device. The answer says so.

### 5.1 What the first commands decided (S2)

- **"And".** Commas, semicolons and line breaks separate two items. "And" separates them too, except in four cases: inside a name of a short list ("macaroni and cheese", "half and half"); after words that only describe what follows ("red and green peppers"); in an amount ("one and a half pounds", "a pound and a half of ground beef", "one hundred and fifty grams"); and in what a product is free of ("peanut and tree nut free granola", "nut, dairy and gluten free bread"), because otherwise the allergen itself would be on the list. Something that is mostly bought by itself counts there only when the list has already begun with a word that is hardly ever bought: "nut, milk and egg free cake" is one item, and "milk and gluten free bread" is two. "&" never separates. The rules and the lists are in `packages/shared/src/spoken/split.ts`, where the Alexa skill (10.4) uses them too.
- **How a wrong split is heard.** The names alone do not tell it: "milk and eggs" sounds the same as one item and as two. The answer therefore says the number when there are several items, or when one name contains "and": "Added 2 things to Groceries: milk and eggs.", "Added one thing to Groceries: macaroni and cheese." One plain item is "Added milk to Groceries."
- **An item that is already on the list,** open or checked off, gets a line of its own, exactly as when it is typed. Nothing is merged and no check mark is removed. "Organize" merges.
- **Which list.** The one of the meal plan settings, else the default shopping list, else the first shopping list. Without one, adding makes `Groceries`; a question makes nothing.
- **A long list** is answered with the number of things and the first five names, in the order of the screen.
- **The transaction** holds everything from the first read to the note. The claim is asked within it, directly before the first write. It must answer at once, because nothing else in the app can use the database in the meantime.
- **The note** keeps the newest 1,000 ids, without a limit of time, so that a clock that was wrong for a while cannot bring a command back. The queue brings a command back without a question for 7 days. Writing the note does not announce a change to the open screens: none of them shows it.
- **The file in the queue.** Each result says what to do with it: delete it, keep it, ask a person, or set it aside. When something that adds is kept, the sentence is always "I saved that. OpenSlate will add it when it opens next.", because "Nothing was changed" would make a person say it again. When a rule refuses something that adds, a person is asked in the app. A question, a change and a delete are never kept.
- **Claim and keep.** When the advice is to keep the command, the native side must release its claim. Otherwise the next run cannot claim it, and it is never added.
- **Never an exception.** Whatever goes wrong, the result is a sentence and an advice. A command that cannot be understood, also one with a time zone that does not exist, is set aside.
- **Place.** The lock decides which column of section 6 counts, not the speaker. Unlocked: the column of the unlocked iPhone, or of the wall iPad for a shared display. Locked, or the lock is not known: the column of the locked iPhone, also for a shared display. Locked and known to be voice only (iOS 27): the column of the HomePod. Groceries are allowed everywhere, so this has no effect on them.

### 5.2 What the bridge decided (S4)

- **The queue** is a folder in Application Support with one file for each command that adds something. The name of a file holds a number for the order, the id of the command and how often it was tried, and never what was said. A file is written completely and then renamed. It can be read after the first unlock and is not in device backups.
- **Limits.** 64 KB for each file and 200 files. When a command finds no room, Siri does not say that it was saved. A file that is broken, too large, a link or a folder is set aside, and so is a command that cannot be understood. The newest 20 of those are kept. A command that was started from the queue twice, and both times the app ended in the middle of it, is not started again by itself; a person is asked.
- **Runs.** Each time a command is handed to JavaScript is a run. An intent registers its run before the file is saved, so nobody else can take the command first. A claim belongs to a run. One run of a command can have it, and none can get it after Swift has given up. The claim is released when the run ends. When Swift gives up, it looks into the queue before it lets go of the command, so "I saved that" and "Nothing was changed" are both true.
- **The time limit** is `SpokenCommand.limit`, 10 seconds from the start of the intent. A command that was claimed in time gets two more seconds, because it is being written.
- **When the queue is emptied.** When the app comes to the screen, at each return from the background, after each command, and when a backup has ended. Only one pass runs at a time, in the order in which the commands were said, and each command is tried once per pass. A pass ends when the database does not open. When something still waits while the app stays on the screen, as on the wall iPad, there is one more pass five minutes later, and not another one after that.
- **Backup, restore, erase and join** hold one lock. A command asks for it inside its own transaction, so one that begins in between is seen. The key `sync.join` is not asked: a join takes the lock before it writes the key and gives it back after it has deleted it, and an app that ended during a join leaves the key behind. The lock ends with the app.
- **When the data is replaced.** The question before a restore, an erase and a join says how many commands wait, and only when some do. Exactly those are deleted. A command that was said after the question was shown stays, because Siri called it saved, and it is added when the lock ends. A restore and a join delete them after the commit and still under the lock, so a backup that is refused, a full disk and a join that is cancelled lose nothing. When a file cannot be deleted, the message at the end says so. An erase deletes them first, together with what is only shown on the card, and stops when that does not work. An app that ends between the commit and the deleting leaves the commands, and they are added to the household that came.
- **What a person sees.** Today, Lists and, where the app opens there, Calendar show one small card when a command needs a person: "Add milk? You said this 9 days ago." with Add and Discard, or "This could not be added" with OK. A question about several things begins with their number, because it is cut off after three lines. The question about an event is never cut off. Nothing is shown otherwise.
- **Before the first unlock**, or when the folder of the queue cannot be made, neither JavaScript nor the database is started. The answer is "Please unlock your device once, then ask again."

### 5.3 What adding an event, today and dinner decided (S3)

**Two steps for an event.** Nothing is written before a person said yes to exactly the event that was read out.

1. The command arrives without `confirmed`. The answer is `confirm` with the sentence to read out, a `token`, and the event for the form ("Change it"). Or it is `missing`: something was not said, and the sentence asks for it.
2. After a yes, **the same command with the same id** arrives again, with the token as `confirmed`. The answer is `done`, and the event is written once.

- After `missing` with `title`, `day` or `time`, the answer goes behind the text after a comma ("Dentist, tomorrow at three") and the command is sent again with the same id. After `again`, the new text replaces the old one.
- A name longer than 80 characters is not read out whole, so nobody could say yes to it. The answer is `missing` with "That name is too long to read back. Please say it shorter."
- **The token** is a fingerprint of the id, the title, the start, the end, "all day" and the calendar that the event goes to. The second step works out the event again. If anything differs, it asks again and writes nothing. The token holds nothing that was said. It is not a secret and does not prove who said yes.
- **The queue.** An event without a yes is never added by itself. When it could not run, the sentence is "I saved that. OpenSlate will ask you about it when it opens next." When it waits for a yes or an answer, the advice is `ask`. A "no" is for the platform: it deletes the file. After a yes, the file must hold the command with `confirmed`, so that it can be added later without a second question.

**Which day.** "Today" and "tomorrow" count from the day of the household at the moment when the command was made (`createdAt`), also around midnight and after days in the queue. An event that has passed by the time it is read out gets the sentence "That has already passed.", and the person decides.

**The reader is closed.** Every word about time that it understands is taken out of the text, and what is left is the title. Before it answers, it looks at what is left. A word of repetition leads to "I can't add events that repeat." A length, the end of a range, a phrase about a day, or a number beside "at", "for", "from", "to", "until" or "on" that was not used leads to "Please say the event again with one day and one time." So no word about time stays in a title or disappears without a question. The reader knows the everyday phrases and asks about the others. The title keeps all of its own words, such as "my". The sentences in `lib/commands/spoken-sentences.test.ts` are the list of what is understood.

| Said | Meant |
|---|---|
| "at three" | 12 and 1 to 6 are in the afternoon, 7 to 11 in the morning. A part of the day ("in the evening") or a word such as dinner or breakfast in the title decides first. For today, when that half of the day is over and the other one is still ahead, the other one |
| "Friday night at one", "tonight at twelve" | The night that begins on that day, so the time is after midnight. "Tonight" is the night of today. "Tonight at 4:30" without AM or PM asks. "Friday at one at night" can be either end of the night, so it asks |
| "on Friday" | The next one. On a Friday it is today, or in a week when the time has passed. The other half of the day is not tried |
| "Friday the 15th", "next Friday the 15th" | Both have to be true for the next 15th, else it asks |
| "the third Thursday" | It asks. With a month ("the third Thursday of January") it is that day |
| "next week", "this weekend", "next month" | It asks for the day. The answer "Monday" is then the Monday of that week |
| "on Christmas", "on New Year's Eve" | Days with a fixed date, and Thanksgiving. For others, such as Easter, it asks. "Christmas dinner at five" asks for the day, because such a dinner can be on another one |
| "next Friday" | The Friday of the next calendar week. Weeks begin on Sunday |
| "on May 3" | The next one. A year or a fitting weekday decides first |
| A time and no day | Today when the time is still ahead, else it asks for the day |
| A day and no time | All day. With a part of the day ("tomorrow evening") it asks for the time. "Half day Friday" and "last day of school June 11" are names |
| "from noon to two", "until four", "for 1 1/2 hours", "for two weeks", "Monday through Friday" | The end or the length. Two nights are three days. An event of several days has no time |
| "in two hours" | Counted from the moment when it was said |
| No end | One hour, as in the form. The end is then not read out |
| Two days or two times that do not belong together, also "Friday at 6 lands at 9" | It asks to say it again |
| "two week vacation" and "two week follow up" | The first is how long it lasts, the second only a name |
| "by five", "before Friday", "until five", "five or six" | It asks to say it again |
| Something that repeats: "every Friday", "Tuesdays", "daily" | It is not added. The sentence points to OpenSlate. "Daily standup tomorrow" is a name |

All of these are rules and not certainties. The confirmation therefore always says the weekday, the date and AM or PM, and the year when it is not this one. When the device is in another time zone than the household, the time zone of the household is said after the time. An end on the next day is said without its day only for a night of up to 16 hours. A time that the clock skips in spring is moved forward as in the calendar, and the moved time is read out.

**What is written** is what the form saves for the same values: nobody in particular, the reminder of the settings, and the calendar for new events of this device.

- When that is a calendar of iOS, the transaction ends with a note that the command was started (`commands.started` in `kv`), and EventKit writes after it. If that fails or takes longer than four seconds, the sentence is "I'm not sure that worked. Please check in OpenSlate.", the advice is `ask` and the result says `unsure`. The command is only done again with `allowStarted`, after a person said that the event is not there. A save that ends after the four seconds is still noted as done, and until it has ended not even `allowStarted` starts another one.
- The reminder of an event is planned by `rescheduleNotifications` in `lib/notifications/run.ts`. It needs no screen. The bridge calls it after an event was added and the answer was given, and waits at most five seconds for it. If it fails, the reminder is planned when the app is opened next.
- When iOS does not give the calendar at that moment, the confirmation says that the event goes into OpenSlate instead.

**The card for an event that waits** names it with its day and its time: "Add Dentist, tomorrow, Wednesday, December 30, at 3 PM?" It uses the time zone of the household and the time format of the device.

- Add is the yes to exactly that event. When another event would be added than the one on the card, or when there is more to say (it has passed, the device is in another time zone, it goes into OpenSlate instead), the card shows the sentence of the confirmation first, and the next Add is the yes.
- When an event was started and nobody knows whether it was added, the card says "This may already be in your calendar. Please look there first. Add it again?" Only the next Add after that sentence adds it again.
- An event without a day, a time or a name, one that repeats, and one with a name that is too long cannot be added with a tap. The card says what was said, with OK. When nothing was heard at all, there is no card.

**What is on today** comes from the functions of the Today screen, so it holds the same events: own ones, device calendars, subscriptions and meals, without the dinner that has its own tile. On a device that does not show the Today screen there is no tile, so the dinner is among the events. First the number of what is running or still to come, then all-day events, then what is on now, then the next ones. What is on now and is not named is counted there. An event that ends at midnight tonight is "until midnight". At most five are named, at most two of them all-day when there are more than five. When earlier events are over, the number says "more", or the answer is "Nothing more today."

- A calendar that cannot be read is said: "Some calendars could not be loaded." The answer is then never that nothing is planned.
- Calendars outside of the database are read before the transaction and get at most five seconds, and less after a slow start (section 5.6).

**Dinner** is what the tile shows: the dish, what goes with it, and for whom. When the meal planner hides the category, the answer says so.

**The setting** "Say calendar and meals out loud" is `commands.outLoud` in `kv`: per device, not synced and not in backups. Everything except the stored word `locked` means "only when unlocked". A locked device without it says "Please unlock your device for that.", also when nothing is planned, and no calendar is read.

### 5.4 What the first Siri actions decided (S5)

- **Two intents** in the app target, `app-target/GroceryIntents.swift`: "Add to Groceries" takes one text, and iOS asks "What should I add?" when there is none. "Read Groceries" takes nothing. Both only build a `SpokenCommand`, so there is one way into the queue. They run on a locked device and do not open the app.
- **The answer** is the sentence of the command layer, as the dialog. Only the reading one also gives it back as a result, for other actions of a shortcut. Adding gives none: it has nothing to hand on.
- **App Shortcuts.** One provider for the whole app, `app-target/OpenSlateShortcuts.swift`, with three phrases for each of the two. A build without `OPENSLATE_TEST_INTENT=1` gets the provider without the lines of the test intent; the config plugin takes them out. Later intents add their App Shortcuts to the same file.
- **Nothing heard** (an empty text) is answered with "I didn't hear what to add." and is not kept, so that no card asks about it.
- **Settings, Tasks & meals, Siri,** from iOS 17 on: the same phrases (a test compares them with the Swift file), a button to the Shortcuts app, what a HomePod needs, and every command that waits for a person, with the card of 5.2. It asks for no PIN, like that card. Only the switch "Say calendar and meals out loud", which came with S7, does (section 5.6).
- **Not decided by a build in a simulator:** Siri by voice, a HomePod, a locked device and the wall iPad. They are section 13.

### 5.5 What the sync after a write by voice decided (S6)

- **When.** After a command that wrote something, when Siri has the answer and the reminders are planned. Nothing is started by a question, a refused command, one that has to wait, one that was done before, or one that a person adds on the card. With sharing off, `sync.enabled` is the only thing that is read, and the sync code is not loaded.
- **On the screen** the write asks for a normal run about 3 seconds later, like any other change, and that is enough. When the app leaves the screen within 5 seconds of the command, the run is started at once instead.
- **One runtime.** `components/commands/voiceSync.ts` calls `syncOffScreen` of the runtime that the screen uses. When iOS has started the app for the command, the runtime starts then, and a screen that comes later gets the same one. What the run does and leaves out is in `docs/specs/household-sync.md`, 8.8.
- **Several commands.** A command that comes during a run gets one more run after it, however many come. There are never two at once.
- **Time.** Each command asks iOS for time before its own has ended. JavaScript waits at most 20 seconds for the run. Together with at most 5 seconds for the reminders, that is less than the 30 seconds or so that iOS gives. If iOS wants to end it earlier, the handler of the background task in Swift ends it. Then the app is suspended, and the run goes on or fails when the app runs again.
- **The app is opened during the run.** The return to the screen asks for a run, as always. It follows when the first one has ended, with the photos, and the regular timer starts after it.
- **A locked device.** After the first unlock everything that the run needs can be read. The database has the usual protection of iOS (until the first unlock), and the marker of the copied-device check is saved as `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`. Files of photos are not touched. If the marker cannot be read, the run ends before the first contact with iCloud, changes no device identifier, and leaves everything to the next normal run.
- **Known limits.** If iOS suspended the app in the middle of an earlier run, a new command first waits for that run to end. It may then be sent only by the next run. In the same way, when the app is opened after iOS suspended a request off the screen, the first sync on the screen can wait for that request until the time limit of the transport ends it (`NATIVE_CALL_TIMEOUT_MS`, 4.5 minutes, if the native module does not end it earlier).
- **Not decided by tests:** whether iCloud answers in time on a locked device, and how long a run takes there. That needs both devices (section 13).

### 5.6 What events, today and dinner by voice decided (S7)

**Three intents** in the app target. `AddEventIntent` takes one text, "What and when?". `ReadTodayIntent` and `ReadDinnerIntent` take nothing. Each has three phrases in `OpenSlateShortcuts.swift`, so the app has five App Shortcuts, and six with the test intent. iOS allows ten.

**The conversation about an event** is `ios/SpokenEvent.swift`, in the pod, so it is tested on a Mac without Siri. The intent only gives it three functions: ask for words, ask for the yes, and bring the app to the screen.

- `finish` of the bridge has a fifth argument, `question`: `confirm` with the token and the event as JSON, or `missing`. Swift does not understand what was said. It puts an answer behind the text, or in its place after `again`, and sends the command again.
- After eight questions it stops, and the event waits on the card. The answer to the eighth is still sent, because it can be the yes.
- When the first words hold only a time ("At three"), there is nothing that a card could show, and the command layer lets the file be deleted while Siri asks for the day. The next answer makes the file again, with the same id. Swift does this only when that advice deleted the file. A file that a person or an erase took away is never made again.

**How the yes gets into the queue file.** There is one file for each command from the first word to the end, and its name keeps the same id.

1. The first step saves the file and hands it to JavaScript. The answer is a question, so the file moves to `ask`, where nothing is ever added by itself.
2. After an answer, the text of the same file is replaced with one rename. It stays in `ask`.
3. After a yes, the run is registered first, so that no other pass can take the command. Then the text with `confirmed` replaces the old one, the file moves to `waiting`, and only then JavaScript gets it.

| What happens | What is left | Events |
|---|---|---|
| The app ends, or the time runs out, before the yes | The card asks | none |
| The app ends, or the time runs out, after the yes was saved | The next start adds it without a question. Siri says "I saved that. OpenSlate will add it when it opens next." | one |
| Siri sends a command again that was done | The note of 4.2 finds the id: "That was already done." | one |
| Somebody taps Add on the card before the yes, or in the same moment | One of the two runs has the claim. A yes that finds no file any more may not write | one |
| All data is erased between the question and the yes | The file is gone, so the yes writes nothing | none |
| Something changed in between, for example the time zone | The token does not fit. The event is read back again | none before the next yes |
| The yes cannot be saved (the disk is full), and the event cannot be written now | The file without the yes stays, and Siri says that OpenSlate will ask | none before the next yes |

When iOS runs the intent once more from the start, it is a new command with a new id. It is read back, so a second event needs a second yes.

**No, silence and "Change it".**

- A no deletes the file. Nothing is on the card afterwards, and the answer is "OK, I didn't add it."
- iOS does not tell an app why there was no answer: "no", "cancel", a closed Siri and silence can look the same. So no answer counts as a no. Only when the question ends within one second, nobody can have heard it. Then the event stays, and the card asks. It also stays when iOS gives back an answer that is neither a yes nor a no.
- While Siri asks, the card does not show the event. If Siri never comes back, the card shows it the next time the app comes to the screen, from two minutes later on, and always after a new start.
- "Change it" is offered by voice **from iOS 26 on**, because a question with three answers and the way to bring the app to the screen exist from there. On iOS 17 to 25 Siri asks for a yes or a no. The card has a button **Change** on every version.
- The form is `components/commands/EventToChangeForm.tsx`, one for the whole app. It opens over any screen, wakes the wall iPad from sleep mode, and waits until a sheet that is open is closed, so nothing that somebody types is lost. It has exactly the event that was read out, also 3:07, and saves like the form of the calendar.
- The file stays until the form is saved. A form that is closed leaves the card. Before the form saves, the command is noted as started. If the app ends in the middle, the card therefore says to look into the calendar first. One form saves once, however often somebody taps, and it does not save a command that was done meanwhile.
- Where the app cannot come to the screen, as with a HomePod, the answer is "Please open OpenSlate to change it.", and the card has the event.

**The setting.** One switch on the Siri page, "Say calendar and meals out loud", off at first. When a PIN is set, each change asks for it, in both directions, and a PIN that cannot be read counts as set. It stores the word of section 5.3. The read back of an event does not need it, because the person has just said the event.

**Locked or not** is read from iOS for each step (`isProtectedDataAvailable`) and sent as `true`, `false` or `null`. The command layer treats `null` as locked. Two limits come from iOS. A device without a passcode never counts as locked and answers as if it were unlocked. And iOS tells an app about ten seconds after the screen was locked, so a question in these seconds is still answered.

**Time.** The limit of 10 seconds counts for each step and not for the time in which a person thinks. The calendars have to be read 8 seconds after the question at the latest, and get at least one second. After a slow start that is less than five seconds, and the answer then says that some calendars could not be loaded. When nothing comes in time, a question is answered with "OpenSlate didn't answer. Nothing was changed."

**Not decided by tests or a simulator:** what Siri takes as "Yes" by voice, how the question sounds on iPadOS 17, a HomePod, a device that is really locked, and the time on the wall iPad. They are section 13.

### 5.7 Siri on iOS 27 does not run our App Shortcuts

**What the owner heard** on 2026-12-30, by voice, on an iPhone 17 with iOS 27.3.1 and once on a HomePod mini with software 27.2.1:

| Said | Answer |
|---|---|
| Not known exactly | "I don't see an app for that, you'll need to download one from the App Store" |
| To the HomePod, add to the grocery list in OpenSlate (words not known exactly) | "I'm having problems with the connection to iPhone" |
| "Add to groceries in Slate" | "I didn't find a groceries list" |
| "What's for dinner in Slate" | "I can't translate into Slate" |
| "What's for dinner in OpenSlate?" | It found no dinner details in the OpenSlate app, and named a shared link in the messages on the phone |

The two sentences with "Slate" were said to a build that had this as a second name (#588).

**Refuted: a misheard name.** The first guess was that Siri takes "OpenSlate" for the order to open an app called Slate. The last answer shows that Siri understood the name, knew the app and searched it and the messages. It did not run our App Shortcut. The second name is therefore removed: it showed no benefit, and Apple does not allow the names of other apps as a second name [38], while other apps in the App Store are called Slate.

**Not the cause, as far as we can see: our build.** The installed build 662 has one provider in the main app target. Its metadata holds the five App Shortcuts and the test one, with every phrase for English. The training step of the build had no warning. `updateAppShortcutParameters()` is not missing: Apple asks for it when a phrase holds a parameter [1][3], and none of ours does. On the iPhone there was no crash report of the app from that day.

**The cause is not proven. Two remain:**

- **A. Siri AI does not reach App Shortcuts.** It answers from app schemas and personal content.
- **B. iOS 27.3 does not offer App Shortcuts at all,** for any app.

| | Documented by Apple | Reported in the developer forums, not confirmed by Apple |
|---|---|---|
| A | Siri AI matches what people say to actions through schemas [39]. App Shortcuts become unavailable to Siri when an app has a tool intent [40]; we have none. An Apple engineer wrote in June 2026, before 27.3, that App Shortcuts are still supported with Siri in iOS 27 [41] | Phrases of one App Shortcut stopped working when Siri AI was turned on, and others still worked [42] |
| B | App Shortcuts are there as soon as an app is installed [43] | On iOS 27.3 beta 3 and the release candidate they were gone from the Shortcuts app for all apps; one of the two reporters missed them in Spotlight too [44]. Nothing was found about 27.3.1 |

**What was found on 2027-01-01,** on the iPhone with iOS 27.3.1, with build 668 on it:

| Finding | How it is known |
|---|---|
| OpenSlate is not listed in the Shortcuts app. Whether apps of others are listed is not known | Reported by the owner |
| A personal shortcut "Pantry time" with the action "Add to Groceries" put milk on the grocery list. Whether it was started by voice or by a tap is not known | Reported by the owner |
| iPhone Siri answered "I don't see an app for OpenSlate, you can download one". The words said to it are not known | Reported by the owner |
| The HomePod answered "I'm having trouble connecting to the iPhone". The words said to it are not known | Reported by the owner |
| The phone has read our intents, and it is the App Shortcuts that are missing. The action of a shortcut comes from the intent, the entry of the app from the provider of the App Shortcuts | Inferred |

**The likely cause is B, and it is not proven** (inferred): iOS 27.3 offers no App Shortcuts. It fits that the action can be used while the app is not listed, which is what one developer reported for 27.3 beta 3 [44], and that builds with a complete product failed too. Against it: only few people report it, no report that names 27.3.1 was found, and Apple has not confirmed it.

**A fault of our install script, found on the same day.** A second build with the same build number left the trained phrases out of the app (`root.ssu.yaml` and `nlu.lzfse`). It did not cause the failures of 2026-12-30: the products of builds 657 and 662 held them. The product of build 668 can no longer be looked at; it was the first build with its number, so it was probably trained (inferred). The script now deletes the old products before it builds, and installs nothing when these files are missing.

**One check decides between "no app at all" and "only ours".** It is in section 13.

**What works around it today: a personal shortcut.** Apple documents that Siri starts a shortcut by its name, also from a HomePod [45]. In one forum report the phrase of an App Shortcut failed on the iOS 27.2 beta, and a personal shortcut with the same action worked; that was without Siri AI [46]. On 2027-01-01 such a shortcut put milk on our list (above); whether Siri started it is not known. On iOS 27 and later, Settings, Siri and the support page show these steps.

1. In the Shortcuts app, tap the Add button.
2. Tap "New Shortcut", then "Rename", and enter a name that Siri does not take for something else, such as "Pantry time" [47].
3. Tap "Add Action", then "Search Actions", enter "OpenSlate" and choose "Add to Groceries" [47]. Leave "Items" empty, so that iOS asks "What should I add?".
4. Tap "Done". Say "Run Pantry time".

On a HomePod the connection fault of the table can still stop it. That sentence is not one of ours. If the HomePod cannot answer "What's on my calendar today?" either, the link between the HomePod and the iPhone is the fault.

**What follows for the plan**

- Groceries and events have fitting schemas [4][5]. S10 and S11 are therefore the way to Siri AI, and no longer only a comfort. Siri may still choose Apple Reminders.
- For today and dinner no fitting schema was found. A tool intent would reach Siri AI, but only on iOS 27.3 or later and in builds signed for development or given to internal testers, not in the App Store [48]. It would also take the App Shortcuts away from Siri [40]. So no tool intent now.
- The App Shortcuts stay, for devices without Siri AI such as the wall iPad. They have not been tried there yet.

### 5.8 A trial of Apple's reminders schema (S10)

Built, and **not tried on a device yet**: one action (add), one list (the one that "Add to Groceries" uses), for "Add milk to my groceries in OpenSlate" in one sentence with Siri AI on iOS 27. It is only in a build with `OPENSLATE_SIRI_SCHEMAS=1`. Without the flag the generated project is the same as before. The store build refuses the flag, and the install script checks the built app for the schema. Everything is in one file, `app-target/ReminderSchemas.swift`.

**What the schema demands** [60][61]. The compiler accepts an intent that lacks some of it. Only the step of Xcode that extracts the metadata refuses it, so a test runs that step with each Xcode 27 on the Mac.

| Piece | Demanded | What we have |
|---|---|---|
| Intent `createReminder` | `title`, and eleven parameters in total that all have to be declared: also `list`, `note`, `isFlagged`, `images`, `tags`, `urls`, `dueDate`, `recurrence`, `locationTrigger` and `section`. The result is a reminder entity | All are declared. Only `title` is used |
| Entity `list`, enum `listType` | A name and a type. Siri must be able to find the list: by the search index or by a query in our code | One fixed list, "Groceries", found by a query |
| Entity `reminder` | Twelve properties | The item that was just said. What we do not have is empty |
| Entities `section` and `locationTrigger`, enum `locationTriggerEvent` | Both must exist, because the intent names them | They are never found |
| An entitlement, a permission for Reminders, the search index, or an intent to open or change a reminder | Not demanded | None of it |

**What it decided**

- **The same way into the database.** The title goes to the command layer as the words of "Add to Groceries". So "eggs and bread" are two items, a locked device may add, and the queue, the claim and the sentences are those of sections 5.1, 5.2 and 5.4.
- **A result only for what is done.** For Siri the returned entity means that the reminder exists. The bridge therefore tells the intent whether the command is done. What waits in the queue, what was refused and what nobody knows ends as an error with our sentence. Whether Siri says that sentence has to be heard.
- **The same wish again is written once, while the first still waits.** Siri may try again after an error, and "saved for later" is one. While a command with the same words waits in the queue, the new call uses its id, and the command layer writes an id once. A wish that comes after the first one is done adds again, because nobody can tell it from a repetition. So an item can still be there twice: when the first call took too long, OpenSlate added it afterwards, and only then Siri tried again; or when Siri changes the words. In the other direction, two people who ask for milk on one device while the app is busy get one milk. A waiting command of "Add to Groceries" with the same words counts as the first one too. "Add to Groceries" itself does not look for a command that waits.
- **What the list cannot keep is refused before anything is written:** a date, a repetition, a place, a note, a tag, a link, a picture, a flag. A reminder that never comes is worse than an item that was not added.
- **Another list is not found,** so "my hardware list" does not match.
- **Without a list the item goes to the groceries, and we do not refuse it.** "Add butter in OpenSlate" hands over a title and no list. "Remind me to call the dentist" would look the same if Siri gave it to us: a title, and nothing that says what was meant. Refusing one refuses both, and a guess by the words would also refuse real groceries. The protection is that Siri should choose OpenSlate only when it is named, and whether it does is a step of the test. If it does not, the next version refuses when there is no list, and "Add butter in OpenSlate" is given up.
- **The App Shortcuts and the personal shortcut stay** as they are. There is no tool intent.

**What Siri can see of our data.** The query gives the fixed word "Groceries", and not the name in the database. The entity of an item holds the words that were just said. The last ten are kept in memory until the app ends, because one sentence can become several calls. The sentence of the answer names the list, as the one of "Add to Groceries" does. Nothing goes into the search index, and no item, event or name of another list can be asked for. If Siri does not find the list this way, the next try is to put the one list name into the index, which needs decision 3.

**What speaks against success.** Two developers reported that Siri did not use their `createReminder` [62]. No answer of Apple was found. One report is about a beta of iOS 27, and for the other we know no version.

## 6. Who may do what

A speaker hears everybody in the room. The rules are therefore about the **device**, not about the voice.

| Action | Own iPhone, unlocked | A locked device | HomePod with a locked device | Wall iPad, unlocked |
|---|---|---|---|---|
| Add a grocery item | yes | yes | yes, recognized voice | yes |
| Add an event | yes, after a confirmation | yes, after a confirmation | the same | the same |
| Hear the grocery list | yes | yes | yes | yes |
| Mark a chore as done for a person who is named | Only Alexa sends this, and any Echo of the connected account may (10.5) | the same | the same | the same |
| Hear the calendar, dinner, "what is X doing" | yes | only if the setting allows it | only if the setting allows it | yes, because the same is on its screen |
| Change an event | yes, read back | after unlocking | no, "please use your phone" | yes, read back |
| Delete, no PIN set | after a confirmation | after unlocking | no | after a confirmation |
| Delete, PIN set | continues in the app, which asks for the PIN | after unlocking, then the same | no | continues in the app, which asks for the PIN |
| "Where is everyone" | phase 6 | phase 6 | phase 6, own setting, off by default | phase 6 |

- **PIN.** Today a delete needs the PIN on every device where one is set, and everyday changes do not. Voice follows exactly that. A PIN is never spoken.
- **Children.** On the wall iPad a child can add by voice what it can add by touch, and no more. With their own iPhone, the rules of a personal device apply.
- **Guests.** The HomePod treats a voice that it does not know as a guest, without Personal Requests [8]. Apple's guide also has a page about access for unrecognized people, which was not read. The device test must include a voice that is not recognized.
- **The setting "Say calendar and meals out loud".** It is per device and lies in Settings, Siri. It is a switch. Off (the default) means only when this device is unlocked. On means also when it is locked, which includes a HomePod that uses the locked device. Groceries are not affected.
- **Unlocked or locked.** An unlocked device may say the calendar and dinner, because somebody is using it. A locked device needs the setting, whatever speaker asked. A shared display that is locked is a locked device.
- **How the app knows.** `isProtectedDataAvailable` tells whether the device is locked, if it has a passcode [28]. A lock that is not known counts as locked. `isVoiceOnly` exists from iOS 27 [29]. On an unlocked device it does not make a rule stricter. On a locked one it selects the column of the HomePod. Whether a request came from a HomePod is not told to the app by any interface that was found.
- **A HomePod and the wall iPad.** A HomePod can use the wall iPad as its device, if a family sets My Location to it. The app then may not know which speaker asked, and the column of the wall iPad applies. The calendar and dinner are said, as they are on its screen. A change still needs the read back and a delete the confirmation, or the app when a PIN is set. The same is true for an unlocked iPhone. The answer to a read back or a confirmation may come from anybody in the room, so it must name the event.
- **No private flag.** Events have no "private" mark in OpenSlate. A family that turns the setting on hears all titles.

## 7. Questions about people

**"What is Sam doing right now"** (phase 4) is answered only from the calendar: events of that member that are going on now, or else the next one today. The answer never claims more than the calendar knows. "I don't see anything on the calendar for Sam right now" is right; "Sam is free" is wrong. Two members with similar names lead to a question. It falls under the setting of section 6.

**"Where is everyone"** (phase 6) is a project of its own and starts with a privacy review as a document, before any code. Fixed points from #512: off by default; every person turns it on for themselves on their own device; only the latest position is kept, no history; an old position is called old; speaking it on a shared device has a separate setting, off by default. The review must answer: how the position leaves the phone and who can read it, what happens for children, background location and its battery cost, the App Privacy label, the App Review notes, and whether a link to Apple's Find My would do the job without any of this.

## 8. Offline

| Situation | Behavior |
|---|---|
| The device has no internet | Our part works completely: the database is on the device. Whether Siri understands the sentence without internet depends on the device and the language. To be measured on both devices |
| iCloud cannot be reached | The item is added on this device and Siri says so. Sync catches up later |
| The iPhone is off or not at home, and the request goes to the HomePod | The HomePod cannot run it. The words come from Siri, not from us |
| The app was closed by swiping it away | To be measured in the first issue |

## 9. Privacy

- Phases 2 to 5 send nothing to the developer and nothing to a new party. No new App Privacy type is expected. `store/app-privacy.md` gets a sentence that explains why.
- PRIVACY.md and `docs/privacy-policy.md` change in the **same** pull request as each feature: what Siri can add and read, that Apple processes the speech under its own terms, that Apple may extract anonymized App Shortcut phrases [2], the setting for speaking, and the sync run after a voice write.
- iOS 27 schemas work best when events and lists are known to the search index of the device. That puts titles into an index outside of our database. It is an open decision (section 15). If the family says no, Siri can still search through our code at the moment of the request.
- Alexa (10.5) is the exception to the first point. It is off until a parent connects it, and only in builds that have the address of a server. Then a copy of the groceries, dinners, chores and names is on the family's own server, and Amazon gets each question and each answer.
- The trial of section 5.8 puts nothing into that index. It is not in the store build, and what it receives and says is what the privacy policy already describes for groceries with Siri, so the policy does not change with it. It has to be read again before the flag goes away.
- The command queue holds spoken text for a moment. It is deleted when it is applied and when the app's data is erased.

## 10. Google, Alexa and others, for later

### 10.1 Bridges without a server

| Bridge | Works | Does not work |
|---|---|---|
| **Google Calendar as the shared calendar.** Google speaker to Google Calendar to the iOS account to OpenSlate through EventKit | "Hey Google, add dentist on Friday at three" appears in OpenSlate, and an event that OpenSlate writes into that calendar can be asked for at the speaker. A shared calendar with write access can be the default for new events [30] | Events that live only in OpenSlate are not in it. Google's pages disagree about changing and deleting by voice: one says it is not possible [30], the newer one says events can be edited [10]. Subscribed and Workspace calendars are not supported [30] |
| **The same with Alexa.** The calendar is linked in the Alexa app | Alexa adds, deletes and updates events in it [12] | Amazon keeps a copy of the calendar in its cloud, and its content may be available to anyone who uses the Alexa devices of the home [12] |
| **Groceries through Apple Reminders** | A list in Reminders could be read with EventKit after a new permission. Siri fills it in one sentence, also on devices without Siri AI | It helps Siri only, not Google or Alexa. Two lists must be kept in step. Not planned; it is the reserve if phase 2 feels too slow |
| **Groceries through Google Keep** | - | The Keep interface is for administrators of companies [31] |
| **Groceries through Alexa's list** | - | The interface was ended [13] |
| **IFTTT** | - | Its Alexa page was opened, but no usable statement about lists was found. It would also be another cloud service with the family's data |
| **Home Assistant** | It has to-do lists, calendars and webhooks [14][15]. OpenSlate could read and write a to-do list on the home network | The family must run it. Its to-do lists are not in the list of what it shows to Google Home [16]. A separate small project if a family asks for it |

The calendar bridge needs **no code** to work. For Alexa the app has a page that chooses the calendar and says the steps (10.4). For Google the help page of S14 is still to be written.

### 10.2 What Alexa and Google would need

- **Alexa:** a custom skill with our own hosting, because no new Alexa-hosted skills are possible [13]. It must be reachable by HTTPS and verify that requests come from Alexa [32]. The Alexa app also shows a developer their own skills that are still in development [33], so one family could use it without publishing. Alexa+ has add-ons, which take requests without an invocation name [34]. They are a private preview: Amazon must approve the developer account and an AWS account first, and a server must answer in less than 500 ms [52][53]. A wall iPad behind a relay cannot promise that. So they are not a way for one family now.
- **How long a skill may take:** about eight seconds for the whole answer [54].
- **Without publishing:** the Alexa app lists a developer's own skills that are still in development [33], so an Echo on the same Amazon account should be able to use one. That is to be tried. Other Amazon accounts need a beta test, which ends after 90 days and has to be made again [55].
- **Google:** no way was found for a third party to receive a custom voice request from a speaker. Google points developers to AppFunctions on Android [11], which does not help an iPad.

### 10.3 If a small server is ever built

| Question | Answer |
|---|---|
| Can it read the household in iCloud? | Not by itself. A server key of CloudKit reaches only the public database. The private one needs a sign-in token of the user [35]. Whether our encrypted fields can be read this way was not found |
| What would work | A relay. The server takes a request, encrypts it for the household and keeps it for a short time. The wall iPad, which is always on, asks for it, runs the command layer and sends an encrypted answer back |
| What it would hold | A link between an Alexa account and a household, a public key, and waiting messages with a short life. No calendar and no list |
| What it cannot hide | Amazon and the entrance of the server see the request and the spoken answer in plain text. End-to-end encryption protects only the way behind that |
| Speed | The answer must arrive within a few seconds, so the iPad must ask all the time or keep a connection open. If the iPad sleeps, there is no answer |
| Precedent | The Kroger token server (`docs/specs/kroger-token-broker.md`) holds one secret and stores nothing. A relay would store data of families and is a different class of responsibility: account linking, deletion on request, abuse, monitoring |
| Cost | Small for one family. No numbers here, because the service is not chosen |
| "Local first" | Would still hold for everybody who does not turn it on. The sentence "nothing goes through a server of ours" would need an exception, and the App Privacy label would probably need new entries |

The owner decided on 2026-12-31 that groceries, dinner and chores must work with Alexa. What was built is not this live relay, because an iPad that sleeps would leave Alexa without an answer: see 10.5.

### 10.4 Alexa: events through a shared calendar (#554)

**Built: the shared calendar.** Settings, Calendars & weather, Alexa lets a parent choose the calendar that new events go to, among those that Alexa can link. The page then says what to do in the Alexa app, what to say, and what does not work.

- **One choice.** It is the same setting as "New events go to" in Settings, Calendars (`calendar.device.target`). Choosing a calendar here also shows it (`calendar.device.selected`), with all its events, and the page says so. It also says that new events in it do not go through Household sharing and that a person is set for the whole calendar. There is no second setting that could disagree, no migration and nothing new to sync.
- **Off** means OpenSlate. That is the state until a parent chooses, and the way back. Going back leaves the calendar on the screen. It is saved also while the stored calendar is away or read-only, so that new events do not go there again when it is back. The other half is done in the Alexa app, where the account is removed. OpenSlate cannot see whether Alexa has linked a calendar, so the page never says "connected".
- **The PIN** guards the page and each change, as in Settings, Calendars.
- **Which calendars are offered.** Those that can be written to and belong to an account. Calendars that are only on the device, subscriptions and birthdays are left out. iOS does not name the company behind an account, so the page says that Alexa links Google, Apple and Microsoft.
- **No contact with Amazon.** The app has no new network request and no new permission. Amazon reads the calendar at Google, Apple or Microsoft, after the parent links it there.

**The ways of #554, compared**

| Way | What works | Who receives data | Cost | Decision |
|---|---|---|---|---|
| **1. A calendar that Alexa reads** | Add, hear, move and delete events [12][51] | Amazon copies the linked calendar to its cloud [12]. The company of the calendar already has it. Nobody else | None | **Built** |
| **2. Alexa's shopping list** | Nothing. The interface ended on 1 July 2024 [13] | - | - | Not possible |
| **3. A skill of our own with a relay** (10.3) | Everything: groceries, events, today, dinner, our own questions and confirmations | Amazon gets each request and each answer in plain text. So does the entrance of our relay | See below | **Built** without a live relay, for groceries, dinner and chores: 10.5 |
| **4. Home Assistant** | Not checked further. The family must run it, and our app would need a part for it | Depends on how the family connects it to Alexa | A computer at home | Not now |

**What a live relay would cost.** These are estimates from prices that were read on 2026-12-31, not measurements.

- The wall iPad must be reachable within the eight seconds. So it asks every two seconds, which is about 1.3 million requests in a month, or it keeps one connection open.
- AWS Lambda has 1 million requests and 400,000 GB-seconds free each month [56]. One iPad with an open request needs about 324,000 GB-seconds with 128 MB. So one family fits and a second one does not.
- Supabase, which the web app already uses, has 200 connections free. Its free projects are paused after a week without use, and the first paid plan is $25 a month [57].
- The larger cost is work that does not end: account linking, deleting on request, protection against misuse, and an answer when it is down.

**The acceptance criteria of #554 with the shared calendar**

| Criterion | State |
|---|---|
| The way chosen is written down with costs and data | Yes, here |
| Add an event, ask for today's events | Yes, for events in the shared calendar. Events that are only in OpenSlate are not heard |
| Add a grocery item, ask for dinner | **No.** See 10.5 |
| A question when several things match, a confirmation before deleting | Alexa's own behavior. Amazon's pages do not describe it, and OpenSlate cannot change it. To be tried |
| Changes reach the household | Yes, but through the account of the calendar and not through Household sharing. Each device needs that account and the choice in Settings |
| Off until a parent turns it on, can be disconnected | Yes |
| The privacy policies are true | Yes, in the same pull request |

### 10.5 Alexa: groceries, dinner and chores (#554)

Decision 4 of section 15 was made by the owner on 2026-12-31: groceries, dinner and chores must work with Alexa. **Built**, and nothing of it has been tried with an Echo yet.

**What can be said.** The skill is called "family slate", because Amazon does not allow the word "open" in the name of a skill [65]. It can be changed in the console while the skill is not published.

| Say "Alexa, ask family slate ..." | What happens |
|---|---|
| "to add milk and eggs", "we need milk" | They go on the grocery list, split and counted as with Siri |
| "what's on the grocery list" | The number and the first five |
| "what's for dinner", "what's for dinner on Friday" | The sentence of the Today screen, for today and the seven days after it |
| "what chores are left", "what chores does Ann have" | Everybody's or one person's chores of today |
| "to mark dishes as done", "to mark dishes as done for Ann" | The chore is done for that person. With several chores or people that fit, Alexa asks which or who |
| "for a code" | The code that connects a device |

**Not built:** adding, changing or deleting a chore, taking an item off the list, planning a dinner, and events. Events can go through the shared calendar (10.4).

**No live relay.** The relay of 10.3 needs the iPad to answer within the eight seconds. That fails whenever the iPad is off, locked or shows another app. So the app leaves a copy, and collects later:

1. While the app is on the screen, it sends the server a short copy when something in it changed: the open groceries, a sentence about dinner for eight days, the chores of eight days with who has to do them, and the names of the members.
2. A question is answered from this copy, with what was said since then on top. The answer never waits for the iPad. When the app was not open for two hours, the answer ends with how long ago that was.
3. "Add" and "mark as done" wait in a list. The app asks for it every 20 seconds, runs each through the command layer (section 5) and reports it as done, with the new copy, in one request.
4. Alexa says "Added ..." only when the app has asked within the last three minutes. Otherwise it says that it was saved, and when OpenSlate will do it.

A command has an id that is made from Amazon's request, and `commands.applied` knows it. So one that arrives twice, or comes again after the app ended in the middle, is done once. It waits for up to 30 days, and a chore counts for the day on which it was said.

**One device per family is connected:** the one that is on most of the time. The others get the changes through Household sharing. Connecting another one ends the first.

**Connecting.** Alexa says a code of six digits, and a parent types it in More, Calendars & weather, Alexa, behind the PIN. It works once, for ten minutes, and five wrong tries end it. No account at OpenSlate and no account linking of Amazon is needed. Only somebody with an Echo on that Amazon account can get a code.

**The server** is the web app of this repository (`apps/web`), which the family runs itself: `/api/alexa/skill` for Amazon and `/api/alexa/device` for the app (`src/lib/alexa`), and two tables (migration 00046). It is off (503) without `ALEXA_SKILL_ID`.

- Amazon's rules for a skill's own server are followed: the signature, the certificate with its chain, the age of the request and the id of the skill [32]. Everything else is refused before the database is asked.
- The copy and what waits are encrypted with `ENCRYPTION_KEY`. The Amazon account, the token of the app and the code are only there as keyed fingerprints. Nothing that was said is logged.
- Turning it off in the app deletes all of it. So does an erase, a restore, or joining another household, when the app reaches the server afterwards.

**The app** has the address of the server from the build (`EXPO_PUBLIC_ALEXA_SERVER_URL`), as it has the one of the Kroger token server. Without it there is no request and nothing on the screens. `lib/no-cloud-code.test.ts` holds the address, the fetch and the token to one file each.

**Who may do what.** The same as on the wall display: a chore can be marked as done for everybody, without a PIN, and nobody is noted as the one who marked it. The page says so before the code is typed. What an adult finds wrong can be undone in the app.

**What it costs.** Prices were read on 2026-12-31.

| Part | Use of one family | Included for free |
|---|---|---|
| Vercel, Hobby | About 130,000 requests in a month with an app that is always on | 1,000,000 requests and 4 hours of computing time [63]. Only for personal use that is not commercial |
| Supabase, Free | Two small rows, read with each request | 500 MB. The requests keep the project from being paused [57] |
| Amazon developer account and a skill that is not published | - | No price was found on the pages that were read. To be seen when the account is made |

So the expected cost is $0 a month, as long as the web app stays within the free plans.

**The acceptance criteria of #554**

| Criterion | State |
|---|---|
| The way chosen is written down with costs and data | Yes, 10.4 and here |
| Add a grocery item, ask for dinner, chores | Yes |
| Add an event, ask for today's events | Through the shared calendar (10.4) |
| A question when several things match | Yes, for chores and people |
| Changes reach the household | Yes: the connected device writes through the same repositories as the screens, and Household sharing carries it on |
| Off until a parent turns it on, can be disconnected | Yes |
| The privacy policies are true | Yes, in the same pull request |

**To be tried with a real Echo** (section 13): whether Alexa+ sends these sentences to a skill in development as the older Alexa does, how well free text such as "milk and eggs" is understood, and how long an answer takes after the server was idle.

## 11. Phases

| Phase | Content | What the family has afterwards | Issues |
|---|---|---|---|
| 1 | This document | A decision | #512 |
| **2. The smallest useful Siri** | Groceries, add an event, today, dinner | Hands-free groceries in the kitchen, on the iPhone, the wall iPad and the HomePod. The wall iPad shows a spoken item within minutes | S1 to S7 |
| **3. Natural sentences, changing and deleting** | iOS 27 schemas for groceries and calendar, change and delete, meals | On an iPhone with Siri AI, one sentence is enough. Spoken deletes with confirmation and PIN | S8 to S12 |
| **4. "What is X doing"** | Answer from the calendar | A question about each member of the family | S13 |
| 5. Widgets and controls | Buttons and a view of today, on the same intents | #253, which reuses the command layer | #253 |
| 6. "Where is everyone" | Privacy review first, then a decision | Nothing until the owner has approved the review | S15 |
| Any time | The calendar bridge: a page in Settings for Alexa (built, 10.4), a help page for Google | Google and Alexa speakers read and add events of a shared calendar | S14, #554 |
| Built (10.5) | Groceries, dinner and chores with Alexa, through a server of the family | "Alexa, ask family slate to add milk" | #554 |
| Later | Google Home (#553), Home Assistant | See section 10 | #553 |

### What each device gets

| Device | Phase 2 | Phase 3 | Phase 4 |
|---|---|---|---|
| iPhone with iOS 27 | Planned: all phrases, also locked (family matters by setting). On iOS 27.3.1 none has worked by voice (5.7) | One-sentence groceries and events, change, delete | "What is X doing" |
| Wall iPad, 6th generation, iPadOS 17 | All phrases, not tried yet. Whether Siri answers during a Guided Access session was not found and must be tried | Change and delete with fixed phrases. No Siri AI on this device | The same phrase |
| HomePod | Planned: groceries and adding events. The one try failed (5.7). Reading the calendar only by setting while the device it uses is locked | No change and no delete while that device is locked. Natural sentences on HomePod mini 2: not found for apps of others | Only by setting |
| Shortcuts app | All actions as building blocks | More actions | The action |
| Google and Alexa speakers | The calendar bridge (S14, 10.4). Alexa also: groceries, dinner and chores (10.5) | - | - |

## 12. The issues, ready to paste

"Tier" is the kind of worker: haiku, sonnet or opus. Every issue is one pull request. Nothing here needs a database migration or a change of the sync shape. Every pull request keeps `PRIVACY.md`, `docs/privacy-policy.md` and `store/*` true.

### Overview

| Issue | Title | Tier | Migration | Native rebuild | Needs |
|---|---|---|---|---|---|
| S1 | Start the app's JavaScript without a screen, from an intent (proof on devices) | opus | no | yes | - |
| S2 | The command layer, with groceries | opus | no | no | - |
| S3 | Commands: add an event, today, dinner | opus | no | no | S2 |
| S4 | The native bridge: queue, claim, answer | opus | no | yes | S1, S2 |
| S5 | Siri: add to and read the groceries, and the Siri settings page | sonnet | no | yes | S4 |
| S6 | A voice write reaches the other devices | opus | no | no, if S4 has the background task | S5, decision 2 |
| S7 | Siri: add an event, what is on today, what is for dinner | sonnet | no | yes | S3, S5, decision 1 |
| S8 | Commands: find, change and delete | opus | no | no | S3 |
| S9 | Siri: change and delete with fixed phrases | opus | no | yes | S7, S8 |
| S10 | iOS 27: groceries in one sentence | opus | no | yes | S5, decision 3 |
| S11 | iOS 27: calendar in one sentence | opus | no | yes | S9, S10 |
| S12 | Plan a meal and add a recipe by voice | sonnet | no | yes | S7 |
| S13 | "What is X doing right now" | sonnet | no | yes | S7 |
| S14 | Help page: Google and Alexa through a shared calendar | haiku | no | no | - |
| S15 | Privacy review for "Where is everyone" | opus | no | no | - |

S1 and S2 can be built at the same time. S14 and S15 are independent of everything. S10 can come directly after S5 if one-sentence groceries are wanted first. S9 to S13 all touch the App Shortcuts file, so they are merged one after the other, and one rebuild for several of them is enough.

### S1. Start the app's JavaScript without a screen, from an intent

**Why.** When iOS starts the app in the background for an intent, no scene is created, and today our JavaScript starts only with a scene (`docs/specs/smart-home.md` 4.3). Everything else depends on this proof.

**What.** One Swift function that starts the React Native host without a view and can be called more than once. The scene delegate uses it and attaches its view to a running host. A test intent, only in development builds, asks JavaScript for a fixed word and returns it.

**Files.** `apps/mobile/modules/openslate-scene-delegate/app.plugin.js` and `plugin.test.ts`; new `apps/mobile/modules/openslate-commands/` (config plugin that adds the Swift intent file to the app target, `files.test.ts` as in the other modules); `apps/mobile/index.ts`; `apps/mobile/lib/startup/watchdog.ts` if it reports a stall.

**Accepted when**
- On the iPhone and on the 6th generation iPad the test intent returns the word when the app is open, in the background, ended by the system, and closed by swiping. The result of each case is written in the pull request, for the unlocked and the locked device.
- After a start in the background, opening the app shows the normal screen once, in Debug and in Release. A link, a share and an invitation to a household still open the right screen.
- A normal cold start is not measurably slower.
- The time from the request to the answer is measured ten times per device for a cold and a warm start. The time limit of 4.4 is proposed from it.
- The build uses the present signing, without a new capability or profile. If it does not, the pull request says what is missing.
- The app still starts on iOS versions before 17, and the generated project builds with the deployment target 15.1.
- If the host cannot be started without a scene, the pull request says why, and S4 is changed to way B of section 4.1.

**Tier** opus. **Migration** no. **Native rebuild** yes. **Owner by hand:** install the build on both devices and run the test intent from the Shortcuts app in the listed cases.

### S2. The command layer, with groceries

**Why.** Siri, widgets and later platforms must follow the same rules and give the same answers.

**What.** Types, the steps of section 5, the rules table of section 6 as data, `grocery.add` and `grocery.read`, the note of applied commands.

**Files.** New `apps/mobile/lib/commands/{types,run,rules,groceries,applied,sentences}.ts` with tests; `apps/mobile/lib/db/kv-keys.ts` (key `commands.applied`); `apps/mobile/lib/no-cloud-code.test.ts` or a new static test for the imports.

**Accepted when**
- "Milk and eggs", "milk, eggs and bread" and "macaroni and cheese" are tested. The rule for "and" is written down, and the answer always names what was added.
- The item goes to the same list that the meal plan uses. Without a list, `Groceries` is created once, also when two commands arrive at the same time.
- The same command id twice gives one item. This holds after the item was deleted.
- The write and the note are in one transaction: an error between them leaves neither.
- The change log gets the same rows as for an item that is typed.
- An open list screen refreshes.
- `commands.applied` keeps a limited number of ids, for longer than the queue keeps a command. It is not in a backup.
- A static test fails if the folder imports React, a hook or a component. Nothing that was said is in the log.

**Tier** opus. **Migration** no. **Native rebuild** no. **Owner by hand:** nothing.

### S3. Commands: add an event, today, dinner

**What.** `event.add` from free text or from separate values, `agenda.read`, `dinner.read`, and the setting "Say calendar and meals out loud" as data.

**Files.** `apps/mobile/lib/commands/{events,agenda,dinner,settings}.ts` with tests; the event list of `hooks/useCalendarEvents.ts` is moved to a function without React that the hook and the command both use; `lib/today/*` and `lib/event-import/*` are reused and not copied; `lib/db/kv-keys.ts`.

**Accepted when**
- "Dentist tomorrow at three", "soccer on Friday from four to five", "Grandma's birthday on May 3" and a text without a date are tested in the time zone of the household, including the change to and from summer time. A missing time leads to a question or an all-day event, never to an invented time.
- "At three" follows a written rule for morning and afternoon, and the confirmation says "3 PM".
- An event is written only after `confirm`. The token does not allow another event than the one that was read out.
- The event goes to the same default calendar as with the form. For a calendar of iOS, the rule of 4.4 for started commands is tested.
- The agenda names the same events as the Today screen, including events of device calendars, subscriptions and repeating meals. With more than five events it says how many there are and names the next ones.
- Dinner says the same as the tile. "Nothing is planned for dinner" when there is none.
- With the setting off and a locked device, neither a title nor the number of events is in the answer.

**Tier** opus. **Migration** no. **Native rebuild** no. **Owner by hand:** nothing.

### S4. The native bridge: queue, claim, answer

**What.** The Swift side of section 4.2 and 4.4: the envelope, the queue folder, the wait with a time limit, `claim` and `finish`, a background task of iOS around a command, and the JavaScript side that registers at the start of the bundle and empties the queue at every start and return to the foreground.

**Files.** `apps/mobile/modules/openslate-commands/{index.ts,ios/*}` with tests; `apps/mobile/lib/commands/{bridge,queue}.ts`; `apps/mobile/index.ts`; `apps/mobile/lib/db/backup.ts` and the join of a household (empty the queue). The queue can be listed, so that S5 can show "Waiting from Siri".

**Accepted when**
- Every row of the table in 4.4 has a test. The ones that need iOS are listed with their result on a device.
- A command can be claimed once. After Swift has given up, the claim fails and nothing is written.
- Ending the app after the commit and before the file is deleted gives one item, not two.
- A broken or unknown file in the queue is set aside and does not stop the others.
- The queue is not in a device backup, and is empty after an erase, a restore and joining a household.
- On a device that was restarted and not yet unlocked, the command ends with a sentence and the database is not reported as broken.
- On Android and in Expo Go the module is absent and the app works as before.

**Tier** opus. **Migration** no. **Native rebuild** yes. **Owner by hand:** install the build, and restart a device once for the test before the first unlock.

### S5. Siri: add to and read the groceries, and the Siri settings page

**Why.** This is the first thing the family can use.

**What.** Two intents and the App Shortcuts with several phrases each. A page Settings, Siri: the phrases to say, a button to the Shortcuts app, what is needed for HomePod, and the list "Waiting from Siri" with old or uncertain commands (4.4).

**Files.** `apps/mobile/modules/openslate-commands/ios-app/{GroceryIntents,OpenSlateShortcuts}.swift` and the config plugin; `apps/mobile/app/settings/siri.tsx`; `apps/mobile/lib/settings/menu.ts`; `PRIVACY.md`, `docs/privacy-policy.md`, `apps/mobile/store/{app-privacy,data-safety}.md`.

**Accepted when**
- "Add to groceries in OpenSlate" asks what to add and then says what was added, on the iPhone, on the wall iPad and on a HomePod. Each was tried on the real device.
- It works on a locked iPhone.
- The answer can be understood without a screen, and the screen shows the same.
- The same action can be used in the Shortcuts app with a text as input, and an own shortcut with a short name works.
- The settings page is hidden on systems before iOS 17 and on Android. It has no text that names a device wrongly (`lib/device-neutral-copy.test.ts`).
- The policy describes the feature. The two copies are identical.

**Tier** sonnet. **Migration** no. **Native rebuild** yes. **Owner by hand:** section 13.

### S6. A voice write reaches the other devices

**Why.** Sync runs only while the app is open. Without this, an item spoken to a locked iPhone waits there.

**What.** After a write by voice, one run of `syncNow()` inside a background task of iOS. Nothing else runs in the background.

**Files.** `apps/mobile/components/sync/syncRuntime.ts`; `apps/mobile/lib/sync/{runtime,scheduler}.ts`; `apps/mobile/lib/commands/bridge.ts`; `PRIVACY.md` (introduction and item 9), `docs/privacy-policy.md`, `docs/specs/household-sync.md`.

**Accepted when**
- An item spoken to a locked iPhone is on the wall iPad within two minutes while its screen is on, without opening the app on the phone.
- Siri's answer does not wait for the network.
- A question starts no sync. Without household sharing, or in a build without it, nothing runs.
- If iOS ends the run, the next normal run completes it. No change is lost or doubled, and the tests of the sync engine pass unchanged.
- The scheduler does not start its regular timer in the background.
- The copied-device check still runs before the first contact with iCloud.

**Tier** opus. **Migration** no. **Native rebuild** no, if S4 contains the background task. **Owner by hand:** answer decision 2; try it with both devices.

### S7. Siri: add an event, what is on today, what is for dinner

**Built.** Section 5.6 says how. The files are in `app-target/`, and what only a real device can show is in section 13.

**What.** Three intents with their phrases and the setting "Say calendar and meals out loud" on the Siri page.

**Files.** `apps/mobile/modules/openslate-commands/ios-app/{EventIntents,TodayIntents,OpenSlateShortcuts}.swift`; `apps/mobile/app/settings/siri.tsx`; the policy files.

**Accepted when**
- The event is read back and added only after "yes". "No" writes nothing. "Change it" opens the form with the values.
- With the setting off, a locked device gives no title, no number of events and no dish, also when a HomePod asked. They say "Please unlock your device for that."
- With the setting on, they answer. Changing the setting on a device with a PIN asks for the PIN.
- On the wall iPad both questions work without a setting.
- The answer for today was compared with the Today screen on the real iPad, including an event of a device calendar while the app was not running.

**Tier** sonnet. **Migration** no. **Native rebuild** yes. **Owner by hand:** answer decision 1; try the phrases.

### S8. Commands: find, change and delete

**What.** `event.change`, `event.delete`, `grocery.remove`; the search for what is meant; the choice between several; the confirmation of a delete; the way into the app for the PIN.

**Files.** `apps/mobile/lib/commands/{find,events,groceries,confirm}.ts` with tests; `lib/delete-guard.ts` and `lib/pin-guard.ts` are used and not changed; a route that opens the event or the item with the delete question.

**Accepted when**
- "The dentist" finds the next dentist. Two matches are both offered with day and time. More than five lead to "Which day?".
- For a repeating event the question is "only this one, or all of them?". The three modes of `lib/event-series.ts` are used.
- A delete is never done without a confirmation, also not if the platform says that it has confirmed.
- With a PIN set, every delete ends in `open`, and the app asks for the PIN. A PIN that cannot be read counts as set.
- If the row changed between question and answer, it is asked again.
- Changing something that belongs to a subscribed calendar is refused with a sentence.
- A change and a delete are never kept in the queue.

**Tier** opus. **Migration** no. **Native rebuild** no. **Owner by hand:** nothing.

### S9. Siri: change and delete with fixed phrases

**What.** Intents for changing and deleting an event and for removing a grocery item, for all supported devices including the wall iPad. The app opens where the PIN is needed.

**Files.** `apps/mobile/modules/openslate-commands/ios-app/{ChangeIntents,Entities,OpenSlateShortcuts}.swift`; `apps/mobile/lib/commands/bridge.ts` (search for entities).

**Accepted when**
- These intents require an unlocked device.
- The way into the app works with iPadOS 17 (`ForegroundContinuableIntent`) and with iOS 26 and later (`supportedModes`).
- On a HomePod that uses a locked device nothing is changed. The answer is "Please use your phone for that." when iOS tells that the request is voice only, else "Please unlock your device for that."
- Every row of the table in section 6 was tried on a device, with and without a PIN, and the result is in the pull request.

**Tier** opus. **Migration** no. **Native rebuild** yes. **Owner by hand:** try a delete with a PIN on both devices.

### S10. iOS 27: groceries in one sentence

**What.** The intents of Apple's reminders domain for lists and items (`createReminder`, `updateReminder`, `deleteReminders`), mapped to the command layer. Only the lists of the app; tasks and chores are not part of this. A trial with `createReminder` and the grocery list alone comes first (section 5.8).

**Files.** `apps/mobile/modules/openslate-commands/app-target/ReminderSchemas.swift`; `apps/mobile/lib/commands/bridge.ts`; the Siri page; the policy files.

**Accepted when**
- On an iPhone with Siri AI, "Add milk to my groceries in OpenSlate" adds the item without a question. If Siri uses Apple Reminders instead, the exact sentences that work are listed on the Siri page.
- The code is absent for systems before iOS 27, and the wall iPad works as before.
- Siri confirms a delete, and our own rules hold as well.
- List names are in the search index only if decision 3 allows it. Turning it off removes them, and an erase does too.
- The answer does not depend on our sentence being spoken: Siri AI may leave it out [36].

**Tier** opus. **Migration** no. **Native rebuild** yes. **Owner by hand:** answer decision 3; try five sentences.

### S11. iOS 27: calendar in one sentence

**What.** The calendar domain: `createEvent`, `updateEvent`, `deleteEvent`, with the entities event, calendar and attendee. Attendees are the members of the household.

**Files.** `apps/mobile/modules/openslate-commands/ios-app/CalendarSchemas.swift`; `apps/mobile/lib/commands/{events,bridge}.ts`; the policy files.

**Accepted when**
- "Add dentist tomorrow at three in OpenSlate" and "Move it to four" work on an iPhone with Siri AI.
- A repeating event is changed for one day or for the series, as Siri asked.
- An event of the household is marked as shared, so that Siri confirms more carefully [6].
- The time zone of the household is used, not that of the phone.
- The setting for speaking and the PIN rules hold.

**Tier** opus. **Migration** no. **Native rebuild** yes. **Owner by hand:** try five sentences.

### S12. Plan a meal and add a recipe by voice

**What.** `meal.plan` ("Plan tacos for Thursday") and `recipe.add` (a title, the rest later in the app). No domain of Apple for meals or recipes was found, so these are App Shortcuts with questions.

**Files.** `apps/mobile/lib/commands/meals.ts` with tests; `apps/mobile/modules/openslate-commands/ios-app/{MealIntents,OpenSlateShortcuts}.swift`.

**Accepted when**
- A dish that matches one recipe plans that recipe. Several lead to a question. None plans the words as a dish, as the app does today.
- If dinner is already planned, Siri says what is there and asks.
- The allergy rules of the planner apply, and a warning is spoken before the confirmation.
- "Add a recipe" makes a recipe with a title and offers to open it.
- There are never more than ten App Shortcuts, and a test counts them.

**Tier** sonnet. **Migration** no. **Native rebuild** yes. **Owner by hand:** try the phrases.

### S13. "What is X doing right now"

**What.** `member.now` and an intent with the member as a value that Siri knows, so that the name can be part of the phrase.

**Files.** `apps/mobile/lib/commands/members.ts` with tests; `apps/mobile/modules/openslate-commands/ios-app/{MemberIntents,OpenSlateShortcuts}.swift`; the Siri page; the policy files.

**Accepted when**
- The answers of section 7 are tested: an event now, two events now, only a later one, none, an all-day event, an event without members.
- The words "is free" and "is at" never appear, unless the event has a place. Then it is "the calendar says".
- Names are updated when a member is added, renamed or removed.
- The setting for speaking applies.
- The policy says that the names of the members are given to Siri as values for the phrase.

**Tier** sonnet. **Migration** no. **Native rebuild** yes. **Owner by hand:** try it with each name.

### S14. Help page: Google and Alexa through a shared calendar

**The part for Alexa is built** with #554: the page in Settings (section 10.4) and an answer in `docs/support.md`. The part for Google is open.

**What.** A help text for the bridge of section 10.1: make a shared calendar, add its account to iOS, turn it on in OpenSlate as the default for new events, choose it at Google Home or in the Alexa app. It says honestly that groceries do not work this way, that existing OpenSlate events are not moved, and that Google or Amazon then keeps these events.

**Files.** `docs/support.md`; if wanted, a link on the page Settings, Calendars.

**Accepted when** somebody who has never seen the app can follow it. Every step was checked on a device or is marked as taken from the documentation of the company. No personal calendar names are in the text.

**Tier** haiku. **Migration** no. **Native rebuild** no. **Owner by hand:** try it once with a real speaker. This can become part of #553 and #554.

### S15. Privacy review for "Where is everyone"

**What.** A document `docs/specs/family-location.md` that answers the questions of section 7 and recommends to build it, to link to Find My, or to leave it. No code.

**Accepted when** every fixed point of #512 has an answer, the text for PRIVACY.md is drafted, the effect on the App Privacy label and App Review is described with sources, and there are at most three questions for the owner.

**Tier** opus. **Migration** no. **Native rebuild** no. **Owner by hand:** decide.

## 13. What the owner must do by hand

No new account, no payment and no new certificate is expected for phases 2 to 4.

**Once, for phase 2**
1. Install the new build on the iPhone and on the wall iPad, and open the app once on each.
2. In the Siri settings of both devices: turn Siri on, and allow it while the device is locked.
3. For HomePod, in the Home app: turn on Recognize My Voice and Personal Content (older pages call it Personal Requests) for each person and for that HomePod [59]. Put the HomePod and the iPhone on the same Wi-Fi. Set My Location to the iPhone, not to the wall iPad [8].
4. Try the phrases on each device, once with a voice that is not set up.
5. On the wall iPad: try Siri during a Guided Access session. If it does not work there, the family uses the HomePod or the iPhone in the kitchen.
6. If the HomePod answers instead of the iPad: that is Apple's rule, a HomePod answers most requests first [37]. The button of the device reaches the device itself.

**Why Siri does not run the phrases on iOS 27 (section 5.7)**

1. In the Shortcuts app, look at the section with the apps. On 2027-01-01 OpenSlate was not listed there (reported); whether other apps are was not said. If no app is there, it is cause B. If only OpenSlate is missing, the iPhone has not taken in our App Shortcuts: install a new build and look again. If OpenSlate is there, cause A is more likely.
2. Only if OpenSlate is listed: go to Settings, Screen Time, Content & Privacy Restrictions, Siri, and choose "Siri Classic". Restart the iPhone and say "What's for dinner in OpenSlate". If it works now, it is cause A. Go back the same way. Until then Siri AI, with its knowledge of personal content, is off, and the Siri app takes no new questions. Apple describes this choice for the device of a child [49]; the path for one's own iPhone is from another site [50].
3. Say to the iPhone "Run Pantry time" (the shortcut of section 5.7). If Siri asks "What should I add?", there is a way by voice.
4. Ask the HomePod "What's on my calendar today?". A connection sentence here means that the link between the HomePod and the iPhone is at fault, not OpenSlate. If the calendar is read out, say to the HomePod "Run Pantry time".

**The trial of groceries in one sentence (section 5.8)**

Needed: a build with `OPENSLATE_SIRI_SCHEMAS=1` on an iPhone with iOS 27 on which Siri AI is on. Open OpenSlate once after the installation.

1. First without Siri: in the Shortcuts app make a shortcut with the OpenSlate action "Add a Grocery Item", enter "test" as the title and run it. "Test" is on the grocery list. If not, our part is at fault, and the sentences make no sense yet.
2. Say "Add milk to my groceries in OpenSlate". Milk is on the list once.
3. Say "Add eggs and bread to my grocery list in OpenSlate". Both are on the list, as two items.
4. Say "Add butter in OpenSlate". Butter is on the grocery list, although no list was named.
5. Say "Remind me to buy tea tomorrow at five in OpenSlate". Nothing is added, and Siri says or shows that OpenSlate can only add a name.
6. Say "Add nails to my hardware list in OpenSlate". Siri does not find the list. If nails are on the grocery list, Siri handed over no list: write that down.
7. The control, without the app name: say "Remind me to call the dentist". It must be in Apple's Reminders app and **not** on the grocery list. If it is on the grocery list, delete it there, because the other devices of the household get it too. Then stop the trial: install a build without the flag, and report it. The next version must then refuse when Siri names no list (5.8).

What Siri may say, and what it means:

| Siri | Meaning |
|---|---|
| "Do you want to add milk to your Groceries list in OpenSlate?", with Add and Cancel | This question is Apple's and not ours [61]. It means that the trial is used and the list was found. Say or tap "Add". When Siri asks it is not known |
| The same with "to your list" | The trial is used, and Siri handed over no list. "Add" puts the item on the groceries. In step 7 it means that the control has failed: tap "Cancel" |
| "What should I add?" | The old phrase or the personal shortcut answered, and not the trial. Say "cancel", and count the sentence as not passed |

After each sentence, look into Apple's Reminders app too. An item there means that Siri used Reminders. Write down the words of Siri and the app that it shows.

**For events, today and dinner (S7)**

On an iPhone with iOS 27 these steps make sense only when the phrases work (section 5.7). Do the steps on the iPhone, and steps 1, 2, 4 and 6 on the wall iPad too. "Siri says" is what you should hear.

1. Say "Hey Siri, add an event in OpenSlate". Siri asks "What and when?". Say "Dentist tomorrow at three". Siri reads the event with its day and time and asks "Shall I add it?". Say "Yes". Siri says "Added.". Look into the calendar: the event is there once.
2. The same with "Test tomorrow at four", and say "No". Siri says "OK, I didn't add it." or just stops. Open OpenSlate: there is no event and no card.
3. Say only "Dentist" after "What and when?". Siri asks for the day. Answer "Friday at ten", then "Yes".
4. On iOS 26 or later: the same again, and say "Change it". OpenSlate opens the form with the event. Change the time and save. The event is there once, with the new time. On an older system Siri offers only yes and no.
5. Lock the iPhone and wait 15 seconds. Say "What's on today in OpenSlate" and "What's for dinner in OpenSlate". Siri says "Please unlock your device for that." both times. Then turn on Settings, Tasks & meals, Siri, "Say calendar and meals out loud". If a PIN is set, the app asks for it. Lock the iPhone, wait 15 seconds, and ask again: now both are answered. Turn it off again if you do not want it.
6. On the wall iPad, with OpenSlate on the screen and the setting off: ask both questions. Both are answered. Compare the first answer with the Today screen, on a day with an event from a calendar of the iPad. Then close OpenSlate in the app switcher and ask once more.
7. Ask a HomePod both questions while your iPhone is locked, with the setting off and then on. Also add an event there, and answer "Yes".
8. Say "Add an event in OpenSlate" with the iPhone locked. It is read back and added after "Yes", also with the setting off.

**For events with Alexa (#554, section 10.4)**

1. Add the Google, iCloud or Outlook account of the family to the Settings app of each device, if it is not there.
2. In OpenSlate: Settings, Calendars & weather, Alexa. Choose the calendar. Do this on the wall iPad and on each iPhone.
3. In the Alexa app: More, Settings, Calendar (it may be under Preferences). Add the same account and choose the same calendar. For iCloud, first make an app-specific password in your Apple Account.
4. Add an event in OpenSlate for today. Ask "Alexa, what's on my calendar today?". The event is named.
5. Say "Alexa, add test to my calendar for tomorrow at 4 PM". Open OpenSlate on the wall iPad. The event is there. Write down how long it took.
6. Say "Alexa, delete test". Write down whether Alexa asks first. Then do the same with two events of that name on different days.
7. To stop, choose OpenSlate in step 2 and remove the account in the Alexa app.

**For groceries, dinner and chores with Alexa (#554, section 10.5)**

These steps are the owner's alone: accounts, terms and settings of the server. The expected cost is $0 a month.

1. **Merge the pull request.** Vercel then puts the new version of the web app online by itself. Nothing is active yet.
2. **Supabase.** Open the SQL editor of the project, paste `supabase/migrations/00046_alexa.sql` and run it.
3. **Amazon developer account.** Sign in at https://developer.amazon.com with **the same Amazon account as the Echos**, and accept the terms if they are new. A skill in development works only on Echos of that account.
4. **The skill.** In the Alexa developer console choose Create Skill. Name: Family Slate. Language: English (US), or the language that the Echos are set to if it is another English one. Then the model "Custom", the hosting "Provision your own", and the template "Start from Scratch".
5. **What it understands.** In the skill open Interaction Model, JSON Editor. Replace everything with `apps/web/alexa/interaction-model.en-US.json`, save, and build the model.
6. **Where it goes.** Open Endpoint, choose HTTPS, and enter `https://YOUR-APP.vercel.app/api/alexa/skill` as the default region. For the certificate choose the entry about a sub-domain with a wildcard certificate. For a domain of your own choose the one about a trusted certificate authority. Save, and copy the skill id (`amzn1.ask.skill...`) from the same page.
7. **Vercel.** In the settings of the project, under Environment Variables, add `ALEXA_SKILL_ID` with that id, for Production only. `ENCRYPTION_KEY` has to be there already. Redeploy the last production deployment.
8. **Allow testing.** In the console open Test and choose Development. Type "ask family slate for a code". A code comes back. If not, look at the answer in JSON on that page, and at the logs of the project in Vercel, where only the reason is written.
9. **The app.** Add the line `EXPO_PUBLIC_ALEXA_SERVER_URL=https://YOUR-APP.vercel.app` to `apps/mobile/.env` on the Mac, once, and install the new build on the iPad on the wall. The other devices need the build only for the pages, not for Alexa.
10. **Connect.** Say to an Echo "Alexa, ask family slate for a code". On the iPad open More, Calendars & weather, Alexa, type the code and tap Connect Alexa.
11. **Try it**, with OpenSlate open on the iPad: "Alexa, ask family slate to add milk and eggs" (on the list within half a minute), "what's on the grocery list", "what's for dinner tomorrow", "what chores are left", "to mark ... as done". Look at the chore and the stars.
12. **Try it with the iPad off:** wait five minutes, add something, and hear that it was saved. Turn the iPad on: it is on the list, once.
13. **Shorter sentences.** In the Alexa app a routine can turn a sentence of your own, such as "what's for dinner", into "ask family slate what's for dinner" (a custom action).

If an Echo says that it does not know family slate: check that it is on the same Amazon account and that its language is the one of the skill. In the Alexa app, the skill is under your own skills, in the part for development, where it can be enabled.

To stop, tap Turn off Alexa on that page. To remove everything, delete the skill in the console and `ALEXA_SKILL_ID` in Vercel.

**For the bridge with Google:** add the Google account in the iOS settings, turn the calendar on in OpenSlate, choose it as the default calendar in Google Home.

## 14. Risks

| Risk | What we do |
|---|---|
| React Native cannot start without a scene, or only slowly on the 6th generation iPad | S1 comes first. Way B remains: "saved", and questions open the app |
| Two questions for each grocery item are too slow for daily use | Several items in one answer; an own shortcut with a short name; S10 directly after S5; Apple Reminders as a reserve |
| Siri chooses Apple's own Reminders or Calendar | The app name in the sentence; the page Settings, Siri shows sentences that were tried |
| Siri does not answer during Guided Access | To be measured. HomePod or iPhone instead |
| Somebody in the room hears private matters | The setting of section 6, off by default on personal devices |
| Apple changes Siri AI with each version | Only the thin Swift files depend on it. The command layer and the fixed phrases stay |
| An Expo upgrade changes the start of the app | The start is in one function with a test of the generated project |

## 15. Open decisions for the owner

The recommended answer is used unless the owner says otherwise.

1. **May Siri say your calendar and dinner out loud when the phone is locked, also on a HomePod?** Built as recommended (S7, section 5.6): no, not by default. Anybody nearby could ask. You can turn it on for each device. Groceries always work.
2. **May OpenSlate send a spoken item to your other devices right away, although the app is closed?** Decided: yes (S6, section 5.5). Otherwise the wall iPad shows it only after you have opened OpenSlate on the phone. It is one short contact with your own iCloud after each spoken change. The privacy policy says so.
3. **May the names of your lists and events be put into the search of the iPhone, so that the new Siri finds "the dentist" by itself?** Recommended: yes for list names, and for events only if you turn it on. The names stay on the device, but they can then also appear in the search of the phone. Still open: the trial for groceries is built without it (5.8).
4. **Shall OpenSlate get a small server, so that Alexa can also add groceries and say what is for dinner?** (#554) Decided on 2026-12-31: yes, for groceries, dinner and chores. Each family that wants it runs the server itself, with a skill of its own that is never published (10.5).

## 16. Sources

All read on 2026-12-29, unless noted.

| No. | Source |
|---|---|
| 1 | Apple, WWDC22, Implement App Shortcuts with App Intents: https://developer.apple.com/videos/play/wwdc2022/10170/ |
| 2 | Apple, AppShortcutsProvider: https://developer.apple.com/documentation/appintents/appshortcutsprovider |
| 3 | Apple, WWDC23, Spotlight your app with App Shortcuts (limits, HomePod): https://developer.apple.com/videos/play/wwdc2023/10102/ |
| 4 | Apple, calendar domain: https://developer.apple.com/documentation/appintents/app-schema-domain-calendar |
| 5 | Apple, reminders domain: https://developer.apple.com/documentation/appintents/app-schema-domain-reminders |
| 6 | Apple, WWDC26, sessions 240, 343 and 344: https://developer.apple.com/videos/play/wwdc2026/343/ , https://developer.apple.com/videos/play/wwdc2026/344/ , https://developer.apple.com/videos/play/wwdc2026/240/ |
| 7 | Apple, Siri AI devices, regions and languages: https://support.apple.com/en-us/127893 , https://support.apple.com/en-us/121115 |
| 8 | Apple, voice recognition and Personal Requests on HomePod: https://support.apple.com/en-us/108397 , https://support.apple.com/guide/homepod/access-personal-content-and-requests-apde0a4edb55/homepod |
| 9 | Apple, HomePod software and Siri AI: https://support.apple.com/en-us/108045 , https://www.apple.com/uk/newsroom/2026/12/apple-expands-siri-ai-to-be-even-more-helpful-with-27-3-software-updates/ |
| 10 | Google, Gemini for Home: https://support.google.com/googlenest/answer/16618650 , release notes: https://support.google.com/googlehome/answer/15962877 |
| 11 | Google, end of Conversational Actions and App Actions: https://developers.google.com/assistant/ca-sunset |
| 12 | Amazon, Link Calendars to Alexa: https://www.amazon.com/gp/help/customer/display.html?nodeId=G66R7GDSL86KNFUN |
| 13 | Amazon, deprecated features: https://developer.amazon.com/en-US/docs/alexa/ask-overviews/deprecated-features.html |
| 14 | Home Assistant, to-do lists: https://www.home-assistant.io/integrations/todo/ , shopping list: https://www.home-assistant.io/integrations/shopping_list/ |
| 15 | Home Assistant, webhooks: https://www.home-assistant.io/integrations/webhook/ |
| 16 | Home Assistant, Google Home: https://www.home-assistant.io/integrations/google_assistant/ |
| 17 | Connectivity Standards Alliance, Matter: https://csa-iot.org/all-solutions/matter/ |
| 18 | SQLite, How to corrupt a database file, section 2.3: https://www.sqlite.org/howtocorrupt.html |
| 19 | Apple, TN2408: https://developer.apple.com/library/archive/technotes/tn2408/_index.html |
| 20 | Apple, Encrypting your app's files: https://developer.apple.com/documentation/uikit/encrypting-your-app-s-files |
| 21 | Apple, WWDC22, Dive into App Intents: https://developer.apple.com/videos/play/wwdc2022/10032/ |
| 22 | Apple, WWDC26, session 345 (30 seconds, longer intents): https://developer.apple.com/videos/play/wwdc2026/345/ , https://developer.apple.com/documentation/appintents/longrunningintent |
| 23 | Apple, authentication policy: https://developer.apple.com/documentation/appintents/appintent/authenticationpolicy |
| 24 | Apple, Siri entitlement: https://developer.apple.com/documentation/xcode/configuring-siri-support |
| 25 | Apple, supported capabilities: https://developer.apple.com/help/account/reference/supported-capabilities-ios/ |
| 26 | Apple, App Review Guidelines, 2.5.11: https://developer.apple.com/app-store/review/guidelines/ |
| 27 | Expo, App Intents: https://docs.expo.dev/versions/latest/sdk/app-intents/ , https://expo.dev/blog/introducing-expo-app-intents |
| 28 | Apple, isProtectedDataAvailable: https://developer.apple.com/documentation/uikit/uiapplication/isprotecteddataavailable |
| 29 | Apple, isVoiceOnly: https://developer.apple.com/documentation/appintents/intentsystemcontext/isvoiceonly |
| 30 | Google, calendar on speakers and displays: https://support.google.com/googlehome/answer/7029002 |
| 31 | Google, Keep API: https://developers.google.com/workspace/keep/api/guides |
| 32 | Amazon, host a custom skill as a web service: https://developer.amazon.com/en-US/docs/alexa/custom-skills/host-a-custom-skill-as-a-web-service.html |
| 33 | Amazon, test your skill: https://developer.amazon.com/en-US/docs/alexa/devconsole/test-your-skill.html |
| 34 | Amazon, Alexa+ add-ons: https://developer.amazon.com/docs/alexaplus/add-ons/overview.html |
| 35 | Apple, CloudKit Web Services: https://developer.apple.com/library/archive/documentation/DataManagement/Conceptual/CloudKitWebServicesReference/SettingUpWebServices.html |
| 36 | Apple, IntentDialog: https://developer.apple.com/documentation/appintents/intentdialog |
| 37 | Apple, How Siri works with multiple devices: https://support.apple.com/en-us/105077 |
| 38 | Apple, Specifying synonyms for your app name: https://developer.apple.com/documentation/sirikit/specifying-synonyms-for-your-app-name |
| 39 | Apple, Apple Intelligence and Siri AI: https://developer.apple.com/documentation/appintents/apple-intelligence-and-siri-ai |
| 40 | Apple, Bringing custom actions and content to Siri: https://developer.apple.com/documentation/appintents/bringing-custom-actions-and-content-to-siri |
| 41 | Apple Developer Forums, answer of an Apple engineer: https://developer.apple.com/forums/thread/832165 |
| 42 | Apple Developer Forums, a developer's report: https://developer.apple.com/forums/thread/847230 |
| 43 | Apple, App Shortcuts: https://developer.apple.com/documentation/appintents/app-shortcuts |
| 44 | Apple Developer Forums, reports of two developers: https://developer.apple.com/forums/thread/862020 , https://developer.apple.com/forums/thread/862717 |
| 45 | Apple, Shortcuts User Guide, run shortcuts with Siri: https://support.apple.com/guide/shortcuts/apd07c25bb38/ios |
| 46 | Apple Developer Forums, a developer's report: https://developer.apple.com/forums/thread/849678 |
| 47 | Apple, Shortcuts User Guide, create a shortcut and find actions: https://support.apple.com/guide/shortcuts/apd84c576f8c/ios , https://support.apple.com/guide/shortcuts/apdc33e4f4da/ios |
| 48 | Apple, Siri AI Developer Preview: https://developer.apple.com/documentation/appintents/siri-ai-developer-preview |
| 49 | Apple, Child Safety guide, Siri: https://support.apple.com/guide/child-safety/k4n88xwnliel/web |
| 50 | iDownloadBlog, Siri Classic: https://www.idownloadblog.com/2026/08/14/use-siri-classic/ |
| 51 | Amazon, Add, Delete, or Update Calendar Events with Alexa: https://www.amazon.com/gp/help/customer/display.html?nodeId=GB9FQTF83WBSTQFE |
| 52 | Amazon, Alexa+ add-ons, development stages (private preview): https://developer.amazon.com/docs/alexaplus/add-ons/alexa-plus-add-on-development-stages.html |
| 53 | Amazon, Alexa+ add-ons, approval and response time: https://developer.amazon.com/docs/alexaplus/add-ons/build-an-alexa-add-on-with-your-coding-assistant |
| 54 | Amazon, progressive response (eight seconds): https://developer.amazon.com/en-GB/docs/alexa/custom-skills/send-the-user-a-progressive-response.html |
| 55 | Amazon, skill beta testing: https://developer.amazon.com/en-GB/docs/alexa/custom-skills/skills-beta-testing-for-alexa-skills.html |
| 56 | AWS, Lambda pricing: https://aws.amazon.com/lambda/pricing/ |
| 57 | Supabase, pricing: https://supabase.com/pricing |
| 58 | Amazon, Can't Link Calendars to Alexa (an app-specific password for iCloud): https://digprjsurvey.amazon.com/csad/help/node/GXBBP44RG7PJMFLV |
| 59 | Apple, HomePod User Guide, add and manage profiles: https://support.apple.com/guide/homepod/add-and-manage-profiles-r245688v9hlx/homepod |
| 60 | Apple, the reminders domain and its schema for a new reminder: https://developer.apple.com/documentation/appintents/app-schema-domain-reminders , https://developer.apple.com/documentation/appintents/appschema/remindersintent/createreminder |
| 61 | Xcode 27.1 (27A9275) and 27.2 (27B52) on our Mac: the interface file of AppIntents, the schema definitions in `AppIntentSchemas.framework`, and the errors of `appintentsmetadataprocessor` for an incomplete intent |
| 62 | Apple Developer Forums, lists that name the reports of two developers; the answers could not be read: https://developer.apple.com/forums/tags/siri-and-voice?page=3 , https://developer.apple.com/forums/tags/app-intents?page=4 |
| 63 | Vercel, fair use guidelines with the amounts of the Hobby plan: https://vercel.com/docs/limits/fair-use-guidelines |
| 64 | Amazon, slot types (AMAZON.SearchQuery and its rules): https://developer.amazon.com/en-GB/docs/alexa/custom-skills/slot-type-reference.html |
| 65 | Amazon, choose the invocation name for a custom skill: https://developer.amazon.com/en-GB/docs/alexa/custom-skills/choose-the-invocation-name-for-a-custom-skill.html |

Sources 38 to 50 were read on 2026-12-30, 51 to 58 and 63 to 65 on 2026-12-31, and 59 to 62 on 2027-01-01. The page of source 12 could not be opened again on that day; a stored copy of 2026-10-22 has Preferences between Settings and Calendar. The other steps in the Alexa app are from another site and not from Amazon: https://calendarbridge.com/blog/how-to-sync-calendars-with-amazon-alexa/ (updated 2026-07-24).

### Not found, or not certain

| Question | State |
|---|---|
| Does Siri answer during a Guided Access session? | Not found on Apple's page about Guided Access (https://support.apple.com/en-us/111795). Owner test |
| Does "Hey Siri" work hands-free on a 6th generation iPad, and only while it is charging? | Not found. Owner test |
| Can Siri AI on HomePod mini 2 run the schema intents of other apps? | Not found |
| Does the app learn that a request came from a HomePod? | No interface was found |
| Does the wake-up of a closed app work after it was swiped away? | Not found. S1 measures it |
| Does our build need no new profile for App Intents in the main app? | Concluded from [24], not stated word for word. S1 proves it |
| Do fixed phrases work without internet on both devices? | Not found. Owner test |
| Does Siri AI run App Shortcuts on iOS 27.3.1? | Not in our tries. No statement of Apple about this version was found (5.7) |
| Does Siri AI use our `createReminder` for a sentence with "OpenSlate" in it, and does it say the sentence of an error? | Owner test (section 13) |
| Do the phrases work on the wall iPad with iPadOS 17? | Not tried |
| Can events be changed by voice on Google speakers? | Google's pages disagree ([10] and [30]) |
| Does Alexa+ send the sentences of a skill in development in the same way as the older Alexa? | Not found. Owner test (section 13) |
| Are Alexa+ add-ons open to everybody? | No. A private preview with an approval by Amazon [52][53] |
| Does Alexa ask before it deletes an event, and which one is meant when two match? | Not found. Owner test (section 13) |
| How soon does an event from Alexa show in OpenSlate? | Not found. It depends on how often iOS fetches the account. Owner test |
| Can encrypted CloudKit fields be read through the web services? | Not found |
| Does an interface for Google Tasks reach the shopping list of the speaker? | Not checked |
