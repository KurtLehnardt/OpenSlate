# Apple Watch app: decision document and build plan

Issue: #602. Status: design for review. No code yet. The owner answered the questions of section 13 on 2026-12-31, and their answers are worked into this text: a confirmation before ticking a chore for somebody else (section 4.1), the watch waking the iPhone for news (5.2, step A7), and a 2020 Apple Watch SE for the tests (9.2). The build starts when this document is merged.

Paths are relative to `apps/mobile/` unless they start with `docs/` or `scripts/`. Statements about our own code were read at commit `f782746`. Outside facts were read on 2026-12-31 in the sources of section 15; a number in square brackets points to a source. "Not found" means that no official statement was found. "To be measured" means that only a real iPhone and a real Apple Watch can answer it. Names in the examples are invented.

## 1. The decision in short

1. The watch app is **native Swift and SwiftUI**, in a watchOS target of its own, added by our own config plugin behind a build flag `OPENSLATE_WATCH=1` that is off by default. Without the flag the project, its entitlements and its Info.plist are the same byte for byte.
2. **The iPhone sends the watch a snapshot** with WatchConnectivity. The snapshot is built in TypeScript, from the same code that builds the Home Screen widget's file (#253). The watch only reads it. It never opens our database and never talks to iCloud.
3. **A tick goes back as a command.** The watch sends it with `transferUserInfo`, which is queued on the watch and delivered in order, also after hours without a connection [2]. On the iPhone it goes into the command queue that Siri already uses (docs/specs/smart-home.md 4.2), and the command layer applies it with its usual rules. Then household sync carries it to the wall iPad, as after a Siri command.
4. **Two new commands:** `chore.done` and `list.check`. Each one sets a state and never toggles one, so a command that arrives twice changes nothing the second time. A chore is credited once per person and household day, by the rule the app and sync already use.
5. **The watch belongs to one person:** the profile chosen on its iPhone. That person can tick their own chores. Ticking a chore for somebody else works only where the app on the iPhone would allow it without the PIN, and the watch asks once "This chore is for Leo. Are you sure?", then not again for an hour, or never again if the person chooses so. The watch cannot ask for the PIN, so where a PIN is set such a row can be read and not ticked.
6. **The watch says how old its data is**, with the same words as the widgets, and marks every tick that the iPhone has not confirmed yet.
7. **Privacy:** the complication shows the time of the next event and hides its title with the wrist down and on a locked watch. Nothing leaves the user's own devices. No server of ours and no new third party is involved.
8. **The first build step shows no family data.** It proves the targets, the signing and the connection between the two devices, as W1 did for the widgets.

## 2. How data gets to the watch

### 2.1 The ways that were compared

An App Group is shared between apps on one device, not between an iPhone and its watch, so the widget's file cannot be read on the watch.

| Way | Verdict |
|---|---|
| **WatchConnectivity from the iPhone, with a snapshot built in TypeScript** | Chosen. Apple made it for this: "transfer data between a watchOS app and its companion iOS app", also without an internet connection [1]. It needs no iCloud and no household sync, so it also works for a family that keeps everything on one iPhone. All rules stay in TypeScript, as for the widgets |
| The watch reads the household's CloudKit data itself | Rejected. The household zone holds each row as encrypted JSON, with the sync engine's stamps, folds and quarantine rules (docs/specs/household-sync.md 4.1, 8). The watch would need a second sync engine and a second copy of the rules for repeating events, chores and days, in Swift. It would also only work with sync on. A family without sync would get nothing |
| The watch reads the widget's file through the iPhone | Not possible. The App Group container exists only on the iPhone |
| A server that both read | Ruled out by the issue and by `lib/no-cloud-code.test.ts` |

What the choice costs: the watch only learns what its iPhone knows. Section 5 says what that means.

### 2.2 The watch snapshot

A new builder, `lib/watch/snapshot.ts`, calls the widget builder (`buildSnapshot` in `lib/widgets/snapshot.ts`) for the events and adds what only the watch needs. One shape, plain JSON, with a version number:

```json
{
  "version": 1,
  "builtAt": 1810237200,
  "until": 1810785600,
  "household": "h1",
  "me": { "member": "m1", "name": "Mia" },
  "agenda": { "events": [], "states": [] },
  "chores": [
    { "day": "2027-05-13", "from": 1810180800, "note": "As of 3:40 PM",
      "people": [
        { "member": "m1", "name": "Mia", "mark": "M", "color": "#2E7D32", "tick": "free",
          "rows": [ { "task": "t1", "title": "Feed the cat", "done": false, "stars": 1,
                      "say": "Feed the cat, not done" } ] }
      ] }
  ],
  "groceries": { "list": "l1", "name": "Groceries", "note": "As of 3:40 PM",
    "rows": [ { "item": "i1", "text": "Milk", "checked": false, "section": null } ] },
  "applied": ["5c1d…"]
}
```

