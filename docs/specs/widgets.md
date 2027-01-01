# Home Screen widgets: decision document and build plan

Issue: #253, part of #191. Status: step W1 (section 9) is built, behind the flag. It was built without signing for the simulator, where the app starts and iOS lists the extension. It has not been signed or run on a device yet, so the App Group is not proven. Step W2, the builder, is in `lib/widgets/snapshot.ts`. Step W3, the writer, is in `lib/widgets/writer.ts`, `run.ts`, `load.ts` and `triggers.ts`; it has not run on a device either. Step W4, the calendar widgets "Next event" and "Today", is in `modules/openslate-widgets/target/`; its looks were checked with pictures drawn in the simulator, not on a Home Screen. Step W5, the widget "Chores", is in the same folder and was checked the same way. The rest is a design. It needs no database migration and does not change what household sync sends.

Paths are relative to `apps/mobile/` unless they start with `docs/` or `scripts/`. Statements about our own code were read at commit `c0b3e8f2`. Outside facts were read on 2026-12-30 in the sources of section 13; a number in square brackets points to a source. "Not found" means that no official statement was found. "To be measured" means that only a real device can answer it. Names and events in the examples are invented.

## 1. The decision in short

1. The app writes one small file, the **snapshot**, into an App Group. The widget only reads it. The widget never opens the database, never reads the calendars of the device and has no network code.
2. The snapshot holds **finished states for the next seven days**: what the widget shows now, and what it shows after every event that starts or ends and after every midnight. All rules and nearly all words stay in TypeScript, in the code that the Today screen already uses.
3. The extension is added by **our own config plugin**, as the App Intents code is, behind a build flag `OPENSLATE_WIDGETS=1` that is off by default. Without the flag the project has no second target, no App Group and the same signing as today. The small module that writes the file is a pod in every build, like the one of household sync. Without the flag it finds no App Group and does nothing.
4. Three widgets: **Next event** (small), **Today** (medium and large) and **Chores** (small, medium and large). No choice of person and no ticking in the first version.
5. A locked device shows nothing of the family. The extension asks iOS for this with Apple's Data Protection entitlement. A version for the Lock Screen would be a later step that a person has to turn on.
6. The widget says when it may be out of date. Changes made on another device reach it only when OpenSlate is opened on this one, because sync does not run while the app is closed.
7. The first step shows no family data. It proves the target, the signing and the App Group on both devices, and nothing else.

## 2. What the widget reads

### 2.1 Why a snapshot

| Way | Verdict |
|---|---|
| **A JSON file in the App Group, written by the app** | Chosen. Apple describes this way: the app prepares the data, and the two share a group container [2]. One writer, one reader, no lock |
| The SQLite database in the App Group, read by both | Rejected. The database file would have to move, with backup, restore, erase and the copied-device check of sync. iOS ends an app that holds a lock on a shared SQLite file while it is suspended [15]. The rules for repeating events, chores and days would need a second copy in Swift |
| `UserDefaults` of the App Group | Rejected. It works for a few values, but the file, its protection class and the moment it is written are not in our hands |
| The widget reads the device's calendars itself (EventKit) | Rejected. It would show only one of our four sources of events and need its own permission handling |
| The app writes with `expo-file-system` (`Paths.appleSharedContainers`) and no module of ours | Rejected. It can reach the folder, but the reload of the widget needs native code anyway, and the protection class is not offered in one step with the write |

### 2.2 The file

- **Group:** `group.` followed by the bundle identifier of the app, so `group.com.openslate.app`. A fork with another bundle identifier gets its own group without any setting. The share extension of #152 uses the same group; its files get a folder of their own.
- **Place:** `Library/Application Support/widgets/snapshot.json` inside the group container. Only `Library/Caches` is made by iOS [12], and iOS may empty a cache folder, so the module makes the folder.
- **How both sides know the group:** the plugin writes it into the Info.plist of the app and of the extension (`OpenSlateAppGroup`), as `OpenSlateICloudContainer` is handled today. Without that key, or when `containerURL(forSecurityApplicationGroupIdentifier:)` answers nil [12], the writer does nothing.
- **The module** (`modules/openslate-widgets`) has `available`, `read`, `write`, `clear` and `reload`. It is a pod in every build, so its presence says nothing: `available` says whether this build has widgets and can reach the file. The app asks once and mounts nothing after a no.
- **Writing:** `Data.write(to:options:)` with `.atomic` and `.completeFileProtectionUntilFirstUserAuthentication`. The reader sees the old file or the new one, never half of one.
- **Why not a stricter class for the file:** the app writes after a Siri command on a locked device, and WidgetKit may build a timeline while the device is locked. With complete protection both would fail [13]. What a locked device *shows* is a different question (section 6).
- **Not in device backups.** The folder is excluded, not the file, because every atomic write makes a new file. The app writes it again at its next start.
- **Size:** at most 64 KB (bytes of UTF-8), 150 entries in `events` and 300 states. Measured with invented households (W2): 31 KB for four people with three events a day and 16 chores, 58 KB for five people with six events a day and 30 chores, both for all seven days; eight people with 14 events a day and 80 chores get three days. When a household has more, the builder shortens the horizon by whole days, down to two, then cuts each list of a state and counts what it left out in `more` ("+ 3 more"). If the cards alone are still too many, the file ends earlier (`until`). It never drops an event without one of the two.

### 2.3 The content

```json
{
  "version": 1,
  "builtAt": 1810237200,
  "until": 1810785600,
  "events": [
    { "title": "Football", "lead": "4:30 PM", "time": "4:30 to 5:30 PM", "color": "#2E7D32",
      "say": "Football, 4:30 to 5:30 PM, Mia", "link": "skylite:///event/ab12" }
  ],
  "states": [
    { "from": 1810237200, "day": "Thursday, May 13", "dayLink": "skylite:///calendar?day=2027-05-13",
      "note": null, "unread": null, "card": { "kind": "next", "label": "Next", "event": 0, "text": null },
      "allDay": [], "running": [], "later": [], "more": 0, "after": null }
  ],
  "chores": [
    { "from": 1810237200, "note": "As of 3:40 PM", "more": 0, "text": null,
      "link": "skylite:///(tabs)/tasks?wall=1&from=today",
      "rows": [{ "name": "Mia", "mark": "M", "color": "#2E7D32", "done": 2, "total": 5,
                 "say": "Mia: 2 of 5 chores done", "link": "skylite:///(tabs)/tasks?wall=1&member=m1&from=today" }] }
  ]
}
```

