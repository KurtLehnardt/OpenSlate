# Share to OpenSlate (iOS Share extension)

Issues [#152](https://github.com/KurtLehnardt/OpenSlate/issues/152) and [#185](https://github.com/KurtLehnardt/OpenSlate/issues/185). A link, a text, pictures, a PDF or a calendar file that somebody shares from Safari, Mail, Files, Notes, Photos or another app opens in the recipe import or the event import of OpenSlate. It is off unless a build is made with `OPENSLATE_SHARE=1`.

## 1. In short

1. The person taps Share in another app and chooses OpenSlate. A small sheet of ours saves what was shared and says "Now open OpenSlate to check and save it." It cannot open the app (section 4).
2. When OpenSlate starts or comes back to the front, it opens the matching import screen with the content in it: a link in "From a web page", a PDF or a calendar file in Import events, a text or pictures where they fit (section 3.5).
3. From there everything is as if the person had entered it by hand. Nothing is saved before the review and its Save button.

The extension has no network code, does not open the database and does not touch the file of the widgets. `lib/no-cloud-code.test.ts` checks the imports and the names that its Swift files may use.

### 1.1 What the other apps hand over

Read from the sources in section 7. None of it was tried on a device yet (section 6.1).

| App | What the person can share | What OpenSlate gets |
|---|---|---|
| Mail | An attachment: touch and hold it, then Share [5]. Selected text, with Share in its menu | The PDF, the calendar file or the picture; the text |
| Mail, a whole email | **Nothing.** Mail has no Share for a message. Its menu has Print [6], and people report that the preview of the print can be shared as a PDF, and also that this changed in iOS 26 [7]. We do not promise it | |
| Files | A file, with Share | A PDF, a calendar file, a text file or a picture. For some files Files is said to name only an address and not the kind [8]. OpenSlate is not in the list of apps then |
| Safari | The page. Options in the share sheet can make a PDF of it [9] | The address, or the PDF |
| Notes | Send Copy, or Export as PDF [10] | The text and the pictures of the note, or the PDF |
| Google Docs | Share & export, Send a copy, then PDF or Word [11] | The PDF. Word is not taken |
| Calendar files of schools and teams | The `.ics` from Mail or Files | The file |

So the app says nowhere that an email can be shared. The README says which parts of it can.

## 2. What the extension leaves for the app

### 2.1 The folder

Everything is in `Library/Application Support/shared-items` of the App Group, beside the folder of the widgets. Each item is a folder of its own:

```
<13 digits: milliseconds since 1970>-<UUID>/item.json
<the same>/1.jpg, 2.jpg, ...
```

- The extension makes `draft-<name>` and renames it when everything is in it, so the app never sees a part of an item. The names sort by time.
- The folder has complete file protection: nobody reads it while the device is locked. It is not in device backups.
- At most 20 items wait. The 21st is refused with "Open OpenSlate first. What you shared before is still waiting there."
- An item expires after seven days, also when its time lies ahead because the clock was set back. A draft that iOS ended goes after an hour. Both are deleted the next time the extension or the app looks. Nothing runs by itself, so an item can lie there for longer, and no text may promise "seven days at most".

`modules/openslate-share/ios/SharedItems.swift` is the only code for this folder. The plugin compiles the one file into the app and into the extension.

### 2.2 The content

```json
{ "version": 1, "parts": [{ "kind": "link", "url": "https://www.example.com/soup" }] }
{ "version": 1, "parts": [{ "kind": "text", "text": "Tomato soup ..." }] }
{ "version": 1, "parts": [{ "kind": "text", "text": "Dec 12 Concert ...", "from": "file" }] }
{ "version": 1, "parts": [{ "kind": "file", "type": "image/jpeg" }, { "kind": "file", "type": "image/jpeg" }] }
{ "version": 1, "parts": [{ "kind": "file", "type": "application/pdf" }, { "kind": "text", "text": "..." }] }
{ "version": 1, "parts": [{ "kind": "file", "type": "text/calendar" }] }
```

- The file of part *n* is called `<n>` with the ending that a fixed table gives its type. `item.json` holds no path and no file name, so there is none to follow.
- `from` says that a text was the content of a text file.
- **A later kind** needs a line for the type in the table on both sides, and a screen. The app passes over a part that it does not know and uses the others. An item in which it knows nothing is deleted. When the meaning of something that exists changes, the version goes up, and the app deletes an item of a version that it does not know.
- When an item has several kinds, a link counts first, then a PDF or a calendar file, then a text of three or more lines, then pictures. A text of three or more lines beside a PDF goes with it. A shorter one beside a file or pictures is a caption. When a browser hands over a PDF or a calendar file and its address, the file counts.
- A text file is read as UTF-8 or UTF-16, and otherwise with the one byte for each character of older Windows programs. A file with zeros in it is no text, and the sheet says "OpenSlate cannot read this file."
- A PDF and a calendar file are copied as they are. The extension does not look into them, and the app finds out whether they are real. A calendar that comes as text is a calendar file for the app too.
- Some apps share a page as text, its title with the address beside it. The app treats a text with exactly one address as a link only when nothing but a title goes with it: one line of at most 120 characters, without a second sentence and without several amounts. Every other text stays a text with all its words, because they may be the recipe. Its one address becomes the source link of the recipe in the review.

### 2.3 Limits

| What | Limit | Why |
|---|---|---|
| Link | 1, 2048 characters | |
| Text | 256 Ki characters | The same limit as for a text that is pasted into the import |
| PDF | 1, at most 20 MB | The limit of Import events, which reads the first 30 pages |
| Calendar file | 1, at most 5 MB | The limit of a subscribed calendar |
| `item.json` | 1 MB | |
| Pictures | 6, each at most 100 MB and 110 megapixels before | |
| A saved picture | JPEG, longest side 3072 pixels, at most 20 MB | Enough to read small print |

The size of a file is known before anything of it is copied. The copy is made by the file system and is never in our memory.

An extension gets much less memory than an app [1]. So ImageIO makes the small picture from the file without the full one in our code, one picture after the other. Some formats can only be decoded whole inside ImageIO, which is why there is a limit in pixels. Only a device shows how much memory that takes: on a Mac the whole process had a peak of 151 MB for a HEIC of 12 megapixels and 205 MB for a PNG of 108. This has to be measured on a device, and the limit set from it, before a store build has the extension. The new JPEG has no place, no time and no camera in it.

### 2.4 What the sheet says

| Case | Text |
|---|---|
| Saved | Now open OpenSlate to check and save it. |
| A kind that it cannot use | OpenSlate takes web links, text, pictures, PDFs and calendar files. |
| More than 6 pictures | OpenSlate can take up to 6 pictures at a time. |
| More than one file, or a file and pictures | OpenSlate can take one file at a time. |
| Too long or too large | This text is too long for OpenSlate. / This link is too long for OpenSlate. / This picture is too large for OpenSlate. / This file is too large for OpenSlate. |
| Damaged | OpenSlate cannot read this picture. / OpenSlate cannot read this file. |
| 20 items wait | Open OpenSlate first. What you shared before is still waiting there. |
| Anything else | This could not be saved. Please try again. |

iOS shows OpenSlate only for a web address, text, pictures, a PDF and a calendar file (`NSExtensionActivationRule`, a predicate, because the simple keys cannot name a PDF without every other file [2]). For a video or a Word file alone it is not in the list of apps, so there is no message. App Review rejects the rule that is always true [2], and we do not use it.

## 3. The app takes it over

`lib/share/` and `hooks/useSharedItems.tsx`. Without the extension the app asks the native module once whether it is there, and then has no listener, no timer, no look at the folder and no notice.

### 3.1 When it looks

At the start, when the household is loaded and onboarding is over, and each time the app comes back to the front. While an item waits for a good moment (3.2), the app asks every 1.5 seconds whether it has come. That reads no file. There is no timer when nothing waits.

An item that waits ends sleep mode and the screensaver, as a tapped notification does, so this works on the wall iPad too.

One limit: while OpenSlate stays active beside another app in Split View, a shared item comes at the next return and not at once.

### 3.2 When an item has to wait

`lib/share/places.ts` has the lists of the screens.

**It opens by itself** over every tab and over each screen where nothing can be lost: a recipe, the photos, the weather and most other settings.

**It asks first** where somebody may be typing: the pantry, the recipe ideas, the household, an import that the person has begun, and every other screen that is not listed. The same holds while a field anywhere has text that was not saved (`hooks/useUnsavedInput.ts`). A notice at the bottom says "1 shared item is waiting" with Open and Dismiss. Open puts the import over the screen, which is still there afterwards with everything in it. After Dismiss the notice stays away until the next return to the app.

**It waits without a notice** while

- a backup, a restore, an erase or a join is running (`lib/backup/busy.ts`), and on their screens and the one of the PIN;
- the PIN pad, a sheet, a form or a question is open, or the screensaver is up over a screen of the second kind;
- an import runs or photos are added, because its result opens over whatever is in front by then;
- onboarding is not over;
- a screen is open that goes back by itself when its work is done (Send to Kroger, a new calendar subscription), or the list of several recipes from one text, which a second text would replace.

Several items come one after the other, the oldest first. The next one comes when the import before it was saved or left.

**An import that stopped gives way.** The screen shows the advice for a pin, or why a link cannot be used, and the person then shares the page of the recipe. The new item takes the place of that import screen when the screen came from a shared item, nothing runs on it, and the person changed nothing. Text that was typed or changed, a running import, text that was read from a picture, pages that wait for Read and a review are never replaced. An item that was already waiting behind it does not replace it before the next return to the app, because nobody would have read the advice by then. The notice shows for it instead.

### 3.3 Once

The item stays in the folder until the import screen is open. The screen takes it with one rename into the app's caches. If the app ends before the rename, the next start shows the item; after it, nothing shows it again. If the app ends after the rename and before Save, what was shared is lost in OpenSlate and has to be shared again, as a text that was pasted into the import would be. What was taken and left in the caches is deleted at the next start.

When the rename fails, as on a full disk, the empty import screen closes and the app says once "The shared item could not be opened." The item stays in the folder and is passed over until the next start of the app.

The route carries the name of the item. It counts only for the item that the app itself has just offered, so a link from outside cannot open one.

### 3.4 Erase all data

It deletes the folder, the drafts and what is in the caches. If that fails, the person is told, and the next start deletes the rest before it looks for items. A build without the flag after one with it cannot reach the folder. An empty note in the app's own storage (`Library/Application Support/openslate-shared-items`, not in backups) tells it that there may be one, and Erase all data then says so, as for the widgets (docs/specs/widgets.md, 2.5). The next build that reaches the folder deletes it first.

### 3.5 Which import, and the switch

| What came | Where it opens | What happens there without a tap |
|---|---|---|
| A link | Recipe, from a web page | The page is fetched and the review opens |
| A calendar file | Import events | All its events are in the review |
| A PDF | Import events | Its text is read on the device. Events that are found are in the review |
| A text file | Import events | The same |
| Another text | Recipe or Import events, by the signs below. In doubt Recipe | The same, or the review of the recipe |
| Pictures | Recipe, from photos. They go on to Import events by themselves when their text passes the same test | One picture is read at once, several wait for Read |

**The signs** (`lib/share/guess.ts`), the first that fits:

1. A heading "Ingredients" (also in German, Spanish and French) is a recipe. "Ingredients must be nut free" is no heading.
2. A step such as "Bake" or "stir in" at the beginning of a sentence or of a part of it is a recipe. An invitation may have one.
3. Two amounts such as "2 cups" are a recipe, unless a line with a day and a time stands above them, together with a word such as "potluck", "sale" or "RSVP".
4. The words of an invitation or of a mail from school, a line with a day and a time, or an event that the reader of events finds, are for Import events. Days in German, Spanish and French count here, although the reader knows only English.

**The switch.** Both import screens have "Recipe" and "Events & more" at the top when they show something that was shared, except for a link and a calendar file, which can only be one of them. The review of a recipe, which opens by itself, has the line "Not a recipe? Look for events" instead. The switch takes the text as it is in the box at that moment, with every correction, and the pages of the pictures with it, so nothing is read twice. The new screen takes the place of the old one (`lib/share/move.ts`), and both save nothing before their own button, so nothing is imported twice. Only the text goes along: when the review holds a correction or an answer of the AI service, the switch asks before it drops them. What was moved is never replaced by the next shared item, which waits.

**Without AI** (`aiInThisBuild()` is false, the switch in Labs is off, or there is no key) everything in the table works the same. Chores and list items are found only by the AI service. When the reader on the device finds no event, the content stays in the box with one sentence: "No events were found. Each one needs a date, and a time or a title on the same line.", or, in a build with AI that is not set up, "No events were found. Finding chores and list items needs AI, which a parent can set up in Settings."

**With AI** nothing goes out by itself. Import events shows its usual buttons, and the consent, the sheet with exactly what is sent, and the PIN are those of docs/specs/event-import.md, 2.1. A shared picture can be chosen there as "Shared photo". It stays only when there is a service that could read it, and is deleted when the screen closes or the app goes to the background.

**Files that cause trouble.**

- PDF: a scan, a protected, a broken and a too large one each have their sentence of Import events, and a text that came beside the PDF stays in the box. Of more than 30 pages the first 30 are read, and a note says so.
- Calendar file (`lib/event-import/calendar-file.ts`, with the parser of the subscribed calendars): at most 200 rows.
  - Single events and series that fit into one repeating event come first, the next ones first. A note says how many events of the file are not shown.
  - A series is one repeating event when OpenSlate would show it on the same days as the file, which is tried out for 400 days. It begins on the first day that is really shown, also when the file leaves out or moves its first day, so that the check for duplicates finds it again. Its end (UNTIL) is always the end of the last day on which it can begin, because the calendars of the device know only the day.
  - The days of every other series share the rows that are left, the short ones first. A series that ends within 400 days is shown to its end when there is room, one that goes on for at most 60 days. Days before today are left out. Where a series was cut, its last row says so, and the note names the series with that day, at most three of them.
  - Reading the series stops after 2 seconds. What was not read by then counts as not shown. The screen says "Reading..." before it begins.
  - An event with a time zone that nobody knows has "Check the time." beside it. A file that cancels events changes nothing and says so.
- What is on the calendar already is found by the check of Import events (title and start, for a series those of its first day) and is not ticked. It looks at the OpenSlate calendar and the chosen calendar of the device, not at subscribed calendars.
- A calendar of the device cannot leave out single days of a series. Such an event can only be added to the OpenSlate calendar, and the message after Add says so.

### 3.6 What is not trusted

Everything in the folder, and everything that another app shares:

- Names must have exactly the form of 2.1. Links in the file system are not followed. Files with another ending or that are too large are deleted.
- The version, the kinds, the sizes and the number of parts are checked again in the app (`lib/share/item.ts`).
- A link goes through the same rules as a typed one (only `https`, no addresses of the home network; PRIVACY.md, item 4). Pinterest is never asked: a pin shows the usual advice to open it and share the page of the recipe.
- Logs hold the step and the class of an error, never content.

### 3.7 Who may share

Importing a recipe or events has no PIN today, also not on a shared display, and sharing opens the same screens. So a child can share exactly what a child can import by hand. Sending pictures or text to an AI provider still needs a parent in the app.

## 4. Opening the app from the sheet

**There is no supported way, so the sheet asks the person to do it.**

- "A Today widget (and no other app extension type) can ask the system to open its containing app by calling the `openURL:completionHandler:` method" [1a].
- `NSExtensionContext.open`: "In iOS, the Today and iMessage app extension points support this method." [3]
- An engineer of Apple in the developer forums: "There's no supported way for you to launch your app directly from App Extensions, except Today and Widgets" [4].

Some apps find the application object through the responder chain and call it. Extensions have no access to that object by Apple's rules [1a], and we do not do it. `lib/no-cloud-code.test.ts` refuses such code.

Possible later, and not built: a local notification from the extension that opens the app with a tap.

## 5. The target

### 5.1 The plugin

`modules/openslate-share/app.plugin.js`, with the helpers that it shares with the widgets in `modules/extension-target.js`. A plugin of our own and not a package, for the reasons in docs/specs/widgets.md, 3.1. In addition, `expo-share-intent`, which we looked at, looks for the application object in the responder chain and opens the app with it, which section 4 rules out, and writes details of what was shared to the system log.

With `OPENSLATE_SHARE=1` it adds the target `OpenSlateShare` (bundle identifier: that of the app plus `.share`), the App Group, and the key `OpenSlateShareGroup` in both Info.plist files. This key is not the one of the widgets, so a build with one of the two flags does not start the code of the other. The extension runs from iOS 15.1 on, as the app does. It claims the App Group and nothing else.

`OPENSLATE_SHARE` and `OPENSLATE_WIDGETS` do not depend on each other. Without both the project is the same as before.

### 5.2 Scripts

`scripts/ios-device-install.sh` passes the flag on. `scripts/ios-install-checks.sh` has one table of the extensions, and checks each one before and after the build: there only with its flag, one App Group and no other entitlement, the same version as the app.

### 5.3 What the first signed build creates at Apple

**This needs a clear yes from the owner first.** The install script lets Xcode change the account.

| Entry | What |
|---|---|
| App ID `com.openslate.app.share` | New, with the capability App Groups |
| App Group `group.com.openslate.app` | New, unless the widgets have created it |
| App ID `com.openslate.app` | App Groups is turned on and the group assigned, unless the widgets have done it |
| Development profiles | One new for the extension, one renewed for the app |
| Store profiles | The same two, made by EAS in the first store build with the flag |

The trap with EAS in docs/specs/widgets.md, 3.3 holds here too: a store build without the flags turns App Groups off again.

## 6. Tests

| What | Where |
|---|---|
| The project with each flag, both and none | `modules/openslate-share/plugin.test.ts`, `modules/openslate-widgets/plugin.test.ts` |
| The folder, the input and the pictures in Swift, on a Mac | `modules/openslate-share/swift.test.ts` |
| The content, the order and the moments | `lib/share/*.test.ts` |
| From a shared item to the review, on the real screens | `integration/journeys/shared-items.test.tsx`, `integration/journeys/shared-documents.test.tsx` |
| Calendar files | `lib/event-import/calendar-file.test.ts` |
| Install script | `lib/ios-install-checks.test.ts` |

**Only a signed build on a device shows:** the App Group itself, file protection while the device is locked, what the other apps really hand over, and the memory of the extension with large pictures. A simulator build without signing has no App Group, so its sheet can only say that it could not save.

### 6.1 Test sheet for a device

Make a build with `OPENSLATE_SHARE=1`. The first signed one needs the yes of section 5.3. Send yourself an email with a PDF that has dates in its text, a calendar file (`.ics`) and a photo of a schedule. Each step ends with "Now open OpenSlate to check and save it." Then open OpenSlate.

| # | Do this | This should happen in OpenSlate |
|---|---|---|
| 1 | Mail: touch and hold the PDF, Share, OpenSlate | Import events shows the events of the PDF |
| 2 | Mail: the same with the `.ics`. If a tap opens the calendar preview of iOS instead, save the file to Files first | The review shows all events. Tap Add, look at the calendar, then Undo |
| 3 | Mail: select a few lines with dates, Share, OpenSlate | Import events. Tap "Recipe" and back: the text is the same |
| 4 | Mail: Reply arrow, Print, then the share button of the preview, if there is one | If OpenSlate is in the list, the same as in 1. Write down whether the button is there |
| 5 | Files: share the PDF, the `.ics`, a `.txt` file, a Word file | The first three open Import events. For the Word file OpenSlate is not in the list. Write down if it is missing for one of the others |
| 6 | Safari: share a page with a recipe. Then open Options in the share sheet, choose PDF, and share again | First the recipe. Then Import events with the text of the PDF; "Recipe" takes it to the recipe import |
| 7 | Notes: share a note with a recipe as Send Copy, then another one with dates | The review of the recipe, with "Not a recipe? Look for events". Then Import events |
| 8 | Google Docs: three dots, Share & export, Send a copy, PDF | Import events |
| 9 | Photos: share the photo of the schedule, then one of a recipe | The first goes on to Import events by itself. The second stays in the recipe import |
| 10 | Share step 2 once more | The events that are there already are not ticked and say "Already on your calendar" |
| 11 | Share a PDF with a password, and a scan | One sentence each, and nothing is lost |
| 12 | Turn on airplane mode and do 1 and 2 | The same as before |
| 13 | Share a PDF of almost 20 MB and a photo of 48 megapixels | The sheet must not vanish without a message |
| 14 | Only with AI set up: after 1, tap "Back to the text", then "Read the text with ..." | The sheet shows the text first. Nothing is sent before "Send text" |

## 7. Sources

1. Apple, App Extension Programming Guide, [Creating an App Extension](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionCreation.html), memory limits. 1a: the same guide, [Understand How an App Extension Works](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionOverview.html).
2. The same guide, [Handling Common Scenarios](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionScenarios.html), activation rules.
3. Apple, [NSExtensionContext open(_:completionHandler:)](https://developer.apple.com/documentation/foundation/nsextensioncontext/open(_:completionhandler:)).
4. Apple Developer Forums, [thread 773342](https://developer.apple.com/forums/thread/773342).
5. Apple, iPhone User Guide, [Download email attachments](https://support.apple.com/guide/iphone/iph7fe7a50a7/ios).
6. Apple, iPhone User Guide, [Print emails](https://support.apple.com/guide/iphone/iph847a4e5a2/ios). It does not mention a PDF.
7. People in the Apple Support Community, not Apple: [thread 256143642](https://discussions.apple.com/thread/256143642), [thread 256168141](https://discussions.apple.com/thread/256168141).
8. A developer in the Apple Developer Forums, not Apple: [thread 741211](https://developer.apple.com/forums/thread/741211).
9. Apple, iPhone User Guide, [Safari: save a web page](https://support.apple.com/guide/iphone/ipha9ed5131c/ios).
10. Apple, iPad User Guide, [Export or print notes](https://support.apple.com/guide/ipad/ipad50c393a8/ipados).
11. People in the Google Docs Community, not Google: [thread 416582961](https://support.google.com/docs/thread/416582961), [thread 264517043](https://support.google.com/docs/thread/264517043).