- **`agenda`** is the `events` and `states` part of the widget snapshot, unchanged: the same states for the next seven days, the same lines, the same words. The watch shows the state for now, as the widget does (docs/specs/widgets.md 2.3).
- **`chores`** has today and the next day, so that a watch that hears nothing over midnight still shows the new day's list. It comes from the same functions as the chores of the Today screen and the widget (`choreRows`, `taskDay`). Unlike the widget, it holds **the titles of the chores**, because the watch app lets a person tick them. `tick` is `free` or `none` and is decided for each person by the rules of section 4.
- **`groceries`** is the list that Siri uses: the one chosen in the meal plan settings, else the default shopping list, else the first shopping list (`resolveTargetListId`, as in `lib/commands/groceries.ts`). It holds the open items in the app's order, with the section headings, and the items checked today, so that a mistake can be taken back. At most 200 rows. Text is cut at 80 characters, never inside an emoji or a letter with its marks.
- **`me`** is the profile chosen on the iPhone ("who am I", per device). Null when nobody is chosen; section 4 says what the watch does then.
- **`applied`** holds the ids of the last 50 watch commands that the iPhone has handled. The watch takes a waiting tick away when its id is here (section 3.5).
- **Left out on purpose:** places, notes, attendees, the stars balance, rewards, pictures of people, other lists, meals (dinner shows only if it is an event of the calendar), and every other person's data of a device setting.
- **Size:** at most 64 KB, as the widget file. When a household has more, the agenda part is shortened by whole days first, as in the widget builder, then the grocery rows, then the chores of the next day.

### 2.3 Sending it

- The iPhone sends the snapshot with `updateApplicationContext`. It "replaces the previous dictionary", and the system delivers it "with the goal of having the data ready to use by the time the counterpart wakes up" [3]. That fits a snapshot: only the newest one matters. The JSON travels as one string value.
- On the watch, the system starts the app in the background to take it (`WKWatchConnectivityRefreshBackgroundTask`, in SwiftUI the matching background task) [5]. The app writes it as a file into the watch's own App Group, so that the complication can read it, and reloads the complication's timeline.
- **When the iPhone sends:** at the same moments at which the widget writer writes (docs/specs/widgets.md 4.1): start, return to the foreground, a change, midnight and `changesAt`, after a Siri command, after a watch command, and when a backup, restore, erase or join has ended. The watch writer is a second consumer of the widget writer's run. It does not read the calendars again. If only the time of writing differs, nothing is sent.
- **A build with the watch and without widgets** builds the same snapshot. The widget writer's run then has one consumer, the watch.
- **The size limit of the application context** was not found in Apple's documents. To be measured in A2. If 64 KB does not pass, the snapshot goes with `transferFile`, and the watch keeps only the newest file.

### 2.4 Versions, and what happens when something is wrong

App and watch app are installed together, but the watch can install an update later than the iPhone.

| The watch finds | It shows |
|---|---|
| A good snapshot, now before `until` | The state for now |
| A good snapshot, now after `until` | "Open OpenSlate on your iPhone to update" |
| No snapshot yet, or a household that was erased | "Open OpenSlate on your iPhone" |
| Another `version` | The same as without a snapshot. The watch app of the other version reads exactly one number, as the widget does |
| A snapshot of another household (after a join or a restore on the iPhone) | It drops the old one and takes the new one. Waiting ticks of the old household are dropped too, and the watch says so once |

### 2.5 Erase, leaving, restore

- **Erase all data** on the iPhone sends an empty context with the erase mark. The watch deletes its file and its waiting ticks. When the watch is out of reach, this happens when it is next connected; Erase all data says so in one line.
- **Restore and join** send a new snapshot. Ticks that the watch made before for the old household carry the old household's id, so the iPhone sets them aside and the watch drops them (2.4).
- **Leaving a household or turning sync off** keeps the data on the iPhone, so the watch keeps showing it.
- **Deleting the watch app** deletes its container on the watch. What happens to the watch app when only the iPhone app is deleted is to be measured.

## 3. How a tick gets back

### 3.1 The path of one tick

1. A person taps a chore or a grocery item. For a chore of somebody else, the watch may first ask (4.1). Then it shows it as ticked at once, with a small waiting mark, and gives a short haptic.
2. **Undo:** for 8 seconds the tick stays on the watch with an Undo button, as the Undo toast in the app (`COMPLETION_UNDO_MS`, 15 seconds with VoiceOver on). Undo then takes it back without anything being sent.
3. After that the watch builds a **command envelope**, as the Siri intents do: version, a new random id, the command, the time it was made, the time zone, `source: 'watch'`, and the household id of the snapshot it was made on. It keeps a copy in its own list of waiting ticks.
4. It sends the envelope with `transferUserInfo`. The system queues it on the watch and delivers the envelopes in order, and the transfer goes on while the app is suspended [2].
5. When the iPhone is reachable, the watch also sends a one-word `sendMessage`. From the watch this "wakes up the corresponding iOS app in the background and makes it reachable" [4]. Without it the envelope would wait until somebody opens OpenSlate on the iPhone [1].
6. On the iPhone, the native module takes the envelope and writes it into the command queue of `modules/openslate-commands` with the usual atomic write, then starts the JavaScript host if it is not running (docs/specs/smart-home.md 4.3).
7. The command layer runs it: understand, find, decide, the rules of section 4, write, and the note in `commands.applied`, in one transaction.
8. One sync run follows, as after a Siri command (docs/specs/smart-home.md 5.5), and the snapshot is sent again with the id in `applied`. A refusal goes back to the watch with `transferUserInfo`, with its sentence.