- `from`, `builtAt` and `until` are instants (seconds since 1970). The widget only compares them with the clock. It never does arithmetic with days or time zones.
- **`events`** holds lines: one event as it is said in one place. `lead` stands in front of the title in a list (the start time, "All day" or "Now"), `time` below the title on the card ("4:30 to 5:30 PM", "until 5:30 PM", "Day 2 of 3"). An event that is said in other words later (when it is on) has a second entry. `color` is null for the accent of the widget; a repeating meal has the colour of its category in the palette that the caller gives.
- **`card`**: `kind` is `next`, `now`, `over` or `empty`. `text` is the line of a day with nothing more with a time ("Nothing planned today", "Nothing else today", "Nothing more today"). On a day with only all-day events the `empty` card also names the first of them (`event`, label "Today"): a widget that lists the all-day events shows `text`, one that does not shows the event.
- `states` comes from `buildAgenda` in `lib/today/agenda.ts`. Its result already names the next instant at which the clock alone changes anything (`changesAt`, the household's midnight at the latest). The builder calls it for now, then for `changesAt`, then for the next one, until the end of the seventh day (today counts as the first). A state that says what the one before it says is left out.
- The builder works day by day and stops at the first day that no longer fits (section 2.2). For the states of a day it gives `buildAgenda` only the events that are on that day and those of the next day on which any starts, and it formats each time and makes each line once. So the work grows with what the file shows, not with what the feeds hold.
- The caller reads the events for `snapshotRange`: today and 13 days more, because the last day of the file looks a week ahead.
- `after` holds the first events (at most 6, the rest counted) of the next day that has any, with a heading ("Tomorrow"), for an evening when nothing more is on.
- `chores` has one entry for each day, from `choreColumns` and `choreRows` in `lib/today/chores.ts`, calculated for the start of that day as if nobody ticks anything until then. The rows are those of the Today tile (at most 8; with more people 7, the rest in `more`). `mark` is the initial and is null for "Anyone".
- `time`, `say`, headings and notes are finished text from `lib/today/words.ts` (the few words that no screen says are in `lib/widgets/words.ts`), in the 12 or 24 hour form chosen in the app. Swift formats nothing.
- Titles and names are cut at 80 characters, never inside an emoji or a letter with its marks. **Left out on purpose:** notes, places, names and addresses of calendars, attendees, stars and rewards, titles of chores, pictures of people, lists, meals (dinner shows only if it is an event of the calendar, as on a device without the Today screen).

### 2.4 Versions, and what happens when something is wrong

App and extension are always installed together, so a different version can only be left over from before an update, until the app is opened once.

| The widget finds | It shows | Asks again |
|---|---|---|
| A good file, now before `until` | The state for now | Within a day (section 4.2) |
| A good file, now after `until` (the app was not opened for a week) | "Open OpenSlate to update" | Not by itself. The app reloads the widget when it is opened |
| No file: new installation, erase, no household yet | "Open OpenSlate to fill this widget" | The same |
| Another `version`, broken JSON, a file over the limit, without a state (as the one of the W1 test widget) or with an index into `events` that has no event | The same words as without a file | The same |
| A good file whose `chores` part cannot be used: missing, no day, days out of order, a field missing or of another kind, a count that cannot be (more done than there are, fewer than none, a person with none), or a day with neither a row nor its words | The calendar widgets show the file as usual. The chore widget shows the same words as without a file | As without a file, for the chore widget |
| The file exists and cannot be read (before the first unlock after a restart) | A neutral placeholder without data | After one hour, and when the app is opened. Whether iOS asks earlier after the unlock is to be measured. "When the app is opened": the first run of the writer on the screen after a start reloads every widget, also when it writes nothing |

The `chores` part is also refused when two neighbouring days are more than 26 hours apart (the longest day a clock change makes, in Antarctica/Troll), or the last one more than that before `until`, because the counts of one day would be shown on the next. The `chores` part is checked for itself, because only the chore widget draws it: a fault there must not take the calendar from the Home Screen. The other way round there is no such split: a file that is refused for its events or states is refused for every widget.

Rule for versions: a new optional field keeps the number. A field that changes its meaning or goes away raises it. The Swift reader accepts exactly one number.

### 2.5 Erase, leaving, restore

- **Erase all data** deletes the file and reloads the widgets. It follows the sweeps of `lib/backup/erase-files.ts`, but with an answer of its own (`eraseWidgetFile` in `lib/widgets/run.ts`): a write that has begun is dropped, or waited for when iOS already has it (five seconds at most), and a failure is told. A write that lands after that is deleted when it has landed. The next start tries again by itself: without a household the writer deletes the file, and with a new one it writes over it.
- **A build without the flag after one with it** has no App Group. It can neither see nor delete the file, and `containerURL` answers nil whether there is one or not. So the first write leaves an empty note in the app's own storage (`Library/Application Support/openslate-widget-file`, not in device backups), and a successful `clear` takes it away. When a build without access finds the note, Erase all data says that a copy may still be on the device and that a build with widgets deletes it when it starts. Nobody else sees that message: without the note there never was a file. Two limits: the file of a W1 build has no note, but holds only a time; and the note goes with the app's own storage, so it is gone after the app was deleted, as the group container is.
- **Leaving a household or turning sync off** keeps the data on the device (docs/specs/household-sync.md 11.1), so the widget keeps showing it. If the person chooses to erase, the line above applies.
- **Restore and join** replace the data and tell the whole app (`emitAll`), so the snapshot is written again. While a backup, a restore, an erase or a join runs (`lib/backup/busy.ts`) nothing is written.
- **Deleting the app** removes the group container when no other app of the group is left [12].

## 3. The extension target

### 3.1 How it is added

| Way | Verdict |
|---|---|
| **Our own plugin, `modules/openslate-widgets/app.plugin.js`** | Chosen. The repository has three such plugins with tests. It uses `expo/config-plugins` and the `xcode` package, both installed today |
| `@bacons/apple-targets` 5.0.0 | Rejected for now. It brings `@bacons/xcode`, an alpha version whose own text says "very untested, and possibly full of bugs", and prebuild code for SDK 55, while we are on SDK 54 [20]. It copies the App Group from a static `ios.entitlements`, which `lib/no-cloud-code.test.ts` forbids. To be looked at again if a third extension comes |
| `expo-widgets` | Not possible. It is documented for SDK 58 [21]. To be looked at again when the SDK is upgraded |
| Committing the `ios/` folder | Rejected. Every build runs `expo prebuild --clean` |

What the plugin does when `OPENSLATE_WIDGETS=1`:

1. Copies the Swift files of `modules/openslate-widgets/target/` to `ios/OpenSlateWidgets/`, and writes `OpenSlateWidgets-Info.plist` and `OpenSlateWidgets.entitlements` beside them.
2. Adds the target `OpenSlateWidgets` (bundle identifier: that of the app plus `.widgets`), its source files, WidgetKit and SwiftUI, and the build settings: iOS 17.0, iPhone and iPad, the Swift version of the app, the entitlements file.
3. Writes the version and the build number as plain values into the extension's Info.plist, equal to those of the app. Expo's build service overwrites the number in the Info.plist of every target that it signs [18][19].
4. Adds the App Group entitlement and the key `OpenSlateAppGroup` to the app.
5. Adds the extension to `extra.eas.build.experimental.ios.appExtensions`, so that EAS makes a profile for it before there is a project [16].

The extension has no pods, no React Native and no JavaScript. The Podfile stays as it is.

Without the flag the plugin registers no step at all. So it also does not take the target out of an `ios/` folder that an earlier prebuild with the flag left: that needs `expo prebuild --clean`, which the install script always uses. With the flag it checks its own result (one target, the dependency, the copy into `PlugIns`, every Swift file) and stops the prebuild when a part is missing.

**Traps found in the installed `xcode` package 4.0.0** (`lib/pbxProject.js`); the plugin test has to cover each of them:

- `addTarget` makes the copy phase into `PlugIns`, but `addTargetDependency` **does nothing, without an error,** when the project has no `PBXTargetDependency` and `PBXContainerItemProxy` sections. Our generated project has neither. The plugin must create both first, or Xcode does not build the extension before the app.
- `addTarget` adds no phase for sources and no deployment target, Swift version or entitlements.
- The default name `<target>-Info.plist` must stay. Expo looks for `ios/*/Info.plist` and must go on finding only the app's file.
- The pod of the module and the extension need different names, because two products with one name are ambiguous for Xcode. The pod is `OpenSlateWidgetFile`, the extension `OpenSlateWidgets`.
- `xcode` gives new entries random identifiers. Two results of `expo prebuild` can be compared byte for byte only when `crypto.randomUUID` is replaced by a fixed sequence.

### 3.2 What else has to change

| Place | Why |
|---|---|
| `scripts/ios-device-install.sh`, entitlement check after prebuild | It runs the iCloud check on **every** `ios/*/*.entitlements`. With `OPENSLATE_ICLOUD_SYNC=1` it would stop at the widget's file. It has to check the app's file for iCloud, and the widget's file for having none |
| The same script, `BUNDLE_ID` | It replaces only the exact identifier `com.openslate.app`. For a fork it must also change the extension's identifier, the group in both entitlements files and the key in both Info.plist files |
| `scripts/ios-install-checks.sh` | New. The checks of the script and the change of the identifier are functions in this file, so that a test can run them without a build |
| The same script, after the build | New checks on the signed app: the extension is in `PlugIns`, both have the same single App Group, the extension claims no iCloud and no push, both have the same version. With the flag off: no extension and no group. With and without the flag: no hard link to ActivityKit or RelevanceKit, which `import WidgetKit` can bring into the app. A build folder that is used again can still hold the extension of an earlier build; the check then says which folder to delete |
| `app.config.ts` | Reads the flag. Only `0`, `1` and empty are allowed, as for the other flags |
| `lib/no-cloud-code.test.ts` | A rule for the Swift files of the extension: no network interface, no address, no CloudKit, no EventKit, no database. The rule that compares the entitlements with and without the iCloud flag must also hold with widgets on |
| `eas.json`, production | `OPENSLATE_WIDGETS=1`, only in the last step (W6) |

### 3.3 Signing, and what is created in the Apple developer account

| Entry | What | Who creates it |
|---|---|---|
| App Group `group.com.openslate.app` | New. A group for iOS has to be registered [11] | Xcode with automatic signing at the first device build (whether it also registers the group by itself is to be measured), or the owner by hand under Identifiers |
| App ID `com.openslate.app.widgets` | New, with the capabilities App Groups and Data Protection | The same |
| App ID `com.openslate.app` | **Changed:** the capability App Groups is turned on and the group is assigned. Everything else stays | The same |
| Development profiles for both App IDs | One new, one renewed | Xcode |
| Store profiles for both App IDs | One new, one renewed | EAS, in the first store build with the flag. The owner is signed in and confirms. An App Store Connect key alone is not enough to register the group [17] |

- **No agent changes this account without the owner knowing.** The install script already runs `xcodebuild` with `-allowProvisioningUpdates`, so the first device build with the flag can make the first four entries without asking. That build therefore waits for a clear "yes" from the owner (question 1). Until then W1 is reviewed and tested without a device build.
- **By hand instead:** Certificates, Identifiers & Profiles, Identifiers. Add the App Group. Add the App ID for the extension with App Groups and Data Protection. Edit `com.openslate.app`, turn on App Groups and choose the group. Xcode then only makes the profiles.
- App Groups and Data Protection are also available to a free Apple account [14], so a fork without a paid team can build the widgets.
- **A trap with EAS:** a capability that is on in the account and missing in the entitlements is **turned off** by the next `eas build` [17]. A store build without the flag, made after a device build with it, takes App Groups away from `com.openslate.app`, and the next device build has to renew its profile. This starts with the first signed build of W1, so `SUBMIT.md` says it since W1. It costs time and no data.

## 4. How fresh it is

### 4.1 When the app writes

The model is the planner of reminders (`lib/notifications/run.ts`, `hooks/useNotificationScheduler.ts`): a function that works without a screen, a pause of one second to collect changes, and only the newest run counts. The snapshot is written

- when the app starts and when it comes back to the foreground, after the calendars were read, and not in the first three seconds: until then the screen is drawn, and a build takes longer than a frame on the wall iPad. Changes in that time wait with it;
- after a change to events, chores, members, the household, meals, subscriptions or the settings that decide what is shown, whether made here or brought by sync;
- when the poll of the external calendars finds a change (every five minutes while a calendar is on the screen);
- at `changesAt` and at midnight while the app stays open, as on the wall iPad;
- when the app leaves the foreground, if something is waiting, a run has not ended or the last write is older than 15 minutes. It asks iOS for background time; without it nothing is begun. While the app is away changes only wait, without a timer;
- after a Siri command that wrote something, and once more after the sync run that follows it. The first write runs beside the sync, so neither takes time from the other. Both writes share one background task of their own (docs/specs/smart-home.md 5.5 has the one of the sync). When the app comes to the screen meanwhile, the second write is left to it;
- five minutes after a failure;
- while the app is open and a calendar could not be read: five minutes later, three times in a row at most, so that a calendar that never answers is not read all day. A return and any change read it again as well, and a leave does while a try is still due;
- when a backup, restore, erase or join that stood in the way has ended.

Changes that keep coming, as in a large sync, are written after 15 seconds at the latest.

**Reading the calendars.** On the screen, a change of our own tables does not read the calendars of the device or expand the subscriptions again. The writer remembers their last complete answer for five minutes (one poll), for the same days, time zone and calendar settings (`lib/widgets/calendar-memory.ts`). It forgets it at once when a calendar or a subscription changes, when the app leaves the screen, and when a backup, restore, erase or join begins or all data was replaced. A range that a screen reads for the first time is not a change, so a swipe to another month builds nothing. Off the screen everything is read.

**Calls to iOS** to read or write the file are given up on after five seconds, so one that hangs does not stop those that follow.

If only the time of writing differs (`builtAt`, the `from` of the first state and of the first chore day, and that chore day's "As of" time), nothing is written and nothing is reloaded. The app compares with the file itself, not with a memory of it, so this holds across starts too. The exceptions are a new day and a file older than 15 minutes. Such a file is written again by the next run on the screen, where a reload is free, so a visit does not cost one from the budget when it ends. Only a visit too short for that has it written at the leave. A command without a screen, and a try to read a missing calendar again, do not refresh an old file. After a write the module calls `WidgetCenter.shared.reloadTimelines(ofKind:)` for the kinds whose part changed. The end of the file (`until`) belongs to both parts, because every widget says "Open OpenSlate to update" from then on.

### 4.2 The timeline and Apple's budget

- Apple gives a widget that is looked at often about 40 to 70 refreshes a day. Reloads while the app is in the foreground do not count, nor do those after an action in the widget. Entries should be at least about five minutes apart, and a timeline should cover as much of the future as possible [1].
- The timeline holds every state of the next 48 hours, the first state of each later day of the file (its midnight) and its end ("Open OpenSlate to update"), at most 40 entries. iOS may ask much later than it was told to, and the widget must not go on showing yesterday as today. A day with many events gets fewer entries of its own before it pushes a midnight out.
- The chore widget's timeline has one entry for each chore day of the file, which begins at its midnight, and the end of the file. Nothing is left out, so however late iOS asks, the counts of yesterday are never shown as those of today. It asks again by the same rule.
- The widget asks again after a day, or earlier where its states stop (a day with more than fit), and never sooner than in an hour. When the file ends within the 48 hours and every state is in the timeline, it does not ask again. That is about one refresh a day of our own, plus one for each write of Siri.
- States that are closer together than five minutes become one: the last of them, at the time of the first. A group reaches five minutes from its first state, so a long row of short events does not become one. Nothing is joined to the first state of the file: it says what is true when the file is written. Later, an event of less than five minutes may never show as "Now". The builder does this in TypeScript. Midnight is never moved, so a change just before it stays a state of its own.
- So midnight is right, and the start and end of an event are right to within five minutes, even if the app is not opened for days. iOS may show an entry a little late. How late is to be measured.

### 4.3 What does not arrive while the app is closed

| Change | When the widget shows it |
|---|---|
| Made in OpenSlate on this device, or by Siri on this device | At once |
| Made by the other parent, or on the wall iPad (also a ticked chore) | When OpenSlate is opened here, or after a Siri command here that wrote something, because sync then runs once. Otherwise sync runs only while the app is open; there is no push and no background mode |
| Made in Apple's Calendar app, or by a calendar account of the device | When OpenSlate is opened here. `expo-calendar` offers no notice of changes |
| New content of a subscribed calendar | When OpenSlate is opened here |

Background refresh (`BGAppRefreshTask`), silent push and Apple's widget push were considered and rejected for the first version. The policy says today that nothing runs in the background, push needs a server of ours or a new use of CloudKit, and iOS decides when a background refresh runs. A background refresh that runs sync and then writes the snapshot would be the best next step, as an issue of its own.

### 4.4 Honest words

- **Calendar widgets:** nothing extra on the day the snapshot was written. From the next day on a small line: "As of Tuesday". When the file ends (`until`): "Open OpenSlate to update", without old events. That is after seven days, but a large household's file holds fewer (section 2.2): eight people with 14 events a day get three, and a fuller calendar two or less.
- **Chores widget:** always "As of 3:40 PM", because others tick chores on the wall. From the next day on the counts are those of the new day at its start, with "As of Tuesday".
- **A calendar could not be read:** "Some calendars could not be loaded" (`unread`, beside `note`), as on Today. `card.text` is then null: the widget never says that nothing is planned.
- **Calendar access was taken away:** those events are left out without a word, as on Today. With access, calendars that were chosen and none of which iOS hands out count as unread.
- **An event that cannot be read** is left out alone, and the file then says that something could not be loaded.
- If a Siri command writes on a locked device and the device calendars cannot be read at that moment, the snapshot is written without them and with that line. The next opening repairs it. Keeping the old calendar events beside the new state would need a second store and was rejected.

### 4.5 Time zone

Everything is in the time zone of the household, as on Today. The states carry instants, so a change of the clock or a phone in another time zone changes nothing about the order. The times that are shown stay those of the household.

### 4.6 Calendars of the device

Only the app reads EventKit, with the permission it has, and only the calendars that are turned on **on this device**. The extension has no usage text and asks for nothing. Two phones of the same family can therefore show different events, as the app does.

## 5. What each widget shows

### 5.1 The three widgets

| Widget | Sizes | Content | Tap |
|---|---|---|---|
| **Next event** | Small | Label ("Next", "Now", "Tomorrow"), title in up to three lines, time, colour bar | The event |
| **Today** | Medium | Day, and beside each other the card and up to two more lines (running first, then later), "+ 2 more". With nothing timed left today the lines are those of the next day; beside "Nothing more today" they are today's all-day events, where there are any | Card and lines: the event. Elsewhere: the day in the calendar |
| | Large (iPhone and iPad) | Day, all-day events, the card, running and later ones, then the first events of the next day that has any | The same |
| **Chores** | Small | Up to three rows: mark, name and "2 of 5", and "+ 4 more" | The chore wall |
| | Medium, large | Up to four or eight rows: mark, name, bar, count. "Anyone" has a row of its own, the last one, and is counted in "+ 4 more" like a person when there is no room | A row: that person on the chore wall. Elsewhere: the chore wall |

The rows are those of the file in its order, which is that of the Today tile.

- **iPad extra large** (`systemExtraLarge`) is not offered. The wall iPad shows the app itself, and the size would need its own layout.
- **Choice of a person or a calendar: not in the first version.** The gallery offers the widgets without questions (`StaticConfiguration`). A choice needs `AppIntentConfiguration` with a list of people from the snapshot [9], a filter for each person in the builder, and an answer for a person who was removed. It is step L1. It becomes a widget kind of its own, so that widgets already on a Home Screen stay as they are.
- **Dinner, groceries and weather** are not part of #253.

### 5.2 Links

Only routes that exist: `/event/<id>`, the external event routes from `routeForExternalEvent`, `/calendar?day=YYYY-MM-DD` and `/(tabs)/tasks?wall=1&member=<id>&from=today`, each as `skylite://` followed by the route (so with three slashes). Not `/today`, because that tab is off by default on a personal iPhone. The builder tests every link with `routerCanRead` (`lib/incoming-link.ts`); one that the router could not read becomes the link to the day. An event that was deleted in the meantime opens the page that says so. The small size has one target (`widgetURL`), the others add `Link` for each row [10].

### 5.3 Special cases

| Case | What shows |
|---|---|
| Nothing today | "Nothing planned today" ("Nothing else today" beside an all-day event), and below it the next day that has something |
| Everything is over | "Nothing more today", then "Tomorrow" with its first event |
| Only all-day events | The all-day event in the place of the card (2.3). An event of several days says "Day 2 of 3" |
| Timed events over, all-day events left | "Nothing more today" with the all-day events listed (medium: beside it; large: above it). A size without room for the list names the first of them on the card instead of the words, so that no "+ 2 more" stands beside "Nothing more today" |
| Several at the same time | The card as on Today, the rest as running or later lines |
| Long title | Up to three lines on the small widget, two on a card and one in a list; then a little smaller (to 80 %), then cut at the end with "…". A time is never cut |
| A calendar unread and no event to show | "Some calendars could not be loaded" stands where the card would be |
| 12 or 24 hours | As chosen in the app. "Automatic" follows the device at the time of writing |
| No chores today, no chores at all | "No chores today" |
| Chores, and the file was written today | "As of 3:40 PM"; from the next day on "As of Tuesday" and the counts at the start of the day |
| All done | A check mark and "5 of 5", not only a colour |
| Gallery preview (`context.isPreview` [2]) | Invented sample events, never the family's |

### 5.4 Looks

- **Light and dark** follow iOS. WidgetKit draws both in advance. The colours are those of the app's Light and Dark themes (a test compares them), so an event without a colour of its own has a near-black or near-white bar. The other themes (Sepia, High Contrast, Pastel) are not copied: iOS can also take the background and the colours away. Event and member colours are the same as in the app.
- **Tinted and clear** (iOS 18 and 26): iOS removes the background and draws everything in white or one tint [7]. So the bar and the avatar are marked with `widgetAccentable`, the name is always written, and progress is always also a number. Nothing is said by colour alone.
- **Background:** `containerBackground(for: .widget)`, which iOS 17 requires [6].
- **Dynamic Type:** system text styles, no fixed sizes. When the text grows, a widget shows fewer rows and a larger "+ 4 more", and the time stays whole. Lines are left out first; when what must stay still does not fit, the text stops growing. So the large widget grows the most, and the small and medium ones little. With nothing timed left, the lines beside the card (all-day events or the next day) stay before the text grows. The app's own text size setting does not apply.
- **Chore rows with little room** (larger text, a narrow widget): the count is never cut. The bar goes first, then the mark, then the count moves under the name; the name is cut with "…". Two people stay on the widget before the text grows further. The name of the widget is left out rather than cut, and the "As of" line of the small size and the header of the others stop growing early.
- **VoiceOver:** each row is one element and reads `say`. The bar, the mark and the colour are hidden from it. Each row says that it opens the event or the chore wall. A small widget has one target, so it is one element that reads what it shows.

### 5.5 Ticking a chore in the widget: a later step

iOS 17 allows a `Button` or `Toggle` that runs an App Intent [8]. This is **not** in the first version, for four reasons:

1. The intent runs in the process of the **extension** by default, not in the app [8]. The command file and the JavaScript behind it live in the app. Opening the app for each tick would be no better than a link, and the two intent types that run in the app without opening it are made for Live Activities and for playing sound. An extension that only puts a command into the App Group would show a tick that the database does not know yet.
2. The command layer has no command for chores yet.
3. Who gets the chore is not clear on a phone. On a personal device crediting somebody else needs the PIN, and a widget cannot ask for it.
4. The count on a phone may be old (4.3), so a second person could be credited for a chore that is done.

**Does it depend on what fails on the owner's iPhone?** No, as far as Apple's documents go. What fails there is Siri finding our App Shortcuts by voice (docs/specs/smart-home.md 5.7). A button in a widget starts its intent through WidgetKit, without Siri, without a phrase and without `AppShortcutsProvider`. Both use the App Intents framework, so L2 begins with a button that only counts, tried on that iPhone.

## 6. Privacy

### 6.1 Locked devices

Leaving out the Lock Screen sizes is not enough. iOS can also show a small Home Screen widget in the Today View beside the Lock Screen, on the Lock Screen of an iPad, in StandBy, in CarPlay and on a Mac [4][5]. Some of these can be seen while the iPhone is locked.

| Way | Verdict |
|---|---|
| **Data Protection entitlement of the extension, `NSFileProtectionComplete`** | Chosen. "WidgetKit hides widget content when the device is locked", and the widgets are not offered on a Mac [3] |
| `privacySensitive(_:)` on titles, names and counts | Added as a second layer. Alone it is not enough: iOS then shows the content on a locked device unless the person turns that off in Settings [3] |
| `disfavoredLocations(_:for:)` for the Lock Screen, StandBy and CarPlay (the last from iOS 26) | Added. It only moves the widget down in the gallery and forbids nothing [4] |
| `containerBackgroundRemovable(false)` | Not used. It would keep the widgets out of StandBy and the iPad Lock Screen [6], but the entitlement already hides them there |

The price: a phone in StandBy or in CarPlay shows an empty widget while it is locked. That is the safe side, and a person can be given the choice later (L3). There is already such a switch for Siri, `commands.outLoud`. A device **without a passcode** has no such protection, as for Siri.

### 6.2 What can be seen on an unlocked device

Event titles, times, first names and chore counts, by everybody who sees the Home Screen. The person puts the widget there, and it shows what the app shows without a PIN. The gallery text says it: "Shows event titles on your Home Screen.", and for the chores "Shows names and chore counts on your Home Screen."

- **PIN:** it guards deleting and settings, never looking (`lib/pin-guard.ts`). So nothing of the widget is behind the PIN today, and the widget offers no action that would be.
- **Hidden calendars:** calendars and subscriptions that are off, and hidden meal categories, are not in the snapshot, because the builder reads through the same providers as the app.
- **Private events:** the app has no such mark. If it gets one, the builder must leave the title out. A test names every field that may go into the file, so a new one needs a decision.
- **Logs:** no title, name or link in a log, in TypeScript and in Swift.

### 6.3 What the privacy policy must say

In `PRIVACY.md` and `docs/privacy-policy.md` (identical, a test checks it), in the pull request that first writes family data (W3):

- What the app stores: "If your version has Home Screen widgets, the app keeps a small copy of the next seven days (event titles and times, the names of family members and chore counts) in a part of your device that only OpenSlate and its widgets can read. It is not in device backups, and Erase all data deletes it."
- What others may see: "A widget shows this on your Home Screen. It is hidden while the device is locked, if the device has a passcode."
- The file holds names as the family entered them, so the policy does not say "first names".
- The sentence about the background stays true: widgets add no connection and no background work of the app.

`store/app-privacy.md` gets one row: nothing leaves the device, so no new data type. `store/review-notes.md` says how to add a widget. Nothing goes to us or to anybody else, and the extension has no code for it.

## 7. Versions and limits

| | Decision |
|---|---|
| Extension | iOS 17.0. The wall iPad has iPadOS 17.7 and cannot go higher. 17.0 gives `containerBackground` and the later steps L1 and L2 without a second way |
| App | Stays at 15.1. That an extension may ask for a newer iOS than its app, and is then not offered on older devices, is reported by developers; no page of Apple was found [23]. The simulator with iOS 15 or 16 is not needed for the proof: W1 checks that the app still installs on both devices |
| Newer looks | Anything from iOS 18 or 26 only behind `#available`. The first version is expected to need nothing newer than 17 |
| Memory | About 30 MB for a widget extension, from reports of developers; no page of Apple was found [22]. Therefore no pictures, no web fonts, no pods, a file of at most 64 KB and at most 40 entries. W4 measures it in Xcode |
| Android | Not part of #253. The builder has no iOS in it and could serve Android later |

## 8. Tests

| What | How | In CI |
|---|---|---|
| Builder | Plain TypeScript with an invented household: states equal `buildAgenda` at every instant (also at random ones between them), both clock changes, midnight, events of several days, five-minute rule, partial calendars, size limits, every link readable, only allowed fields | Yes |
| Writer | Fake file and fake clock: pause, newest run wins, no write without a change, erase during a write, a write that hangs or lands late, busy lock, no household, no group | Yes |
| Shared fixtures | `modules/openslate-widgets/fixtures/*.json`: `<name>.input.json` (a short description of an invented household) and `<name>.snapshot.json` (the file itself). The TypeScript test builds each file from its input and compares. The Swift test reads the same files and prints what it would show at given instants; the expected text lies beside them | The TypeScript half |
| Swift reader, timeline and lines of each size | Foundation only, compiled and run with `swiftc` by a vitest file, as `modules/openslate-commands/bridge.test.ts` does it. Good, broken, too large, other version, missing, past the end; the printed text of each fixture is `fixtures/<name>.shown.txt` | No, only on a Mac. CI has none. Without `swiftc` the test is skipped and says so |
| Swift views | `xcrun swiftc -typecheck` against the simulator SDK with target iOS 17.0, as in `intents.test.ts`. Pictures of them on demand: `WIDGET_PICTURES=<folder>` with a booted simulator (`pictures/Pictures.swift`) | No, only on a Mac |
| Plugin | On the project template of the installed Expo, with Expo's own compiler: with the flag target, phases, dependency, settings, entitlements, versions; run twice gives one target; without the flag the project is the same byte for byte | Yes |
| Static rules | Files are in git, no network, no CloudKit, no EventKit, no log of content. From W2 on, when the words exist in TypeScript: fixed Swift sentences equal those | Yes |
| Install script | `lib/ios-install-checks.test.ts` runs the functions of `scripts/ios-install-checks.sh` on made-up files, with a stand-in for `codesign` | The order of the calls. The functions need `plutil`, so only on a Mac |

**Only a device can show:** signing and the App Group; the locked device in all places of section 6.1; the first minutes after a restart; how exactly iOS changes the entries; tinted and clear looks on real wallpapers; links from a closed app; memory; whether a widget survives an update of the app.

## 9. Build steps

Every step is one pull request that can be installed. All of W1 to W5 stay behind the flag, which is off in the store build. The review of every step is done by opus.

### W1. Target, signing and App Group (opus)

- **Does:** one small widget, "OpenSlate test", that shows the time at which the app last wrote the file. No family data. The app writes once at each start, so a return from the background does not change the time.
- **Files:** `modules/openslate-widgets/` (plugin, module with `write`, `clear` and `reload`, target, tests), `app.config.ts`, `scripts/ios-device-install.sh` and `scripts/ios-install-checks.sh`, `lib/no-cloud-code.test.ts`, `lib/backup/erase-files.ts`, one call at app start, README section about the flag.
- **Accepted when:** the plugin tests of section 8 pass; without the flag the generated project, entitlements and Info.plist are unchanged; the script checks of 3.2 have tests.
- **On both devices, after the owner's yes:** the app installs over the old one and keeps its data; the widget is in the gallery and shows the time; closing the app fully and opening it changes it; locked, the content is hidden in the Today View, in StandBy and on the iPad Lock Screen; after a restart it does not show an error; Siri, sync and invitation links work as before. The report lists what appeared in the Apple account.

### W2. The builder (sonnet, high)

- **Does:** `lib/widgets/snapshot.ts` and its words, fixtures, tests. Nothing calls it yet.
- **Accepted when:** the builder tests pass and the size of a large invented household is written in the pull request.
- **On a device:** nothing to see. The app starts.

### W3. The writer (opus)

- **Does:** `lib/widgets/writer.ts` (one run), `load.ts` (what it reads), `run.ts` (the app's one writer), `triggers.ts` with `hooks/useWidgetSnapshot.ts` (when), `components/commands/voiceWidgets.ts` (after a Siri command), the rest of erase (section 2.5), the privacy policy in both copies.
- **Must hold:** the build runs after the pause of section 4.1 and never during the return to the foreground, because it takes longer on a tablet than a frame. Without the native module nothing is built. One bad event (an unreadable time or title, a route that fails) must not lose the whole file.
- **To be measured:** each build leaves one line in `Documents/calendar-trace.log`: `widgets ms=… events=… bytes=…`. `ms` is the time on the JavaScript thread from the events as they were read to the comparison with the old file: the conversion of the events, the build, and reading the old file's JSON. Reading the calendars is not in it; the lines `device.list` and `ics.feed` of the same log say that. To be read on the wall iPad with the time format on "Automatic".
- **Accepted when:** the writer tests pass, a test proves that erase removes the file or tells the person, and a test that counts proves that a build without widgets reads, starts and subscribes to nothing.
- **On a device** (with the test widget of W1; since W4 look at the calendar widgets): the widget shows what the last write put into the file. It changes after an event is added, after a Siri or Shortcuts command with the app closed, and at midnight on the wall iPad. After Erase all data it says "Open OpenSlate to fill this widget" (on a test device only).

### W4. Next event and Today (sonnet, high; opus if the first review finds a fault in the timeline)

- **Does:** the Swift reader, the timeline and the two widgets. The test widget goes away.
- **Must hold:** an index into `events` can appear twice in one list (two events that read the same share a line), so it is no SwiftUI `id`. A link can carry the UID of an event from a feed, which is text from outside: it is used as a URL and never shown.
- **Accepted when:** the Swift tests pass on a Mac and their output is in `fixtures/`; pictures of every size in light, dark, tinted, clear and with the largest text. The tinted and clear pictures of the simulator only imitate iOS (white content over a colour or a wallpaper).
- **On both devices:** an event starts and ends without opening the app; midnight; one day without the app shows "As of"; all taps from a closed and an open app; VoiceOver; memory in Xcode.

### W5. Chores (sonnet, high)

- **Does:** the third widget from the part of the file that W2 already makes. The reader checks that part for itself (section 2.4). What the widgets share moved to `SharedViews.swift` and `SharedWidgets.swift`.
- **Accepted when:** the counts equal those of the Today tile for the same data. `snapshot.test.ts` compares them, and `fixtures/chores*.shown.txt` is what the widget says of those files.
- **On both devices:** tick a chore in the app, look at the widget; tap a person; a new day starts at zero.

### W6. Release (sonnet, high)

- **Does:** the flag in the production profile, `SUBMIT.md` (its line about this trap changes then), the store texts, the review notes, README.
- **Accepted when:** the store build has both profiles, and TestFlight installs on both devices.
- **By the owner:** the EAS build with sign-in to Apple (3.3).

### Later, each with its own issue

| Step | Content | Tier |
|---|---|---|
| L1 | Choice of a person | sonnet, high |
| L2 | Tick a chore (5.5). Begins with a test button | opus |
| L3 | Show content on a locked device, only when a person turns it on | opus |
| #152 | The share extension uses the same group, plugin helpers (`modules/extension-target.js`) and script checks. See [share-extension.md](share-extension.md) | opus |

### Going back

- **A step:** revert its pull request and install again. The snapshot is only a copy, so no data is at risk.
- **Everything:** build without the flag. The extension and the group disappear from the app, and iOS removes the widgets from the Home Screen (to be measured). The file stays in the group container until iOS removes the container.
- **In the store:** a new build without the flag. EAS then turns App Groups off for the App ID (3.3).
- **In the Apple account:** the new entries can stay. They do no harm.

## 10. Risks

| Risk | What we do |
|---|---|
| **The second target breaks the build or the signing that works today.** The largest risk: it touches every device build, iCloud sync and the store build | Flag off by default, W1 alone and without family data, checks on the signed app, a test that nothing changes without the flag |
| The phone shows old chores or misses an event of the other parent, and the family stops trusting it | Section 4.4. If "As of" is not enough in daily use, background refresh comes before L1 |
| Names or titles can be read on a locked phone | Entitlement plus `privacySensitive`; checked in every place in W1, before there is family data in the file |
| EAS turns the capability off and on | A line in `SUBMIT.md`, since W1; the flag goes into the production profile once and stays |
| Swift and TypeScript drift apart | Shared fixtures, one version number, no rules in Swift |
| EAS calls its support for extensions in projects without an `ios/` folder experimental [16] | W6 is a step of its own. The device builds do not depend on it |

## 11. Questions for the owner

1. **May the first device build with widgets make the entries of section 3.3 in the Apple developer account** (one App Group, one new App ID, App Groups turned on for `com.openslate.app`, profiles)? Recommended: yes. This one is not decided by silence: W1 waits for a clear yes before it is built for a device.
2. **Shall the first store version have widgets?** Recommended and default: no. They come with the first update, so that a new target cannot delay the first review.
3. **Shall the widget show titles and first names on the unlocked Home Screen, and nothing while locked?** Recommended and default: yes to both. A setting "Times only" can follow if somebody wants it.

## 12. Not found, or not certain

| Question | State |
|---|---|
| Does Xcode register the App Group by itself in an automatic build from the command line? | Not found. W1 measures it |
| Does the Data Protection entitlement hide content when the shared file has a weaker class? | Apple's text speaks of the entitlement only [3]. W1 measures it |
| Does WidgetKit ask for a new timeline right after the first unlock? | Not found. W1 measures it |
| Is the memory limit still 30 MB on iOS 27? | Only older reports [22]. W4 measures it |
| Does an intent in a widget run on the owner's iPhone with iOS 27.3? | Not tried. L2 begins with it |

## 13. Sources

| No. | Source |
|---|---|
| 1 | Apple, Keeping a widget up to date: https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date |
| 2 | Apple, TimelineProvider: https://developer.apple.com/documentation/widgetkit/timelineprovider |
| 3 | Apple, Creating a widget extension, "Hide sensitive content": https://developer.apple.com/documentation/widgetkit/creating-a-widget-extension |
| 4 | Apple, disfavoredLocations(_:for:): https://developer.apple.com/documentation/swiftui/widgetconfiguration/disfavoredlocations(_:for:) , WidgetLocation: https://developer.apple.com/documentation/widgetkit/widgetlocation |
| 5 | Apple, StandBy and CarPlay: https://developer.apple.com/documentation/widgetkit/adding-standby-and-carplay-support-to-your-widget |
| 6 | Apple, Displaying the right widget background: https://developer.apple.com/documentation/widgetkit/displaying-the-right-widget-background |
| 7 | Apple, accented rendering and Liquid Glass: https://developer.apple.com/documentation/widgetkit/optimizing-your-widget-for-accented-rendering-mode-and-liquid-glass |
| 8 | Apple, Adding interactivity to widgets: https://developer.apple.com/documentation/widgetkit/adding-interactivity-to-widgets-and-live-activities |
| 9 | Apple, Making a configurable widget: https://developer.apple.com/documentation/widgetkit/making-a-configurable-widget |
| 10 | Apple, Linking to specific app scenes: https://developer.apple.com/documentation/widgetkit/linking-to-specific-app-scenes-from-your-widget-or-live-activity |
| 11 | Apple, Configuring app groups: https://developer.apple.com/documentation/xcode/configuring-app-groups |
| 12 | Apple, containerURL(forSecurityApplicationGroupIdentifier:): https://developer.apple.com/documentation/foundation/filemanager/containerurl(forsecurityapplicationgroupidentifier:) |
| 13 | Apple, Encrypting your app's files: https://developer.apple.com/documentation/uikit/encrypting-your-app-s-files |
| 14 | Apple, Supported capabilities (iOS): https://developer.apple.com/help/account/reference/supported-capabilities-ios/ |
| 15 | Apple, TN2408: https://developer.apple.com/library/archive/technotes/tn2408/_index.html |
| 16 | Expo, iOS app extensions: https://docs.expo.dev/build-reference/app-extensions/ |
| 17 | Expo, iOS capabilities: https://docs.expo.dev/build-reference/ios-capabilities/ |
| 18 | Expo, app versions: https://docs.expo.dev/build-reference/app-versions/ |
| 19 | Expo, source of the build service, `updateVersionsAsync`: https://github.com/expo/eas-cli/blob/main/packages/build-tools/src/ios/configure.ts |
| 20 | Expo Apple Targets: https://github.com/EvanBacon/expo-apple-targets |
| 21 | Expo, Widgets: https://docs.expo.dev/versions/latest/sdk/widgets/ |
| 22 | Apple Developer Forums, reports of developers: https://developer.apple.com/forums/thread/713561 , https://developer.apple.com/forums/thread/733347 , https://developer.apple.com/forums/thread/842805 |
| 23 | Apple Developer Forums, reports of developers: https://developer.apple.com/forums/thread/709030 , https://developer.apple.com/forums/thread/650651 |
