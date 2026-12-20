# OpenSlate Privacy Policy

Effective date: 2026-12-20

OpenSlate is an open-source family organizer: calendar, tasks and rewards, lists, meals and recipes. This repository holds two separate products:

- **The iPhone and iPad app** (`apps/mobile`). Part 1 below covers it.
- **The web app** (`apps/web`, built on Supabase and Vercel). Part 2 below covers it. It is a different product with different data handling.

This policy was written by reading the source code, not from a template. If the code and this policy ever disagree, that is a bug: please [open an issue](https://github.com/KurtLehnardt/OpenSlate/issues).

Contents:

- [Part 1: the iPhone and iPad app](#part-1-the-iphone-and-ipad-app)
- [Part 2: the web app](#part-2-the-web-app)
- [Changes to this policy](#changes-to-this-policy)
- [Contact](#contact)
- [Change history](#change-history)
- [For maintainers: update this policy when these ship](#for-maintainers-update-this-policy-when-these-ship)

---

## Part 1: the iPhone and iPad app

### The short version

- Everything you enter stays on your device, in a local database, unless you share a backup or send an issue report. There is no OpenSlate account and no sign-in to OpenSlate. The only sign-in is to your own Kroger account, on Kroger's page, if you turn on the Kroger Labs feature (with your own Kroger developer app, or with Sign in with Kroger, item 7).
- The developer runs no server for this app and the app sends nothing to the developer, except Sign in with Kroger (item 7 below): if you use it, your device's IP address and the Kroger sign-in code, its code verifier and the refresh token pass through the developer's token server, which stores none of them, and its host (Vercel) may log your IP address. Apart from that, the developer sees only what someone chooses to post in a GitHub issue and, if you turned on Share With App Developers in iOS, the crash reports and usage statistics Apple provides.
- No analytics, no advertising, no tracking, no crash reporting, no remote push notifications.
- Reminders are scheduled on the device itself.
- The app contacts the internet only when you ask it to, with two exceptions: a calendar you subscribe to and, if you turn on Weather, the weather forecast are each refreshed automatically while the app is open (when it comes to the front and at most every 30 minutes for a calendar, at most once an hour for the forecast), never in the background or when the app is closed. What you ask for is a link you tap, a web page address you enter to import a recipe, a calendar address you enter to subscribe to a calendar, or a reward picture address saved by an earlier version of the app or a restored backup. If you turn on the Kroger Labs feature (off by default), it also contacts Kroger when you tap Search on a shopping list: the item names on that list and your chosen store go straight from your device to Kroger, and your Kroger sign-in details stay in the iOS Keychain on the device. If you use "Sign in with Kroger" instead of your own Kroger developer app, the sign-in code and the renewal token also pass through the OpenSlate token server, which stores neither, and the server's host may log your device's IP address (item 7 below). If you turn on Weather (off by default), it also contacts Open-Meteo, a free weather service that needs no account: the coordinates of the place you chose, rounded to two decimal places, go from your device to Open-Meteo at most once an hour while the app is open (a try that fails counts, and the app does not try again by itself for an hour), and never in the background. Photos, videos, recipe photos and reward pictures you choose from your device stay on the device. They leave it only inside a backup file that you make with "Include photos" turned on and then choose to share. When you import a recipe from a photo, the text is read on the device and the photo is not uploaded or kept. The full list is in [What the app sends over the network](#what-the-app-sends-over-the-network).
- You can erase everything at any time.

### What the app stores on your device

You type all of this in yourself. None of it is collected from anywhere else.

- **Household:** household name, time zone, and optional sleep hours.
- **Family members:** each member's name, role (admin, member or child) and color. Names can be real names, including children's names.
- **Calendar events:** title, notes, start and end time, a free-text location, reminder time, repeat rule.
- **Calendar subscriptions:** for each calendar you subscribe to (More, Calendar subscriptions): its web address, the name and colour you chose, which family members it is for (or none, meaning the whole family), whether it is shown, and, on this device only, when it was last updated or why it could not be (that update status is not in backups). **The address may be a secret:** the "secret address in iCal format" that Google Calendar gives you lets anyone who has it read that calendar. It is stored on the device and included in backups like the rest of your data, shown in the app only as its host (for example `calendar.google.com`) until you tap Show address, and never written to a log. The app also keeps the last copy it downloaded of each calendar, in the app's own database on the device, so the events show without a connection. That copy is not part of a backup. It is deleted when you remove the calendar, when you restore a backup and when you erase all data. The events in a subscribed calendar are only shown; they are not copied into your own events, and the app never writes to the calendar you subscribed to.
- **Tasks and rewards:** task titles, notes, categories, repeat rules, star values, who completed what and when (and who marked it done, when one member marks a chore done for another), reward titles, notes, star costs, an optional reward picture (a built-in icon, or a picture you chose from your device, kept in the app's own storage on the device), and redemptions.
- **Lists:** list names and list items.
- **Meals and recipes:** meal plan entries, recipe titles, descriptions, ingredients, instructions, tags, an optional recipe photo (see Recipe photos below) and an optional source link (the web page a recipe came from). A recipe you import from a web page keeps that page's address as its source link, which you can edit or clear before you save and at any time after. You can also type a source link yourself; only `https://` and `http://` addresses are accepted. The source link is stored on the device like the rest of the recipe and is included in backups. Recipes imported by an earlier version kept the address on a last line of the description (`Source: ...`); the app copies that address into the source link and leaves the description as it was.
- **Pantry:** item names, quantities, units, categories and expiry dates.
- **Recipe photos (a picture on a recipe):** a recipe can have one photo, chosen with the iOS photo picker on the recipe form (Add photo, Change photo, Remove photo). The app shrinks it on the device to a JPEG of at most 1600 pixels on its longest side, which drops the picture's location and camera details, and copies it into the app's own storage on the device (the `recipe-images` folder) only when you save the recipe. The recipe holds only the file's name. The photo is shown on the recipe, in the recipe lists and in the meal picker. It makes no network request and is never uploaded. A photo you replace or remove, or that belongs to a recipe you delete, is not deleted at once: it is moved to the same hidden folder as photos and kept for 30 days, then deleted. It leaves the device only inside a backup file with photos that you make and choose to share (see [Backups](#backups)). The app's storage is part of the app's data that iOS may include in an iCloud or computer backup of the device.
- **Recipe photos (import from a photo):** a picture you choose or take to import a recipe is read on the device only (see [Permissions the app uses](#permissions-the-app-uses)). The app makes a temporary copy that the system picker or camera hands it, reads the text in it, and deletes the copy as soon as the reading is done, whether or not it worked. The picture is never saved in the app, in a recipe or in a backup, and is never uploaded. Only the recipe text you check and save is kept. (If you also want a photo on the recipe, add it yourself with Add photo on the recipe form.)
- **Photos and albums:** album names, which albums the screensaver shows, and for each photo or video its album, size, length, the date it was taken, an optional caption and its order. The photo and video files are copied into the app's own storage on the device and stay there. They are never uploaded anywhere. They leave the device only inside a backup file with photos that you make and choose to share (see [Backups](#backups)). The screensaver can play the videos in the albums it shows. They play on the device with the system video player, start muted, and make sound only if you tap the speaker button on the screensaver. Playing a video makes no network request and records nothing.
- **Device settings:** which member is using this device, whether setup is finished, your color theme, when you last made a backup, whether backups include photos, your notification choices (reminder lead time, daily task summary time, quiet hours), the weather choices (whether weather is on, the place you picked and the temperature unit), the last weather forecast (kept so it shows without a connection), and a random device identifier that is created when the database is created. The identifier is never sent anywhere.
- **Change bookkeeping:** a local log of which rows changed (table, row id, insert/update/delete, time) with no content. It exists for a future sync feature and is erased with everything else.

The database is a SQLite file named `openslate.db` in the app's private storage, which other apps cannot read. The app does not add its own encryption to this file; it relies on iOS's protection of app storage and on your device passcode.

### Security PIN, Face ID and the Keychain

- The optional Security PIN is never stored as typed. The app stores a salted hash of it (PBKDF2-SHA256, 1,200 iterations, random 16-byte salt) in the **iOS Keychain**, not in the database. The Keychain and the wrong-PIN lockout protect it.
- The Keychain also holds the count of wrong PIN attempts, the current lockout timer, and the time of the last "Forgot PIN?" reset (shown to admins as a notice).
- These Keychain items are set to "when unlocked, this device only". iOS does not copy them to iCloud Keychain or move them to another device.
- "Forgot PIN?" asks iOS to confirm it is you, with Face ID, Touch ID or your device passcode. iOS does the check. The app only learns "yes" or "no". It never sees or stores your face, fingerprint or device passcode. Face ID is used for nothing else.
- **Kroger Labs feature (off by default):** only if you turn it on and connect, the Keychain also holds your Kroger client id, client secret, sign-in access token, sign-in refresh token, the access token's expiry time, and which Kroger app issued the tokens (whether you connected with Sign in with Kroger or with your own developer app, and that app's public client id; Keychain item `openslate.kroger_token_issuer`). With "Sign in with Kroger" there is no client id or secret on the device, only the sign-in tokens, the expiry time and which Kroger app issued them. They are set to "when unlocked, this device only", are never put in an OpenSlate backup file (and, being "this device only", an iOS device backup does not carry them to another device), and are deleted by Disconnect and by Erase all data. The app does not write any other Keychain items.

### Notifications

- Reminders (event reminders and a daily task summary) are **local notifications** scheduled on your device. They do not use Apple's push service, and no server is involved.
- The app asks iOS for notification permission only when you turn a notification option on (during setup or in Settings). You can change this in iOS Settings at any time.
- A notification shows text from your own data: an event title and time (and its location, if you entered one), or the first few task titles for the day. Anyone who can see your lock screen can see that text unless you hide previews in iOS Settings.
- The app never asks iOS for a push token and has no server that could send remote push notifications.

### Permissions the app uses

| Permission | Why | When |
|---|---|---|
| Notifications | Local reminders and the daily task summary | Only when you turn a notification option on |
| Face ID | Confirm it is you for "Forgot PIN?" | Only when you tap "Forgot PIN?" |
| Photo picker (not a permission) | Choose photos and short videos to add to an album on the Photos screen, choose a photo of a recipe to read its text, or choose a photo to put on a recipe | Only when you tap "Add photos", "Choose a photo" on the recipe photo import screen, or "Add photo" or "Change photo" on the recipe form. The app opens the iOS photo picker and receives only the photos and videos you choose |
| Calendars (full access) | Show events from the calendars on your iPad (iCloud, and any Google, Outlook or Exchange account you added in iPad Settings), and save, change or delete events in them | Only after you allow it, when you tap "Allow calendar access" in More, Calendars. iOS asks once. You can change this in iOS Settings. Nothing is shown until you choose calendars |
| Camera | Take a photo of a printed recipe or a recipe card to read its text | Only when you tap "Take a photo" on the recipe photo import screen. iOS asks the first time. You can change this in iOS Settings |

The app does not use your location, microphone, contacts, health data, or advertising identifier, and it does not ask for those permissions. It reads your iPad's calendars only after you allow it (see the next paragraph). The app opens the camera only when you tap "Take a photo" while importing a recipe from a photo. That picture is read on the device to find its text and is then deleted: it is not saved to your photo library, not stored in the app and not uploaded. Choosing a backup file to restore, or a picture for a reward, uses the iOS file picker, which gives the app only the file you pick.

**Calendars.** Calendar data is read and written on this device only: it is never sent to OpenSlate or to anyone else by OpenSlate. Only after you allow it in More, Calendars, OpenSlate reads the events of the iPad calendars you choose (their title, time, place, notes, repeat and calendar colour) through Apple's EventKit, for the days on screen, and shows them next to OpenSlate's own events. If you pick a calendar when you create or edit an event, OpenSlate saves, changes or deletes that event in that calendar through EventKit. The events are not copied into OpenSlate's database and are not in OpenSlate backups. OpenSlate keeps only your choices: which calendars to show, which family member each belongs to, and the calendar new events start on; these are in the backup file. The iPad syncs its own accounts (iCloud, Google, Outlook, Exchange) as it always did; OpenSlate does not sign in to them, holds no tokens for them and makes no network request for them. If you do not allow access, or turn it off in iOS Settings, the app works as it did before.

The app opens the iOS system photo picker only when you tap "Add photos" on the Photos screen. The picker is a screen run by iOS, so the app does not ask for access to your whole photo library and does not see it. The app receives only the photos and videos you choose (a video can be at most 120 seconds long and 200 MB), copies those into its own storage on the device, and the copies stay on the device. They are never uploaded. They leave the device only if you put them in a backup file with "Include photos" and share that file yourself. When you add a photo to a recipe, the same picker is used: the app receives only the one photo you choose, shrinks it on the device and keeps it only if you save the recipe. When you import a recipe from a photo, the same picker is used. The app copies the one picture you choose into a temporary folder, reads the text in it with Apple's text recognition (Vision) **on the device, with no network request**, and deletes the copy straight away. Large pictures are shrunk while they are opened, so they do not fill the device's memory. Nothing from the picture except the recognised text is kept, and that text is only put in the recipe form for you to check. It is saved only if you tap Save Recipe, and then it is stored like any recipe you typed. It works in airplane mode.

### What the app sends over the network

Today the app makes network requests only in these cases. You start all of them, except two that the app also repeats by itself while it is open: a calendar you subscribed to (item 6), and, if you turned Weather on, the forecast (item 8).

1. **Report an issue** (Settings, About). You fill in a short form. If you tap the button to open GitHub, the app opens `github.com/KurtLehnardt/OpenSlate/issues/new` in an in-app browser with your text already filled in. The text is part of the page address, so GitHub receives it when the page loads, even before you press Submit. The issue is created, and made public in this open-source repository, only when you press Submit on GitHub. The form also includes a diagnostics block that you can read and edit before you open GitHub: app version and build, iOS version, "iPhone" or "iPad", database schema number, theme name, and feature switches (all "off" today). It contains none of your household data. You can use the Share button instead, which hands the same text to the iOS share sheet and sends nothing by itself. GitHub's own privacy statement applies to anything you send to GitHub.
2. **Privacy Policy link** (Settings, About). Opens this document on GitHub in your browser.
3. **Reward picture address (older rewards only).** The reward form no longer accepts a web address. A reward made by an earlier version, or restored from a backup, can still hold one. The app then downloads that picture from that address to show a thumbnail, and the server that hosts the picture can see your device's IP address and that request. Pictures you choose from your device and the built-in icons make no network request.

4. **Import a recipe from a web page** (Recipes, Import, From a web page). You type or paste a web address and tap Continue. The app then downloads that one page **directly from the website, from your device**. Nothing goes through the developer or any server of ours.
   - What the site can see: the request for the page, your device's IP address, and a User-Agent that reads `OpenSlate/<app version> (recipe import; +https://github.com/KurtLehnardt/OpenSlate)`. The app sends no cookies, no login, and none of your household data. The website's own privacy policy applies to its logs.
   - Only secure (`https`) addresses are fetched. The app refuses, on the device, addresses with a user name or password, a port other than 443, a number instead of a name (IP addresses, in any spelling), `localhost`, and names ending in `.local`, `.localhost`, `.internal` and similar. If the site redirects you, up to five times, every new address has to pass the same rules. These checks look at the address as written. They do **not** look up where a name points: a public-looking name that has been set up to point at an address inside your home network is not blocked.
   - The app waits at most 15 seconds, reads at most 2 MB, and accepts only web pages (HTML). You can tap Cancel while it works.
   - The page is read on your device and the app keeps no copy of it. The recipe is stored only if you tap Save Recipe after checking it, and then it is stored like any recipe you typed, with the page address as its source link. The app does not download pictures from the page. iOS may keep a copy of the downloaded page in the app's normal web cache on the device (private to the app, cleared by iOS when it needs space and when you delete the app); the app does not read it again. On Android, which this policy does not otherwise cover, the HTTP library (OkHttp) may likewise keep a copy in its disk cache in the app's private storage.
   - Links to Pinterest are never fetched. Pinterest's terms do not allow apps to read its pages, so the app recognises a pin link (pinterest.com, regional Pinterest sites, pin.it) from the text you typed, sends no request to Pinterest, and tells you to open the pin, tap through to the original recipe website and share or copy that link instead.
5. **A recipe's source link** (Recipes, a recipe). If a recipe has a source link and you tap it, the app opens that page in an in-app browser (or, if that fails, your default browser), like a link in any other app. The website sees a normal visit from your device. The app opens nothing until you tap, and only `https://` and `http://` addresses. An `http://` page is not encrypted in transit, like any `http://` page in a browser.
6. **Subscribe to a calendar** (More, Calendar subscriptions, Subscribe to a calendar). You paste the address of an iCal (ICS) calendar, for example the secret iCal address from Google Calendar, an iCloud public calendar link, an Outlook published calendar, or a school or team calendar. A `webcal://` address is changed to `https://`. The app downloads the calendar **directly from that address, from your device**, once when you subscribe, again when it is older than 30 minutes and the app comes to the front, every 30 minutes while the app is open, and when you tap Refresh. It never refreshes in the background. Nothing goes through the developer or any server of ours, and the app sends nothing to the calendar's server except the request itself.
   - What the site can see: the request for the calendar (which includes the address you pasted), your device's IP address, and a User-Agent that reads `OpenSlate/<app version> (calendar subscription; +https://github.com/KurtLehnardt/OpenSlate)`. When it has a saved copy, the app also sends the `ETag` and `Last-Modified` values the site gave it, so the site can answer that nothing changed. The app sends no cookies, no login, and none of your household data. The calendar's own privacy policy applies to its logs.
   - The same address rules as the recipe import: only secure (`https`) addresses, none with a user name or password, a port other than 443, an IP address, `localhost` or an internal name, checked again at every redirect (up to five). A plain `http://` address is refused. As with the recipe import, the name is checked and not where it points.
   - The app waits at most 15 seconds, reads at most 5 MB, and accepts only calendar files (not web pages). You can only read the calendar: nothing is written back to Google, iCloud, Outlook or any other service.
   - The address, and the last copy of the calendar, are stored on the device as described under Calendar subscriptions above.

7. **Kroger grocery cart (Settings, Labs, off by default).** Nothing is sent to Kroger unless you turn on Labs, Kroger grocery cart, and connect. There are two ways to connect. **Sign in with Kroger** (offered only in builds that have the OpenSlate token server) uses your normal Kroger account and the OpenSlate project's Kroger app. **Your own Kroger developer app** (under Advanced, or the only way in builds without the token server) uses the client id and secret of an app you registered at developer.kroger.com. After you connect, the app contacts Kroger only when you ask it to. Searches and cart adds go from your device directly to Kroger in both ways.
   - **Connect:** Kroger's own sign-in page opens in a system sheet, and you sign in to Kroger there. The app never sees your Kroger password. With your own developer app, the app sends Kroger your client id and secret, a one-time code and a code verifier, only to `api.kroger.com`, to get sign-in tokens, and nothing goes through any server of ours. With Sign in with Kroger, the one-time sign-in code, the code verifier and the refresh token go from your device to the OpenSlate token server (a route of the OpenSlate web app, run by the maintainer), which adds the project's client secret, passes them to `api.kroger.com` and returns the new tokens to your device. The token server itself stores none of this: it does not store or log the code, the verifier or any token, and it never receives your list, your store, a ZIP code, a product or a quantity. It does receive your device's IP address with every request, and like any website host, its host (Vercel) may log your IP address and the time of the request in its own request logs. Either way, the tokens are renewed automatically while the app is used.
   - **Choose a store:** the ZIP code you type is sent to Kroger to list nearby stores. The ZIP code is not saved. The store you pick is saved on the device as its Kroger id and name only. Its address is shown in the list while you choose and is not saved. The saved store is not in OpenSlate backup files, but an iOS device backup (iCloud or a computer) includes the app's data, so it can be in one. It is removed by Disconnect and by Erase all data.
   - **Search:** when you open Send to Kroger on a shopping list and tap Search, the app sends Kroger the names of the unchecked items on that list, one search per item (at most 50), and your store's id. Product pictures are loaded from kroger.com, so Kroger also sees your device's IP address.
   - **Add to cart:** only after you tap the products you want, set the quantities and confirm, the app sends the chosen product codes and quantities to your own Kroger cart. The app never checks out and never buys anything. It can then open kroger.com/cart in your browser or the Kroger app.
   - **What the app keeps:** nothing that Kroger returns is saved. The products and the choices you make on the send screen are held in memory only, and are dropped when the send finishes or the app goes to the background. Kroger's terms do not allow the app to keep that data. Kroger's own privacy policy and terms apply to what Kroger receives.
   - **Limits:** each Kroger developer app has daily limits set by Kroger (for example 10,000 product searches). With Sign in with Kroger those limits are shared by everyone who uses it; with your own developer app they are yours. The app never sends in the background.
   - **In short, with Sign in with Kroger:** your device's IP address, the one-time sign-in code, the code verifier and the refresh token pass through the developer's token server (the OpenSlate token server), which stores none of them; its host may log your IP address. Your list item names and your store still go straight from your device to Kroger.
8. **Weather (Settings, Weather, off by default).** Nothing is sent to Open-Meteo unless you turn on Weather. The app talks to Open-Meteo directly from your device, to two addresses only: `api.open-meteo.com` for the forecast and `geocoding-api.open-meteo.com` to find a place. Nothing goes through the developer or any server of ours, and no account or key is used.
   - **Find a place:** the town or postal code you type is sent to Open-Meteo only when you tap Search (not while you type), and Open-Meteo answers with matching places. You pick one. The app stores only the place name you picked, its rounded coordinates (two decimal places, about 1 km) and your temperature unit. The app does not use your device's location and does not ask for that permission.
   - **Forecast:** the app sends the coordinates of the place you chose, rounded to two decimal places, and nothing else about you or your household. Open-Meteo also sees your device's IP address, as any website does. It asks again when the app comes to the front if the saved forecast is more than an hour old, and while the app stays open it checks at most once an hour. A try that fails counts as the hour's try: the app does not try again by itself for an hour, unless you pull down on the forecast, tap Try again, or change the place or unit (an app restart also forgets the failed try). It never runs in the background, and not at all while Weather is off or no place is chosen. Each request asks iOS not to keep a copy of the answer (`Cache-Control: no-store`); if iOS does not honour that, it may keep a temporary copy of the forecast or of the search answer in the app's private web cache on the device, which iOS clears when it needs space and when you delete the app. The app waits at most 15 seconds and reads at most 256 KB.
   - **What the app keeps:** the place name, its rounded coordinates, the temperature unit, and the last forecast (the day, a weather code and a high and low for up to 7 days, the time of the fetch, and the chosen place's time-zone name and offset from UTC). The place and unit are in OpenSlate backup files. The last forecast is not in OpenSlate backup files. Erase all data removes all of it. An iOS device backup includes the app's data, so it can be in one.
   - **Credit:** the weather data is from Open-Meteo.com and is offered under the CC BY 4.0 licence. The app rounds the temperatures to whole degrees and, when you switch units, converts a saved forecast between °F and °C on the device. The forecast screen and Settings, Weather say "Weather data by Open-Meteo.com (CC BY 4.0)", say that the data was changed in that way, and link to Open-Meteo and the licence. Open-Meteo's own terms and privacy policy apply to what Open-Meteo receives.

That is the complete list. Importing a recipe from a photo is not on it: the text is read on the device and nothing is sent. In particular, the app:

- has no OpenSlate account system and no sign-in to OpenSlate (Sign in with Kroger, item 7, signs you in to Kroger, not to OpenSlate), and sends your household data nowhere;
- reads the text in a recipe photo on the device and sends the photo, and the text it finds, nowhere;
- includes no analytics, advertising, attribution or crash-reporting library, and sends no usage or error data (errors are written only to the device's own debug log);
- does not use over-the-air update services (no `expo-updates`): the code you install is the code that runs;
- does not register for remote push notifications.

The iOS app's source used to contain older code from an earlier cloud-based design (a Supabase client, sign-in, remote push registration, realtime updates and an offline queue). That code, and the libraries it used, have been removed from the app, and the Sign in with Apple entitlement is no longer requested. The iOS push entitlement that the notifications library adds to the build is still present but unused: the app never asks iOS for a push token.

### Backups

- "Back up now" (Settings, Backup & Restore) writes one JSON file with your household data (everything in the list above, calendar subscription addresses included, except the downloaded copies of subscribed calendars and the update status of each (when it was last updated, or why it could not be), which stay on the device, the PIN, the lockout state, notification settings, theme, and the random device identifier) and opens the iOS share sheet. **You** choose where it goes: Files, iCloud Drive, AirDrop, Mail, another app, or nowhere.
- **Include photos** (Settings, Backup & Restore) is off unless you turn it on. When it is off, photos, videos, recipe photos and reward pictures you chose from your device are not in the backup file: it holds the albums, captions, dates and file names, but not the pictures. After a restore on another device, or on this one after Erase all data, those photos show a placeholder, those recipes show no photo and those rewards show a default icon.
- When **Include photos** is on, the backup is one larger file (a `.tar` archive) that holds the same household data plus a copy of every photo, video, recipe photo and reward picture your data refers to. The app shows how much larger the file will be and asks before it makes it. Photos, videos and recipe photos leave the device only inside this file, and only where you choose to share it. Nothing is uploaded by the app.
- **The backup file is not encrypted.** It contains names (including children's names), events, tasks and other family information in plain text, and with Include photos it also contains your private family pictures and videos. Anyone who gets the file can read it and see them. Store and share it carefully.
- OpenSlate keeps a temporary copy in the app's cache folder while the share sheet is open and deletes it afterwards. A copy left behind by a crash is deleted at the next launch, and Erase all data also sweeps it.
- "Restore from backup" reads a backup file you pick (with or without photos) and replaces the data on the device. A restore also clears the PIN, so you set it again. A backup with photos is first unpacked into a temporary folder in the app's cache. Only pictures that the restored data refers to are kept, and they are moved into the app's storage only after the data has been restored; the temporary folder is then deleted. It is also deleted if the restore fails. If the app is closed during a restore, the folder is deleted at the next launch, after any pictures the restored data refers to are moved into place. Photo and video files, and recipe photos, on the device that the restored backup does not refer to are not deleted. They are moved to a separate folder in the app's storage and kept for 30 days, in case you restore a newer backup that refers to them, and are then deleted.
- Your iPhone's own system backups (iCloud Backup or a computer backup) may include the app's data, depending on your iOS settings. That is controlled by Apple and by you, not by OpenSlate.
- Backup sharing is only offered on iPhone and iPad.

### Erasing your data, and how long data is kept

- OpenSlate keeps your data until you delete it or delete the app. There is no time limit and no automatic upload.
- **Erase all data** (Settings, Backup & Restore) deletes every row of every table (calendar subscriptions and the saved copies of the calendars included), the device settings, the local change log, the cached backup copies, every reward picture you chose from your device, every recipe photo, every photo and video in the app (including those kept after a restore), all scheduled notifications, and every PIN item in the Keychain (PIN hash, wrong-attempt count, lockout timer, reset notice), and the weather place, unit and saved forecast, and, if you used the Kroger Labs feature, your Kroger client id, client secret, sign-in tokens and the record of which Kroger app issued them, and the saved Kroger store. The app then returns to setup. In the database only the random device identifier is kept, and it never leaves the device. Notifications already delivered stay in Notification Center until you clear them, and iOS may keep cached copies of reward pictures that came from a web address until you delete the app.
- **Deleting the app** removes the database. iOS can keep Keychain items after an app is deleted, so run **Erase all data** before you delete the app. The app handles this: the first time it starts with a new database, it deletes any OpenSlate PIN items left in the Keychain from an earlier install, and checks that they are gone, before it lets you set a PIN. If the Keychain is locked at that moment, the app retries on the next launch.
- Backup files you made are yours. Delete them wherever you saved them.
- Nothing is stored anywhere else, so there is nothing for the developer to delete on your behalf. The one exception is Sign in with Kroger (item 7): the token server's host (Vercel) may keep your device's IP address in its request logs for a limited time; ask through an issue and the developer will delete what can be deleted.

### Children

- The app has no OpenSlate accounts. Nobody, including children, signs up for or signs in to OpenSlate, or gives personal information to the developer through the app, except as follows. Sign in with Kroger (item 7), which an adult turns on behind the PIN, signs in to Kroger, and your device's IP address and the Kroger sign-in code, its code verifier and the refresh token pass through the developer's token server, which stores none of them, and its host (Vercel) may log your IP address.
- The app lets a household enter family members' names, including children's, and track chores and stars. That information stays on the device that the parent or guardian sets up. The developer cannot see it.
- The app shows no advertising, has no tracking, and includes no third-party software that collects data. The developer does not collect, sell or share children's personal information from the app, and receives none: the only thing that reaches the developer's server is the Sign in with Kroger traffic described above. An adult turns that mode on and signs in behind the PIN, but once it is on, the app may renew the Kroger sign-in through the token server during any profile's Send to Kroger, a child's included, so the device's IP address and the refresh token can reach the server during a child's use too. No name, list item or other information about the child is sent. So the app has no parental consent step. The app itself uses the names on the device to work. The adult who sets up the app is in control of what is entered and can erase it at any time.
- Report an issue is not behind the PIN, so any profile can send typed text to github.com. If a child's information was posted in an issue, tell us and we will delete it.

### What the developer receives, and third parties

- The app sends nothing to the developer, except with Sign in with Kroger (item 7). If you use it, your device's IP address and the Kroger sign-in code, its code verifier and the refresh token pass through the developer's token server (a route of the OpenSlate web app). The token server has no database and writes no log line with any of them, but its host (Vercel) may log your IP address with the time of each request. Without Sign in with Kroger there is no developer server, no database and no log. The developer sees only what someone chooses to post in a GitHub issue and, if you turned on Share With App Developers in iOS, the crash reports and usage statistics Apple provides.
- The app has no third-party services of its own. The only outside parties are the ones you choose to use yourself: GitHub when you open or submit an issue, the website of a web page address you enter to import a recipe, the website of a recipe source link you tap, Apple if you share analytics with developers, the web host of a reward picture address saved by an earlier version, Kroger if you turn on the Kroger Labs feature, Vercel (the host of the developer's token server) if you use Sign in with Kroger, and whatever service you pick when you share a backup file.
- Apple provides the operating system, the App Store, iCloud and notifications on your device. Apple's privacy terms apply to those.
- We do not sell or share your information. We do not have it: what passes through the token server for Sign in with Kroger is not kept by us.

### Features that are planned and are not in this version

These do **not** exist in the current app and nothing in this policy covers them. Each will send some data to an outside party only when you turn it on. This policy will be updated, and the in-app and store disclosures will be updated with it, **before** any of them ships.

- An AI provider, using your own key, for meal plans and recipes (open issues labeled [`ai`](https://github.com/KurtLehnardt/OpenSlate/issues?q=is%3Aissue+is%3Aopen+label%3Aai)).
- Grocery and delivery providers other than Kroger, and the shopping cart feature beyond the Kroger Labs feature described above (labels [`kroger`](https://github.com/KurtLehnardt/OpenSlate/issues?q=is%3Aissue+is%3Aopen+label%3Akroger) and [`cart`](https://github.com/KurtLehnardt/OpenSlate/issues?q=is%3Aissue+is%3Aopen+label%3Acart)).
- Sign-in to a calendar service (Google, Microsoft, iCloud accounts). Subscribing to a calendar by its address is in this version (see What the app sends over the network); signing in to an account is not, and would be disclosed first.
- Optional sync to a Supabase project that you run yourself.
- Anything that uses the camera for another purpose, or reads the photo library for another purpose such as profile pictures, would add to the permissions above.

---

## Part 2: the web app

This part covers the web app in `apps/web`. It is open-source software that you or someone else deploys. It is not the iPhone and iPad app, and Part 1 does not apply to it.

### Who is responsible

- **The operator is the data controller.** Whoever deploys the web app (the person or organization that owns its Supabase project and Vercel project) decides what is collected and how long it is kept. If you use someone else's copy, that operator's own policy and contact details apply first. This document only describes what the software does.
- **The hosted instance run by the maintainer.** The maintainer (Kurt Lehnardt, [KurtLehnardt](https://github.com/KurtLehnardt) on GitHub) runs a hosted instance of the web app (Vercel and Supabase) for testing and for invited testers. If you use it, the maintainer is the operator for that instance, and this Part 2 applies to it. Public GitHub issues are currently the only contact channel. If you have a privacy request about the hosted instance, open an issue without personal details and ask for a private channel. Do not enter real family information into a test instance.
- **Self-hosting.** If you deploy your own copy, you are the operator. You should adapt this text for your users.

### What the web app stores

Everything below is stored in the operator's Supabase project (a Postgres database, plus Supabase Storage for files).

- **Accounts:** sign-up and sign-in use Supabase Auth with an email address and password.
- **Household data:** household name, time zone, location (a ZIP code or city name, used for weather), sleep hours, settings; members (name, email, role, color, avatar address); events; tasks and completions; lists and items; rewards and redemptions; recipes and meals. A recipe imported from a web page link keeps that page's address as its source link, shown on the recipe.
- **Parental lock PIN:** stored as a salted hash in the household record.
- **Photos and videos, albums:** uploaded files go to a private Supabase Storage bucket named `media`.
- **Imports:** files you upload for import, and the text of forwarded emails including the sender and subject, kept in a private Supabase Storage bucket named `imports`.
- **Invitations:** the invitee's email address, the role offered and a single-use link.
- **Wall displays:** a device pairing token for each paired display.
- **Notifications:** your notification preferences, a log of notifications sent, and web push subscriptions (the browser's push endpoint and keys).
- **Connections to other services (only if the operator turns them on):** calendar sync tokens (Google, Outlook), Google Drive and Google Photos tokens, and Kroger and Walmart connection records. The access and refresh tokens are encrypted with AES-256-GCM using a key held only on the server (`ENCRYPTION_KEY`) before they are saved.
- **Billing (only if Stripe is turned on):** the subscription plan, the Stripe customer reference, and processed Stripe webhook records.
- **Usage counters and log:** how many AI, import and grocery calls a household has made, to enforce plan limits, and a log per member of each metered call with the model name and token counts.
- **Email import:** a forwarding address per household, and the content of emails forwarded to it.

There is no analytics database. Members of the same household see the household's data.

### Outside services the web app can contact

The web app contacts a service only when the operator has configured it (by setting its environment variables) or when you use the matching feature. Hosting and the database are always required.

| Service | When | What is sent |
|---|---|---|
| Supabase | Always | Everything above: it is the database, the login system and the file store. |
| Vercel (or the operator's own host) | Always, if deployed there | Your browser requests, as with any website host. The host keeps its own logs. |
| AI provider: Anthropic by default, or any "OpenAI-compatible" server the operator sets with `AI_BASE_URL` (for example a local model) | When you use an AI feature and the operator set a key | The text you give it (recipe prompt, cuisine, dietary restrictions), the household's meal preferences (dietary restrictions, cuisine preferences, family size, budget) with the titles and tags of existing recipes for a meal plan, and the text, image, PDF or email content you import. Where a provider is a model the operator hosts, the data goes there instead. |
| OpenWeatherMap | When the operator set `OPENWEATHERMAP_API_KEY` | The household's ZIP code or city name. Without the key the app shows made-up sample weather and sends nothing. |
| Google (Calendar, Drive, Photos) | When someone connects Google | OAuth sign-in with Google, and requests to read or write the chosen calendar, to read a chosen document or its images, or to read photos you pick. |
| Microsoft (Outlook calendar) | When someone connects Outlook | OAuth sign-in and calendar requests. |
| Kroger | When someone connects Kroger | OAuth sign-in, product searches, store lookups, and adding grocery items to the Kroger cart. |
| Kroger (token server for the iPhone and iPad app) | When the operator set `KROGER_BROKER_CLIENT_ID` and `KROGER_BROKER_CLIENT_SECRET` (a separate Kroger app from the web app's) and someone uses Sign in with Kroger in the app | The route `/api/grocery/kroger/token` passes a one-time sign-in code with its code verifier, or a refresh token, to Kroger's token address with the operator's Kroger app credentials, and returns the tokens to the device. It stores nothing, logs only the outcome and timing, and keeps the sender's IP address only in memory, for rate limiting. The host's own request logs (Vercel) may record the sender's IP address. |
| Walmart, Instacart, Amazon Fresh | When someone uses grocery export | Links to the retailer's cart or storefront. |
| QR code service `api.qrserver.com` | When you tap "Show QR Code" in grocery export | Your browser requests a QR image from this third party. The request includes the retailer checkout link. |
| Stripe | When the operator turned on paid plans and someone starts checkout | The signed-in account's email address, the household and user ids, and the chosen plan. |
| Inbound email service | When someone forwards an email to the household's import address (`import-...@import.skylite.app`) | The whole forwarded email goes to whoever runs that mail domain and sends it on to the web app (the route reads SendGrid Inbound Parse format). On a self-hosted copy, that is whoever runs the domain you set up. |
| Calendar feed (ICS) servers | When someone adds an ICS calendar address | The operator's server downloads the address you entered. |
| The website of a recipe link you paste | When you use Paste a Link in the new recipe dialog | The operator's server (not your browser) downloads that one page, and any page it redirects to, from the website you chose. The site sees a request from the server's IP address with the User-Agent `OpenSlate/1.0 (recipe import; +https://github.com/KurtLehnardt/OpenSlate)`; no cookies, no login and none of your household data are sent. The server waits at most 15 seconds, reads at most 2 MB, accepts only web pages (HTML) and only `https://` addresses on the standard port, and refuses addresses that point at a private or internal network. The page is read on the server and not kept; the recipe is saved only if you press Create Recipe after checking it, with the page address as its source link. Pictures on the page are not downloaded. Pinterest links are never fetched: you are asked to open the pin and paste the original recipe site's link instead. Each account can import a limited number of links per minute and per hour. |
| Browser push services (Apple, Google, Mozilla) | When someone turns on web push | Encrypted notification payloads, through the subscription endpoint the browser gave. |

The page fonts are requested through Next.js, which downloads them at build time and serves them from the app's own address.

### Cookies and browser storage

- **Cookies:** the Supabase login session cookies; `skylite-selected-household` (which household you picked, kept for one year); `skylite-device-token` (set when a wall display is paired, kept for one year, not readable by page scripts); `skylite-parental-unlock` (set when the parental PIN is entered, expires after 5 minutes, not readable by page scripts).
- **Local and session storage:** your theme, the selected household, wall display pairing flags and token, whether you dismissed the install prompt, and a short-lived weather cache.
- **IndexedDB and the service worker:** an offline queue and offline copies of data, and a page cache that the service worker clears after 7 days.
- There are no advertising or analytics cookies, no analytics scripts, and no tracking pixels in the web app.

### Keeping and deleting data

- Data stays in the operator's Supabase project until the operator or the household deletes it. The web app has no "delete my account" screen. To remove an account or household, ask the operator, who can delete it in Supabase.
- Backups, logs and copies kept by Supabase, Vercel and the other services above follow those services' own rules.

### Children

The web app holds household member names, including children's, and chore and reward records. Most children appear only as a name an adult typed in. An admin can also invite someone with the Child role, who then signs up with their own email address and password. The operator must get any parental consent the law requires before inviting a child, and is responsible for lawful handling of that data. The software contains no advertising and no analytics.

---

## Changes to this policy

When the app or web app changes in a way that affects data, this file changes in the same pull request, and a row is added to the change history. The effective date at the top is the date of the latest change. The version in the `main` branch of the repository is the current one.

## Contact

OpenSlate has no email address. Ask privacy questions, or report a problem with this policy, by opening an issue: <https://github.com/KurtLehnardt/OpenSlate/issues>. Do not put private family data in a public issue.

## Change history

| Date | Change |
|---|---|
| 2026-12-07 | First version, written from the source code. |
| 2026-12-09 | Recipe import from a web page: the app fetches the page whose address you enter, directly from your device. |
| 2026-12-11 | Recipes have an optional source link (stored on the device and in backups) that opens in a browser when you tap it; imported recipes keep the page address there instead of in the description. |
| 2026-12-11 | Backups can optionally include photos, videos and reward pictures ("Include photos", off by default). Photos leave the device only inside a backup file you choose to share. |
| 2026-12-12 | Web app: recipe import from a pasted link. The operator's server fetches the page whose address you paste, and the recipe keeps that address as its source link. |
| 2026-12-12 | Recipe import from a photo (iPhone and iPad app): you can choose a photo or take one, and the app reads its text on the device with Apple's text recognition. The photo is deleted after it is read and is never uploaded. The camera is used, only for this, when you tap Take a photo. |
| 2026-12-12 | Recipes can have a photo you choose on the recipe form. It is shrunk and kept on the device (no network request), is in a backup only with Include photos, and is never uploaded. |
| 2026-12-12 | The photo picker also offers short videos, and the screensaver plays videos from its albums on the device, muted unless you turn the sound on. Videos stay on the device, are in a backup only with Include photos, and are never uploaded. |
| 2026-12-19 | Subscribe to calendars (iCal feeds) in the iPhone and iPad app: the app downloads each calendar directly from the address you paste, on the device, and only reads it. The address is stored on the device and in backups, and may be a secret; the last downloaded copy is kept on the device and is not in a backup. |
| 2026-12-19 | iPhone and iPad app: an optional Labs feature (off by default) can send the unchecked items of a shopping list to your own Kroger cart. It uses your own Kroger developer app. When you tap Search, item names and your store go from your device to Kroger. Your Kroger sign-in details are kept in the iOS Keychain only. Nothing from Kroger is saved. |
| 2026-12-20 | iPhone and iPad app, Kroger Labs feature: Sign in with Kroger lets you connect with your normal Kroger account, without a developer app of your own. The one-time sign-in code, the code verifier and the refresh token pass through the OpenSlate token server (a route of the web app), which stores none of them; the device's IP address reaches it too, and its host may log it. List items and your store still go straight from your device to Kroger. |
| 2026-12-20 | iPhone and iPad app: an optional Weather feature (off by default) shows a forecast on the Calendar. When you turn it on and choose a place, the rounded coordinates of the place (or the town you search for) go from your device to Open-Meteo, a free weather service with no account. The place and unit are stored on the device and in backups, and the last forecast is stored on the device only. |

---

## For maintainers: update this policy when these ship

This policy is only true while the code matches it. Revisit it, in the same pull request, whenever a feature uses the network or adds a permission. Do not ship a feature below until the matching items are done.

- [ ] AI provider with the user's own key ([`ai` issues](https://github.com/KurtLehnardt/OpenSlate/issues?q=is%3Aissue+is%3Aopen+label%3Aai)): name the provider, say exactly what is sent, say it is off until the user turns it on, say where the key is stored, update the App Store privacy answers.
- [x] Recipe import from a web page ([#150](https://github.com/KurtLehnardt/OpenSlate/issues/150)): done in Part 1, "What the app sends over the network", item 4.
- [x] Calendar subscriptions ([#97](https://github.com/KurtLehnardt/OpenSlate/issues/97), [#191](https://github.com/KurtLehnardt/OpenSlate/issues/191)): done in Part 1, "What the app stores on your device" (Calendar subscriptions), "What the app sends over the network" item 6 and "Backups". The feed is fetched from the address the user enters, on the device, with nothing sent to the developer.
- [x] Recipe import from a photo ([#153](https://github.com/KurtLehnardt/OpenSlate/issues/153)): done in Part 1, "What the app stores on your device" (Recipe photos) and "Permissions the app uses". The text is read on the device and nothing is sent. Pinterest links are never fetched (#151), so nothing about Pinterest needs declaring.
- [x] Kroger (Labs, bring your own credentials) ([#91](https://github.com/KurtLehnardt/OpenSlate/issues/91), [#92](https://github.com/KurtLehnardt/OpenSlate/issues/92), [#93](https://github.com/KurtLehnardt/OpenSlate/issues/93)): done in Part 1, "What the app sends over the network" (item 7) and "Security PIN, Face ID and the Keychain". Other grocery or delivery providers still need their own entry: name each provider, what is sent, and where credentials are stored.
- [x] Kroger, Sign in with Kroger through the OpenSlate token server ([docs/specs/kroger-token-broker.md](docs/specs/kroger-token-broker.md)): done in Part 1, "What the app sends over the network" (item 7), and in Part 2's table of outside services. Before a store build ships with the token server configured, re-answer the App Store privacy questions as `apps/mobile/store/data-safety.md` describes.
- [x] Weather ([#181](https://github.com/KurtLehnardt/OpenSlate/issues/181), [#182](https://github.com/KurtLehnardt/OpenSlate/issues/182)): done in Part 1, "What the app sends over the network" (item 8) and "What the app stores on your device" (Device settings). It names Open-Meteo, what is sent (rounded coordinates, or the town typed at Search), that it is off by default, what is stored and what is in backups, and the CC BY 4.0 credit. A second provider, or anything that uses the device's location, needs its own entry.
- [ ] Cart feature ([`cart` issues](https://github.com/KurtLehnardt/OpenSlate/issues?q=is%3Aissue+is%3Aopen+label%3Acart)): same as above, plus the disclosure shown before the first send.
- [x] Calendar sync with the iPad's own calendars ([#188](https://github.com/KurtLehnardt/OpenSlate/issues/188)): done in Part 1, "Permissions the app uses". It names what is read and written and that it stays on the device.
- [ ] Any new network calendar feature (a sign-in to a calendar account, or a new kind of calendar address): name the address or provider, what is sent, and where credentials are stored.
- [ ] Optional sync to the user's own Supabase project: say what is uploaded, that it goes to the user's project and not to the developer, and how to turn it off and delete it.
- [ ] Camera for any purpose other than the recipe photo import, or the photo library for any purpose other than adding photos to albums, putting a photo on a recipe and reading a recipe photo (for example profile pictures): add the permission, its reason, and where the files are stored.
- [ ] Any analytics, crash reporting, advertising or remote push: this policy's "no analytics" and "no remote push" statements become false. Update it first.
- [ ] Any new place the app stores data off the device, or any new Keychain item.
- [ ] Update `apps/mobile/store/data-safety.md` and the App Store privacy answers to match.
- [ ] Add a row to the change history and set the effective date.
- [ ] Keep `docs/privacy-policy.md` identical to this file (`cp PRIVACY.md docs/privacy-policy.md`).