### 3.2 The two new commands

| Command | Values | What it does |
|---|---|---|
| `chore.done` | `task`, `member`, `day` (the household day the watch showed) | Records the chore as done for that member on that day, with `completed_at` set to when the person tapped, and `completed_by` set to the watch's person. Uses `insertCompletion` with `onceSinceIso` set to the start of that day, so it is one row per chore, member and day, done or skipped |
| `list.check` | `item`, `checked` (true or false), `was` (the state the watch showed) | Sets the item to `checked` only if it is still in the state `was`. If it is already in the state wanted, it is done. If somebody changed it the other way since, nothing is written and the watch is told |

- Both are added to `COMMAND_KINDS` in `lib/commands/types.ts` and get handlers in `lib/commands/`. Siri can use them later; that is not part of this issue.
- **Kept in the queue.** Today a change is never kept in the queue (docs/specs/smart-home.md 5.1). These two are kept, because a tick is something the person already saw done on their wrist, and dropping it would be a quiet loss. It is safe to keep them: each one sets a state, says which state it saw, and is applied at most once. A tick older than 7 days is not applied silently, as an add of Siri: the app shows it and asks.
- **The day.** A chore ticked at 11:50 PM and delivered the next morning counts for the day on which it was tapped, in the household's time zone. A chore that is no longer due that day for that person (`targetDay`) is refused with a sentence.
- **Untick.** A grocery item can be unticked on the watch with `list.check`. A chore cannot be unticked after its 8 seconds, as in the app, where only the Undo toast takes a completion back (`undoCompletionAccess`).
- **Skip** is not offered on the watch. On a personal device a skip for somebody else needs the PIN in every case.

### 3.3 Exactly once, and never twice

| What happens | Result |
|---|---|
| The same envelope arrives twice (a retry of the system) | `commands.applied` has its id. Nothing is written |
| The app is ended after the write and before the queue file is deleted | The next run finds the id and only deletes the file (docs/specs/smart-home.md 4.4) |
| The chore was ticked on the wall iPad, and then on the watch for the same person and day | `onceSinceIso` finds the row. Nothing is written. The answer is "done" |
| Both happened while the iPhone and the iPad could not see each other | Sync folds the two rows into one, a `done` before a skip, then the smaller id (docs/specs/household-sync.md 8.5). The stars count once |
| An item was checked on the iPad, then unchecked by a watch that still showed it open | Not possible: the watch sends `was: false, checked: true` for a check. An uncheck sends `was: true` and is only applied to an item that is still checked |
| An item was deleted meanwhile | Nothing is written. The watch drops the row with the next snapshot |
| The chore or the member was deleted meanwhile | Refused with a sentence. The watch drops the waiting tick |

### 3.4 When the iPhone cannot be reached

- The watch keeps its waiting ticks in its own container until the iPhone has answered, and the system keeps the transfers queued [2]. Whether the queue survives a restart of the watch is to be measured. The watch's own list covers that case: after a restart it sends again what is still waiting, and the iPhone's `commands.applied` stops a second write.
- In the shop with the iPhone in the car, the person ticks items as usual. They stay marked as waiting until the iPhone is back.
- A watch with its own mobile data or Wi-Fi may reach its iPhone through Apple's servers when the two are far apart. Apple's documents for WatchConnectivity do not say so. To be measured. Nothing in this design depends on it.
- A watch that is paired with a new iPhone, or unpaired, loses what was not delivered. Whether the system says so to the app was not found. The watch shows such ticks as not sent.

### 3.5 What the watch shows for a waiting tick

- **Waiting:** ticked, with the waiting mark. VoiceOver says "Feed the cat, done, waiting for iPhone".
- **Confirmed:** the snapshot lists the id in `applied`, and shows the new state. The mark goes away.
- **Refused:** the row goes back to its state, with the sentence from the iPhone for a few seconds, such as "Use your iPhone to tick this for Leo."
- **Too old:** after 7 days without an answer the watch says "Not sent yet. Open OpenSlate on your iPhone." The tick stays waiting. The iPhone will ask about it when it gets it (3.2).

## 4. Who gets the chore

The watch is a personal device. It pairs with one iPhone, and it belongs to the profile chosen on that iPhone (`me`). The rules are those of the app on that iPhone (`lib/device-mode.ts`, `lib/mark-done-for.ts`). The iPhone decides them again when the command runs, so a watch with old data can never do more than the iPhone allows.

