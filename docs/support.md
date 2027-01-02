# OpenSlate support

OpenSlate is a free, open-source family organizer for iPhone and iPad. This
page is the App Store support page.

## Get help or report a problem

- **In the app:** More > Help & about > Report an issue. It fills in a GitHub
  issue with your description and a short diagnostics block (app version, iOS
  version, device type), which you can read and edit first. The diagnostics
  contain none of your household data; the description is whatever you type.
  You can also tap Share or copy details to send the same text another way.
- **On the web:** open an issue at
  [github.com/KurtLehnardt/OpenSlate/issues](https://github.com/KurtLehnardt/OpenSlate/issues).
  You need a free GitHub account. Issues are public, so do not include names,
  addresses or other personal details.
- **Security problems:** report them privately through
  [GitHub private vulnerability reporting](https://github.com/KurtLehnardt/OpenSlate/security/advisories/new),
  not in a public issue.

The maintainer reads every issue and replies there.

## Common questions

- **Do I need an account?** No OpenSlate account. Everything is stored on
  your device, and in your own iCloud if you turn on Household sharing.
- **How do I use the same household on two devices?** On the device that has
  the household: More > Security & data > Household sharing > Turn on. On your
  other device, signed in to the same Apple Account, choose "Use the household
  in my iCloud" on the welcome screen. To share with another parent, tap
  Invite a parent on the first device; they need OpenSlate and their own Apple
  Account. Changes travel while the app is open, and right after you add something
  with Siri. Android is not supported.
- **What can I say to Siri?** On iOS 17 or later: "Add to groceries in
  OpenSlate", "What's on the grocery list in OpenSlate", "Add an event in
  OpenSlate", "What's on today in OpenSlate" and "What's for dinner in
  OpenSlate". All phrases are in More > Tasks & meals > Siri. An event is read
  back to you and added only after you say yes.
- **Siri on iOS 27 may not know these phrases. What can I do?** On iOS 27 or
  later, make a shortcut of your own:

  1. In the Shortcuts app, tap +, then rename "New Shortcut" to "Pantry time".
  2. Tap "Add Action", search for "OpenSlate" and choose "Add to Groceries".
     Leave "Items" empty and tap "Done".
  3. Say "Run Pantry time", without "OpenSlate".
- **What does a HomePod need for Siri?** It uses your iPad or iPhone, which
  needs OpenSlate and the same Wi-Fi. Set My Location to it: Settings > your
  name > Find My > My Location. In the Home app, turn on Recognize My Voice and
  Personal Content (or Personal Requests).
- **Can Alexa add groceries, say what is for dinner and mark chores done?**
  Yes, if you run a small server of your own and build the app with its address
  (docs/specs/smart-home.md, 13). The app from the App Store does not have it.
  Then open More > Calendars & weather > Alexa on the device that is on most of
  the time, say "Alexa, ask family slate for a code", and type the code. After
  that: "Alexa, ask family slate to add milk", "what's for dinner", "what chores
  are left", "to mark dishes as done". What you say reaches OpenSlate while it is
  open on that device. If it is not, Alexa says that it was saved, and OpenSlate
  does it when it is next open.
- **Can Alexa read my events?** Through a calendar that both sides know: a
  Google, Apple or Microsoft calendar. In More > Calendars & weather > Alexa,
  choose the calendar that new events go to. OpenSlate then shows all events of
  that calendar. Then, in the Alexa app, open More > Settings > Calendar (it may
  be under Preferences), add the same account and choose the same calendar. For
  iCloud, first make an app-specific password in your Apple Account. "Alexa, what's on my calendar today?" now names those events, and an
  event that you add with Alexa shows in OpenSlate. Do this on each device that
  has OpenSlate. Alexa cannot reach events that are
  only in OpenSlate, and existing events are not moved. New events in that
  calendar do not go through Household sharing: a device without the account and
  this choice does not show them. Amazon keeps a copy of a
  calendar you link, and anybody near a speaker can hear it. To stop, choose
  OpenSlate again and remove the account in the Alexa app. To hide the calendar
  too, turn it off in More > Calendars & weather > Calendars.
- **Why does Siri say "Please unlock your device for that"?** A locked device
  does not say your calendar and meals, also when you asked a HomePod. To allow
  it, turn on Say calendar and meals out loud in More > Tasks & meals > Siri.
  Everybody in the room can then hear them. If a Security PIN is set, the app
  asks for it.
- **Why does my locked device still say them?** iOS tells OpenSlate that the
  device is locked only some seconds after you lock it. On a device without a
  passcode iOS never tells it, so such a device answers as if it were unlocked.
  Set a passcode if you do not want that.
- **Sharing does not work. What can I check?** Each device must be signed in to
  iCloud (the Settings app of the device), have a connection and have OpenSlate
  open. The status in More > Security & data > Household sharing says what is
  missing. If iCloud storage is full, new changes wait until there is space.
- **How do I move to a new device?** More > Security & data > Backup &
  Restore > Back up now, save the file, then Restore from backup on the new
  device. Turn on Include photos to bring photos along.
- **How do I delete my data?** More > Security & data > Backup & Restore >
  Erase all data. That clears this device only. A shared household is also in
  the owner's iCloud: the owner can delete it in the Settings app of the
  device, under their name > iCloud > storage > OpenSlate. To disconnect
  Kroger, tap Disconnect in More > Tasks & meals > Grocery store. There is no
  account to delete.
- **Why do Weather and the Kroger cart send data?** Both are off until you turn them
  on. The [privacy policy](../PRIVACY.md) lists exactly what each
  one sends and to whom.

## Privacy

See the [privacy policy](../PRIVACY.md).
