# Share to OpenSlate (iOS Share extension)

Issue [#152](https://github.com/KurtLehnardt/OpenSlate/issues/152). A recipe link, a text or pictures that somebody shares from Safari, Notes, Photos or another app open in the recipe import of OpenSlate. It is off unless a build is made with `OPENSLATE_SHARE=1`.

## 1. In short

1. The person taps Share in another app and chooses OpenSlate. A small sheet of ours saves what was shared and says "Now open OpenSlate to check and save it." It cannot open the app (section 4).
2. When OpenSlate starts or comes back to the front, it opens the matching import screen with the content in it: a link in "From a web page", a text in the text import, pictures in the photo import.
3. From there everything is as if the person had entered it by hand. Nothing is saved before the review and its Save button.

The extension has no network code, does not open the database and does not touch the file of the widgets. `lib/no-cloud-code.test.ts` checks the imports and the names that its Swift files may use.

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
{ "version": 1, "parts": [{ "kind": "file", "type": "image/jpeg" }, { "kind": "file", "type": "image/jpeg" }] }
```

- The file of part *n* is called `<n>` with the ending that a fixed table gives its type. `item.json` holds no path and no file name, so there is none to follow.
- **Later kinds (#185: PDF, mail, event content)** need a line for the type in the table on both sides, and their own screen. The app passes over a part that it does not know and uses the others. An item in which it knows nothing is deleted. When the meaning of something that exists changes, the version goes up, and the app deletes an item of a version that it does not know.
- When an item has several kinds, a link counts first, then a text of three or more lines, then pictures. A short text beside pictures is a caption. Some apps share a page as text, its title with the address beside it. The app treats a text with exactly one address as a link only when nothing but a title goes with it: one line of at most 120 characters, without a second sentence and without several amounts. Every other text goes to the text import with all its words, because they may be the recipe. Its one address becomes the source link of the recipe in the review.

### 2.3 Limits

| What | Limit | Why |
|---|---|---|
| Link | 1, 2048 characters | |
| Text | 256 Ki characters | The same limit as for a text that is pasted into the import |
| `item.json` | 1 MB | |
| Pictures | 6, each at most 100 MB and 110 megapixels before | |
| A saved picture | JPEG, longest side 3072 pixels, at most 20 MB | Enough to read small print |

An extension gets much less memory than an app [1]. So ImageIO makes the small picture from the file without the full one in our code, one picture after the other. Some formats can only be decoded whole inside ImageIO, which is why there is a limit in pixels. Only a device shows how much memory that takes: on a Mac the whole process had a peak of 151 MB for a HEIC of 12 megapixels and 205 MB for a PNG of 108. This has to be measured on a device, and the limit set from it, before a store build has the extension. The new JPEG has no place, no time and no camera in it.

### 2.4 What the sheet says

| Case | Text |
|---|---|
| Saved | Now open OpenSlate to check and save it. |
| A kind that it cannot use | OpenSlate can take a web link, text or pictures. |
| More than 6 pictures | OpenSlate can take up to 6 pictures at a time. |
| Too long or too large | This text is too long for OpenSlate. / This link is too long for OpenSlate. / This picture is too large for OpenSlate. |
| Damaged picture | OpenSlate cannot read this picture. |
| 20 items wait | Open OpenSlate first. What you shared before is still waiting there. |
| Anything else | This could not be saved. Please try again. |

iOS shows OpenSlate only for a web address, text and pictures (`NSExtensionActivationRule`). For a video or a PDF alone it is not in the list of apps, so there is no message. App Review rejects the rule that is always true [2], and we do not use it.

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

### 3.5 What is not trusted

Everything in the folder, and everything that another app shares:

- Names must have exactly the form of 2.1. Links in the file system are not followed. Files with another ending or that are too large are deleted.
- The version, the kinds, the sizes and the number of parts are checked again in the app (`lib/share/item.ts`).
- A link goes through the same rules as a typed one (only `https`, no addresses of the home network; PRIVACY.md, item 4). Pinterest is never asked: a pin shows the usual advice to open it and share the page of the recipe.
- Logs hold the step and the class of an error, never content.

### 3.6 Who may share

Importing a recipe has no PIN today, also not on a shared display, and sharing opens the same screens. So a child can share exactly what a child can import by hand. Sending pictures or text to an AI provider still needs a parent in the app.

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
| From a shared item to the review, on the real screens | `integration/journeys/shared-items.test.tsx` |
| Install script | `lib/ios-install-checks.test.ts` |

**Only a signed build on a device shows:** the App Group itself, file protection while the device is locked, the sheet in Safari, Pinterest, Notes and Photos, and the memory of the extension with large pictures. A simulator build without signing has no App Group, so its sheet can only say that it could not save.

## 7. Sources

1. Apple, App Extension Programming Guide, [Creating an App Extension](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionCreation.html), memory limits. 1a: the same guide, [Understand How an App Extension Works](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionOverview.html).
2. The same guide, [Handling Common Scenarios](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionScenarios.html), activation rules.
3. Apple, [NSExtensionContext open(_:completionHandler:)](https://developer.apple.com/documentation/foundation/nsextensioncontext/open(_:completionhandler:)).
4. Apple Developer Forums, [thread 773342](https://developer.apple.com/forums/thread/773342).