| Situation on the iPhone | Own chores on the watch | Chores of others |
|---|---|---|
| A profile is chosen, no PIN is set | Can be ticked | Can be ticked. With no PIN, crediting another member is open, as in the app |
| A profile is chosen, a PIN is set | Can be ticked | Can be read, not ticked: "Tick for Leo on the iPhone" |
| The iPhone is set up as a shared family display | Can be ticked for each person, as on the wall (`completionAccess` gives `free`) | The same |
| No profile is chosen | Can be read, not ticked: "Choose who you are in OpenSlate on your iPhone" | The same |
| The PIN state cannot be read (iPhone locked, `hasPinOrUnknown`) | Can be ticked | Counts as "a PIN is set" |

- **The open unlock window** after a PIN entry on the iPhone does not count for the watch. A tick can arrive much later than the window, and a person who unlocked the iPhone for something else did not decide about a tick on a wrist.
- **"Anyone" chores** are credited to the watch's person, as when that person ticks one in the app.
- **A child with their own watch** is not part of this issue. Apple's Family Setup pairs a child's watch with a parent's iPhone; that would need its own design.

### 4.1 Asking before ticking for somebody else

The owner's answer of 2026-12-31: ticking for others is allowed where the table above allows it, but the watch asks first, so that a tap on the wrong row does not give somebody else the stars.

- **The question:** "This chore is for Leo. Are you sure?", with the person's name as the snapshot has it. Three buttons: **Tick for Leo**, **Cancel**, and **Don't ask again**, which ticks too. VoiceOver reads the question first.
- **For an hour:** after a yes the watch does not ask again for one hour, for any person. The hour is counted on the watch from the yes, and it ends early when the watch restarts or a snapshot of another household arrives. A clock that goes back ends it too.
- **Don't ask again:** the watch stops asking until the person turns the question on again in the watch app's settings page, under "Ask before ticking for others", which is on at first. It is kept on the watch only. It is not synced, not sent to the iPhone and not in a backup, as the other per-device settings (docs/specs/household-sync.md 10).
- **What it is not:** this question is a guard against a slip of the finger, not an access rule. It never stands in for the PIN. Where a PIN is set, the row still cannot be ticked from the watch, and the iPhone checks the rules of the table again when the command runs.
- **Own chores, "Anyone" chores and grocery items** are never asked about.
- **Undo** (3.1, step 2) still follows the tick, also after the question.

## 5. How fresh the data is

### 5.1 What reaches the watch, and when

| Change | When the watch shows it |
|---|---|
| Made in OpenSlate on its iPhone, or by Siri there | At once, when the watch is reachable, otherwise when it is next connected |
| Ticked on the watch | At once on the watch, with the waiting mark until the iPhone confirms |
| Made by the other parent or on the wall iPad | When OpenSlate runs on the iPhone and sync has brought it: while the app is open, after a Siri command, after a watch command. Otherwise only when somebody opens OpenSlate on the iPhone, as for the widgets (docs/specs/widgets.md 4.3) |
| Made in Apple's Calendar app | When OpenSlate is opened on the iPhone |

### 5.2 Asking the iPhone from the watch

The owner said yes to this on 2026-12-31. It is step A7, after the ticks work.

- **When:** the watch app comes to the screen, its snapshot is older than 15 minutes, and the iPhone is reachable. Then the watch sends one `sendMessage`, which wakes the iPhone app [4]. At most once in 15 minutes, counted on the watch, and never from the complication or a background task of the watch.
- **On the iPhone:** with Household sharing on, the app runs sync once through the same off-screen run as after Siri (docs/specs/smart-home.md 5.5): one run at a time, with the same time limit, without photos. Then it sends a new snapshot. With sharing off it only builds and sends the snapshot, so the device calendars and the app's own changes are fresh.
- **On the watch:** the page stays as it is while it waits, with its "As of" note. The new snapshot replaces it when it comes. Nothing says "loading", because the answer may never come.
- **Privacy:** this is a new background contact with iCloud. PRIVACY.md says today that household sharing contacts iCloud in the background only after a Siri command. The policy text changes in the A7 pull request (7.3). A watch command already wakes the iPhone and is followed by a sync run (3.1, step 8), which is the same promise as for Siri: once, after somebody added or ticked something.

### 5.3 Honest words

The words are those of the widgets (docs/specs/widgets.md 4.4), from `lib/today/words.ts` and `lib/widgets/words.ts`. Swift formats nothing.

- **Calendar:** nothing extra on the day the snapshot was built. From the next day on, "As of Tuesday". After `until`, "Open OpenSlate on your iPhone to update", without old events.
- **Chores and groceries:** always "As of 3:40 PM", because others tick on the wall. From the next day on, the chores of the new day as at its start, with "As of Tuesday".
- **A calendar could not be read:** "Some calendars could not be loaded", and never "Nothing planned today".
- **Waiting ticks:** the waiting mark (3.5). The note "As of" is about what came from the iPhone; a tick on the watch does not make it newer.

## 6. What the watch shows

### 6.1 The app

| Screen | Content | Actions |
|---|---|---|
| **Now** (first page) | The card of the widget's Next event (Next, Now, Tomorrow), then the rest of today: running, later, "+ 3 more", and the first events of the next day that has any when today is over | None in the first version. A tap on an event shows its time and title in full |
| **Chores** | The watch's person first, with "2 of 5" and a bar, then the others. A person opens to their chores of today | Tick (section 4) |
| **Groceries** | The list's name, its open items with the section headings, then "Checked today" | Tick and untick |

- The pages are a vertical `TabView`, as watchOS apps usually do. The app opens on the page that was last used.
- **Adding by dictation** is left for later, as the issue says. The command `grocery.add` already exists, so it is a small step after this issue.
- The **Smart Stack** shows the rectangular widget below.

### 6.2 The complication and the Smart Stack

WidgetKit complications, in a widget extension of the watch app [6]. One widget kind, "Next event":

| Family | Content |
|---|---|
| `accessoryCircular` | The start time of the next event, a ring for the part of it that has passed while it is on |
| `accessoryCorner` | The start time, the title as the curved label |
| `accessoryInline` | "4:30 PM Football" |
| `accessoryRectangular` (also the Smart Stack) | Label (Next, Now), title in two lines, time |

- The timeline is the `agenda.states` of the snapshot, at most 40 entries, as in docs/specs/widgets.md 4.2. The complication reads the file in the watch's App Group and never sends anything.
- **Rendering modes:** on a watch face the system draws the complication in `accented` or `vibrant` mode [9]. Nothing is said by colour alone. The event colour is a mark that may disappear.
- **A chores complication** ("2 of 5") is a later step. The issue asks for one complication.

## 7. Privacy

### 7.1 On the wrist and with the wrist down

- watchOS keeps an app's screen visible, dimmed, when the wrist is down (Always On), and sets `isLuminanceReduced` [8][10]. Anybody next to the person can see it.
- **The app:** with the wrist down it shows only the page's heading and the times, no titles, no names and no grocery items. It uses `isLuminanceReduced` for this, and `privacySensitive` on every title, name and item.
- **The complication:** titles are marked `privacySensitive`. Apple: "On Apple Watch, people can configure whether to show sensitive data during Always On" with Settings, Display & Brightness, Always On, Hide Sensitive Complications [7]. Because a watch face is seen far more often than a phone's Home Screen, the complication goes further by default: with the wrist down it shows the time of the next event and not its title, whatever that setting says. The title is shown with the wrist raised.
- **The Smart Stack** follows the same rule as the complication: the title with the wrist raised, the time only with the wrist down.

### 7.2 A locked watch

- A watch with a passcode locks when it is taken off the wrist. The snapshot file on the watch is written with `completeUntilFirstUserAuthentication`, as the widget file, because the complication may build its timeline while the watch is locked.
- Whether WidgetKit on watchOS hides a complication's sensitive content while the watch is locked, as it does on a locked iPhone with the Data Protection entitlement, was not found. To be measured in A2 with a test complication. Until it is measured, the complication treats the redaction reason `privacy` like a lowered wrist: time only.
- A watch **without a passcode** has no such protection, as a phone without one.

### 7.3 What the privacy policy must say

In `PRIVACY.md` and `docs/privacy-policy.md` (identical, a test checks it), in the pull request that first sends family data to the watch (A4):

- What is stored: "If your version has the Apple Watch app, your iPhone sends a small copy of the next seven days to your Apple Watch: event titles and times, the names of family members, today's chores with their titles, and your grocery list. It goes directly from your iPhone to your watch through Apple's connection between the two, and is kept on the watch only. Erase all data deletes it on the watch the next time the two are connected."
- What others may see: "The watch face can show the time of your next event. Titles are hidden while your wrist is down."
- Ticks: "When you tick a chore or an item on the watch, the watch sends it to your iPhone, which adds it like a tick in the app. Until then it waits on the watch."
- The sentence about the background: a tick on the watch wakes OpenSlate on the iPhone, and with Household sharing on the app then contacts your own iCloud once, as after Siri. From A7 on, also: opening the watch app wakes OpenSlate on the iPhone at most every 15 minutes, and with Household sharing on it then contacts your own iCloud once to fetch what changed.

`store/app-privacy.md` gets one row: nothing leaves the user's devices, so no new data type. `store/review-notes.md` says how to open the watch app.

### 7.4 Logs

No title, name, item or link in a log, in TypeScript, in the iPhone module or on the watch.

## 8. Accessibility

- **VoiceOver:** each row is one element and reads a finished `say` string from the snapshot, with the waiting state added by the watch from fixed words that a test compares with TypeScript. The bar, the mark and the colour are hidden from it.
- **Large text:** system text styles only. When text grows, a row grows, and the time is never cut.
- **Reduce Motion:** no animation of the tick other than the change of the mark. The haptic stays.
- **Colour is never alone:** progress is always also a number, and done is always also a check mark.
- **Tap targets** of at least the size watchOS uses for list rows.

## 9. Targets, signing and versions

### 9.1 What the plugin adds

`modules/openslate-watch/app.plugin.js`, built like the widgets' plugin (docs/specs/widgets.md 3.1), with its traps of the `xcode` package covered by tests. With `OPENSLATE_WATCH=1`:

1. A watchOS app target `OpenSlateWatch` (bundle identifier: the app's plus `.watchkitapp`), a single-target watch app with SwiftUI's app life cycle. Its Info.plist has `WKCompanionAppBundleIdentifier` set to the app's identifier [11].
2. A watchOS widget extension `OpenSlateWatchWidgets` (the watch app's identifier plus `.widgets`) inside the watch app [6][11].
3. The copy phase that embeds the watch app in the iOS app, and the target dependency, created by the plugin itself (docs/specs/widgets.md 3.1 lists why `addTargetDependency` does nothing alone).
4. An App Group on the watch for the watch app and its extension. It has the same name as the iPhone's, `group.` and the bundle identifier, which iOS and watchOS keep as two separate containers. A fork gets its own group without a setting.
5. The key `OpenSlateWatch` in the iPhone app's Info.plist. The native module activates `WCSession` only when it finds this key, so a build without the watch app makes no call at all.
6. The version and the build number of the app, written into both watch Info.plist files.

The module in the iPhone app (`modules/openslate-watch`, pod `OpenSlateWatchLink`) is a pod in every build, as the widgets' module. Without the key it reports `available: false`, and the app mounts nothing.

### 9.2 Oldest watchOS

**watchOS 10.0.** It has WidgetKit complications (watchOS 9) and `containerBackground` for the Smart Stack. The iPhone app itself stays at iOS 15.1; the watch app is only installed on a watch with watchOS 10 or later.

**The test watch** is the owner's 2020 Apple Watch SE (1st generation, model A2351). Apple lists it with "watchOS 7 to watchOS 10.6.1", paired with an iPhone with iOS 14 or later [13]. So:

- watchOS 10 is not only the oldest version but also the **newest** that the test watch can run. Everything in this design must work on watchOS 10. Anything from watchOS 11 or later only behind `#available`, and it cannot be tried on that watch. The first version needs none of it.
- The watch has to be updated to watchOS 10 before A2, if it runs an older version.
- The SE (1st generation) has **no Always On display** [8]. Its screen goes dark with the wrist down, so the dimmed state of 7.1 cannot be tried on it. A2 and A6 test the wrist-down rules in the simulator, and on a watch with Always On if one can be borrowed. The privacy rules stay as they are, because other people's watches have it.
- The owner's iPhone runs iOS 27. Apple's table puts no upper limit on the iOS that pairs with this watch [13], but that a watch with watchOS 10 pairs with an iPhone on iOS 27 was not found as a statement for that version. A2 begins with it.

### 9.3 What is created in the Apple developer account

| Entry | What |
|---|---|
| App ID `com.openslate.app.watchkitapp` | New, with App Groups |
| App ID `com.openslate.app.watchkitapp.widgets` | New, with App Groups |
| App Group for the watch | The same identifier as for the widgets, assigned to the two new App IDs |
| Development and store profiles for both | New |

- **No agent changes this account without the owner knowing.** The first device build with the flag can create these entries by itself with `-allowProvisioningUpdates`. The owner said yes to these entries on 2026-12-31 (question 1), so A2 may make them. The report of A2 lists what appeared in the account. Any entry beyond this table needs a new yes.
- **EAS:** the two targets go into `extra.eas.build.experimental.ios.appExtensions`, as the widget extension does. Whether EAS signs a watch app in a project without an `ios/` folder was not found in Expo's documents [12]. To be checked before A8; the device builds do not depend on it.
- **The EAS trap of docs/specs/widgets.md 3.3** applies here too: a capability that is on in the account and missing in a build's entitlements is turned off by the next `eas build`.

### 9.4 What else changes

| Place | Why |
|---|---|
| `app.config.ts` | Reads the flag. Only `0`, `1` and empty |
| `scripts/ios-device-install.sh`, `scripts/ios-install-checks.sh` | The iCloud check covers only the iPhone app's entitlements. New checks after the build: the watch app is embedded, it and its extension have the same App Group and no iCloud, no push and no network entitlement, all versions are the same. With the flag off: no watch app |
| `lib/no-cloud-code.test.ts` | A rule for the watch's Swift files: no network interface, no address, no CloudKit, no EventKit, no database |
| `lib/commands/` | The two commands of 3.2, with `source: 'watch'` |
| `modules/openslate-commands` | The queue takes envelopes from the watch module and keeps the two new kinds (3.2) |
| `lib/backup/erase-files.ts` | Erase sends the erase mark to the watch (2.5) |

## 10. Tests

| What | How | In CI |
|---|---|---|
| Watch snapshot builder | Plain TypeScript with invented households: the agenda part equals the widget builder's, chores equal the Today tile for the same data, the `tick` decision for every row of the table in section 4, size limits, only allowed fields | Yes |
| The two commands | The command layer's tests (`lib/commands/*.test.ts`): once per day, the day of the tap across midnight, `was` against every state, deleted task, item and member, another household, older than 7 days, every rule of section 4 | Yes |
| Exactly once | The queue and `commands.applied` with an envelope delivered twice, and a fold of two devices with the fake CloudKit of `lib/sync/testing` | Yes |
| Watch writer | Fake link and fake clock: nothing sent without a change, erase while a send waits, no household, no watch | Yes |
| Plugin | On the project template of the installed Expo: targets, phases, dependency, settings, entitlements, versions; run twice gives one of each; without the flag the project is the same byte for byte | Yes |
| Shared fixtures | `modules/openslate-watch/fixtures/*.json`, read by the TypeScript test and by a Swift test that prints what each screen and each complication family would show | The TypeScript half |
| The question before ticking for others | A Swift test of its state with a fake clock: asks the first time, not again within the hour, again after it, after a restart, after a clock that went back and after another household; never with Don't ask again until the setting is turned on | No, only on a Mac |
| Swift reader and views | `swiftc` and `xcrun swiftc -typecheck` against the watchOS SDK with target 10.0, as for the widgets | No, only on a Mac |

**Only devices can show:** the delivery of a context and of a tick with the iPhone app closed, suspended and ended; how long a tick waits with the iPhone in the next room, in the car, and off; whether the watch's queue survives a restart; the size limit of a context; the locked watch and the wrist down on a real face; memory of the complication; VoiceOver on the wrist.

## 11. Build steps

Every step is one pull request that can be installed. All stay behind the flag, which is off in the store build. Like the widgets, each step is reviewed before the next begins.

### A1. This design

- **Accepted when:** the owner has answered the questions of section 13 (done on 2026-12-31) and merged this document.

### A2. Targets, signing and the link

- **Does:** the plugin, the two targets, the iPhone module with `available`, `send` and the delegate, a watch app that shows the time of the last snapshot and nothing else, and a test complication with the same time. A button on the watch sends a test envelope that the iPhone only counts and answers.
- **Accepted when:** the plugin tests pass, and without the flag the project, the entitlements and the Info.plist are unchanged.
- **On devices, after the owner's yes:** the app installs over the old one and keeps its data; the watch app installs; the time moves when the iPhone app is opened; the test button is answered with the iPhone app closed; the size limit of the context is measured; the locked watch and the wrist down are checked with the test complication. The report lists what appeared in the Apple account.

### A3. The two commands

- **Does:** `chore.done` and `list.check` in the command layer, the rules of section 4, the queue rule of 3.2. Nothing calls them yet from a watch.
- **On a device:** nothing to see. Can be built before A2, as it is plain TypeScript.

### A4. The snapshot and the screens

- **Does:** `lib/watch/snapshot.ts`, the watch writer, the three screens reading real data, the privacy policy in both copies.
- **On devices:** the next event, today, chores and groceries match the iPhone; "As of" after a day without the iPhone app.

### A5. Ticking

- **Does:** ticks with Undo, the question before ticking for others (4.1) with its settings row, the watch's waiting list, `transferUserInfo`, the wake message, results and `applied`.
- **On devices:** a chore and an item ticked on the watch arrive on the iPhone and, with sharing on, on the wall iPad; also after an hour with the iPhone off; never twice when the same chore is ticked on the wall and on the watch while the two cannot see each other.

### A6. The complication

- **Does:** the "Next event" complication in all four families and the Smart Stack.
- **On devices:** every family on two watch faces, with the wrist down and up, locked and unlocked.

### A7. Asking the iPhone for news

- **Does:** section 5.2, with the privacy policy in both copies.
- **On devices:** a chore ticked on the wall iPad shows on the watch after the watch app is opened, with the iPhone locked in a pocket; opening it again within 15 minutes sends nothing.

### A8. Release

- **Does:** the flag in the production profile, the store texts, the review notes, README, `SUBMIT.md`.
- **Waits for:** the first store version with the Home Screen widgets (question 6). The watch app is not released before them.
- **By the owner:** the EAS build with sign-in to Apple.

### Later, each with its own issue

| Step | Content |
|---|---|
| Adding by dictation | `grocery.add` from the watch |
| A chores complication | "2 of 5" on the watch face |
| A child's watch | Family Setup, its own design |

### Going back

- **A step:** revert its pull request and install again. The watch only holds a copy, and the ticks that wait on it are sent again by a build that has the watch app.
- **Everything:** build without the flag. The watch app disappears with the next install of the iPhone app.

## 12. Risks

| Risk | What we do |
|---|---|
| **The watch targets break the build or the signing that works today** | Flag off by default, A2 without family data, checks on the signed app, a test that nothing changes without the flag |
| The iPhone app does not run the command when it is woken for a watch message, because starting React Native without a screen (docs/specs/smart-home.md 4.3) is only proven on simulators | A2 proves it with the test button before anything is built on it. If it fails, the tick waits in the queue and is applied when the app is opened, and the watch keeps its waiting mark until then |
| The family sees an old chore count on the watch and ticks a chore that is already done | The tick is applied once per day in any case (3.3). The "As of" note is always shown for chores. A7 makes the data fresher |
| A parent gives the stars to the wrong child with one tap | The question of 4.1, then Undo for 8 seconds |
| The test watch cannot show what newer watches do (Always On, newer watchOS) | Nothing newer than watchOS 10 in the first version; the wrist-down rules are tried in the simulator (9.2) |
| A tick is lost when a watch is unpaired | The watch shows it as not sent; nothing is shown as done that is not done |
| Swift and TypeScript drift apart | Shared fixtures, one version number, no rules in Swift |
| The complication shows a title on a locked watch | Time only for every privacy redaction until A2 has measured it |

## 13. The owner's answers

Asked in this document and answered by the owner on 2026-12-31.

| No. | Question | Answer | Where it went |
|---|---|---|---|
| 1 | May the first device build create the entries of 9.3 in the Apple developer account? | Yes | 9.3, A2 |
| 2 | Which watch for the tests? | A 2020 Apple Watch SE, model A2351 | 9.2 |
| 3 | May the watch wake the iPhone to fetch news from iCloud when the watch app is opened? | Yes | 5.2, 7.3, A7 |
| 4 | May a parent tick chores for others from the watch when no PIN is set? | Yes, but the watch asks once "This chore is for <person>. Are you sure?", then not again for an hour, with a choice not to ask again | 4.1, A5 |
| 5 | Shall the complication hide titles with the wrist down even when Hide Sensitive Complications is off? | Yes | 7.1 |
| 6 | Shall the first store version with the watch app wait for the Home Screen widgets? | Yes | A8 |

## 14. Not found, or not certain

| Question | State |
|---|---|
| The size limit of `updateApplicationContext` | Not found. A2 measures it; `transferFile` is the way out (2.3) |
| Whether the queue of `transferUserInfo` survives a restart of the watch, and what happens to it when the watch is unpaired | Not found. The watch's own list covers a restart (3.4) |
| Whether a watch with its own connection reaches a far iPhone through Apple's servers | Not found. Nothing depends on it |
| Whether WidgetKit on watchOS hides `privacySensitive` content on a locked watch by itself | Apple's text names the Always On setting only [7]. A2 measures it |
| Whether a `sendMessage` from the watch wakes the iPhone app while the iPhone is locked | Apple's text says it wakes the app [4], and says nothing about a locked iPhone. A2 measures it |
| Whether EAS signs a watch app in a project without an `ios/` folder | Not found [12]. Checked before A8 |
| Whether an iPhone with iOS 27 pairs with a watch on watchOS 10 | Apple's table gives "iOS 14 or later" for the test watch, with no upper limit [13]. A2 begins with it |

## 15. Sources

| No. | Source |
|---|---|
| 1 | Apple, Watch Connectivity: https://developer.apple.com/documentation/watchconnectivity , and the sample Transferring data with Watch Connectivity: https://developer.apple.com/documentation/watchconnectivity/transferring-data-with-watch-connectivity |
| 2 | Apple, `transferUserInfo(_:)`: https://developer.apple.com/documentation/watchconnectivity/wcsession/transferuserinfo(_:) |
| 3 | Apple, `updateApplicationContext(_:)`: https://developer.apple.com/documentation/watchconnectivity/wcsession/updateapplicationcontext(_:) |
| 4 | Apple, `sendMessage(_:replyHandler:errorHandler:)`: https://developer.apple.com/documentation/watchconnectivity/wcsession/sendmessage(_:replyhandler:errorhandler:) |
| 5 | Apple, `WKWatchConnectivityRefreshBackgroundTask`: https://developer.apple.com/documentation/watchkit/wkwatchconnectivityrefreshbackgroundtask |
| 6 | Apple, Creating accessory widgets and watch complications: https://developer.apple.com/documentation/widgetkit/creating-accessory-widgets-and-watch-complications |
| 7 | Apple, Creating a widget extension, on sensitive content: https://developer.apple.com/documentation/widgetkit/creating-a-widget-extension |
| 8 | Apple, Designing your app for the Always On state: https://developer.apple.com/documentation/watchos-apps/designing-your-app-for-the-always-on-state |
| 9 | Apple, `WidgetRenderingMode`: https://developer.apple.com/documentation/widgetkit/widgetrenderingmode |
| 10 | Apple, `isLuminanceReduced`: https://developer.apple.com/documentation/swiftui/environmentvalues/isluminancereduced |
| 11 | Apple, Setting up a watchOS project: https://developer.apple.com/documentation/watchos-apps/setting-up-a-watchos-project , and Creating independent watchOS apps: https://developer.apple.com/documentation/watchos-apps/creating-independent-watchos-apps |
| 12 | Expo, iOS app extensions: https://docs.expo.dev/build-reference/app-extensions/ |
| 13 | Apple, Apple Watch and iPhone compatibility: https://support.apple.com/118490 |
