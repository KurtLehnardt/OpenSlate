# The Today screen

Part of issues #256 (Home screen with tiles) and #367 (Today as the first screen of the wall display). This is a design. It contains no product code, needs no database migration and does not change what household sync sends.

Paths are relative to `apps/mobile/` unless they start with `docs/`. Sizes are in points (pt). The times, names and events in the examples are invented.

## 1. Who it is for, and the one question it answers

A family with children has an iPad (6th generation, 1024 x 768 pt, iPadOS 17) on the kitchen wall. It is on all day, with the screensaver and sleep mode, and people read it from about 1.5 m. Two parents have iPhones in the same synced household.

The screen answers "what is happening today?" In order of loudness it says: what comes next and when, what the time is, what else is on today, what is for dinner, who still has chores, and what must be bought.

### What can be read from 1.5 m

The iPad has 132 pt per inch, so 1 pt is 0.19 mm. A capital letter in the system font is about 0.7 of the font size. A person with normal sight can just make out a letter that is 5 arcminutes high. These numbers are calculated, not measured on a wall.

| Font size | Height of a capital at 1.5 m | Use |
|---|---|---|
| 17 | 5.3 arcminutes | At the limit. Not used for information on the wall |
| 20 to 22 | 6.2 to 6.8 | Labels and second lines |
| 24 to 30 | 7.5 to 9.3 | Titles, times, names, counts |
| 40 | 12.4 | The next event, the date |
| 56 | 17.4 | The clock |

So nothing that a person needs from across the kitchen is smaller than 20 pt. With five or more people the names in the chore tile are 18 pt, but the avatar and the count beside them are larger. Only the tab labels stay at 10 pt. They are read from close by, and they belong to the existing rail.

## 2. Decisions in short

1. The wall shows an agenda on the left (528 pt wide) and tiles on the right (332 pt wide). The next event is a large card. Events that are over leave the list.
2. Portrait and Split View stack the same pieces. An iPhone shows them as one scrolling page.
3. Every region opens the screen that already does that job. Today changes data in one place: "Plan it" on a suggested dinner, with Undo. Chores are ticked off on the chore wall, one tap away, with the rules that exist there.
4. Today is the first tab on every iPad and on every shared display. The app opens on it only on shared displays. A personal iPhone keeps its five tabs unless its owner turns Today on; then More becomes a button on Today.
5. The tile choices go into backups. Everything about where and when Today appears belongs to the device. Nothing is synced.
6. When the screensaver or sleep mode has covered the app for five minutes, a shared display goes back to Today, except from a screen that may hold unfinished work.
7. The screensaver shows the next event and dinner in one band at the bottom. The band uses the clock's dark panel.
8. The build is nine small PRs. Today is optional and off until all tiles exist; the sixth PR makes it the default on shared displays.

## 3. Layout

### 3.1 Ideas that were compared for the wall in landscape

| Idea | For | Against | Result |
|---|---|---|---|
| A. Agenda with tiles | Titles get up to 340 pt, so most fit at 28 pt. It works for 1 to 8 members and for events without a person | You look for your own avatar instead of your own column | Chosen |
| B. One column per member, with events and chores | A child finds one place | With 4 members a column is 211 pt wide, and with 8 it is under 100 pt. An event for two people appears twice. An event for nobody has no column. It repeats the chore wall | Rejected |
| C. Week calendar with tiles below (#256 as written) | The week is visible | Seven columns of about 125 pt leave 15 pt text, which cannot be read from 1.5 m, and today gets one seventh of the space. The Calendar tab already shows the week | Rejected |

Idea C differs from the acceptance text of #256, which asks for the week calendar. Instead, the agenda runs on into the next seven days whenever today leaves room, and the Calendar tab stays one tap away. This is question 1 for the owner.

### 3.2 Which form is used

A pure function `todayForm({ width, height, factor })` in `lib/today/layout.ts` decides. `width` and `height` are the measured size of the screen's content (`hooks/useLayoutWidth.ts`), not of the window, because the rail takes 96 pt. `factor` is the text factor from `useTextSize()`.

| Form | Condition | Where it occurs |
|---|---|---|
| Wide | width ≥ 880, height ≥ 600 and factor ≤ 1.25 | iPad in landscape |
| Medium | width ≥ 600 and factor ≤ 1.5 | iPad in portrait, two thirds of Split View, iPhone in landscape |
| Narrow | everything else | iPhone in portrait, half and one third of Split View, the largest text sizes |

The wide form does not scroll, with one exception: when the tiles beside the agenda are higher than the screen leaves them, the page scrolls by that, so that no tile is cut. A 1024 x 768 wall with all four tiles and a suggested dinner with a long title can do this, and it is accepted. The medium form does not scroll while the agenda gets at least 420 pt of height; otherwise the whole page scrolls (iPhone in landscape, Split View in landscape). The narrow form always scrolls as one page. There is never a list that scrolls inside the page, because on a wall such a list is left half scrolled.

### 3.3 Regions and sizes

Sizes are for text factor 1. "Wall" is an iPad in the wide or medium form. "Narrow" is the narrow form, and an iPhone in every form, because a phone is read from close by.

| Region | Shows | Wall | Narrow |
|---|---|---|---|
| Date | "Thursday, May 13" in the household's zone. Falls back to "Thu, May 13" when the long form does not fit | 40 bold | 28 bold |
| Weather | Icon, high and low. Absent when weather is off | icon 32, text 26 | on a line below the date, icon 22, text 17 |
| Clock | Household time. Not shown on an iPhone or in the narrow form, where the status bar is close enough to read | 56 bold | none |
| More | Only on an iPhone that shows Today: the button to More, at the right of the date. Upright, with larger text, it stands on a line of its own below the date | none | cog 22, word 17, at least 44 high |
| All day | Up to 2 chips side by side, 2 lines each, then "+2". The second line of an event over several days is "day 2 of 4" | 22, chip at least 44 high | 17 |
| Now | Up to 2 running events, "until 3:30 PM" | title 28, second line 22, row at least 60 high | 20 and 17, row 52 |
| Next | The next event that has not started: "Next, in 48 minutes", title on up to 2 lines, time and place | label 24, title 40, second line 24, avatars 48 | 17, 28, 17, avatars 36 |
| Later | One row per event: start, colour bar, title on up to 2 lines, up to 3 avatars | time 24, title 28, avatars 36, row at least 60 high | 17, 20, 28, row 52 |
| Next days | "Tomorrow", then dates, only while there is room | heading 22, rows as above | heading 17 |
| Agenda footer | "1 more later, 3 earlier: see the whole day" | 22, 46 high | 17, 44 high |
| Dinner | Label, dish on up to 2 lines, side dishes on one line (two when there are several meals), and below them up to 3 avatars when every meal of the day is for some members only. Without a dinner tonight, a suggestion: "Suggested for tonight", the title on up to 3 lines, one reason, the warnings, "Plan it" and "Another idea", and "Used up" for leftovers (`recipe-ideas.md` 5.1 and 3.3). The buttons stand one below the other where they do not fit side by side | label 20, dish 30, sides, reason and warnings 22, buttons 52 high | 15, 22, 17, buttons 44 |
| Chores | 1 to 4 people: avatar, name, bar, count. 5 to 8 people: two columns with the name above the count, no bar | label 20, name and count 24, bar 12 high, rows 48. In two columns: name 18, count 22, rows 52 | label 15, 18, bar 10, rows 44. In two columns: name 15, count 18 |
| Groceries | The list's name on one line, "7 to buy" and an Add button | 30, button 52 high | 22, button 44 |
| Countdowns | Up to 2 lines, or 1 with 4 or more people or in the medium form | title 22, days 24, row 48 (no higher with "roomy": the column has no room for it) | 17 and 19, row 44 |

In the wide form the side padding is 24, the gap between the columns 20 and the gap between tiles 12. The right column is 332 wide, or 400 when the content is at least 1200 wide; the agenda takes the rest. In the medium form the agenda has the full width and the tiles stand below it in two columns: chores on the left; dinner, groceries and one countdown on the right.

Corners are 20 for cards and 12 for chips. Cards use `surface`, the next event uses `primaryLight` with `primaryDark` for its label, a planned dinner uses its category's tint (a suggested one is a plain card), and all other colours are theme tokens or member and event colours. There are no divider lines between rows; space separates them. That keeps the soft look of the default pastel theme.

Yoga note: no row wraps. Each row has one child with `flex: 1`, and all others have a fixed or a natural width. The chore tile's two columns are two plain columns, not a wrapping row.

### 3.4 Rules for the agenda

- **Order.** All-day events, running events, the next event, later events, next days.
- **Next, not now, is the large card.** The people in a running event are already there. The others need to know when to leave. When nothing more starts today, the running event becomes the large card with "Now, until 3:30 PM".
- **Over means gone.** An ended event leaves the list and is counted in the footer. The rule for "ended" is the one of the calendar (`lib/past-events.ts`: an event without an end lasts one hour).
- **Only whole rows.** Rows are measured (`onLayout`), and a row that does not fit completely is not shown and is hidden from VoiceOver. The pure function `fitRows(bottoms, available)` counts them, and the footer says how many are missing. Nothing is cut without a word. Where the whole page scrolls, there is nothing to measure: at most 3 later events are shown, so that dinner stays near the top, and the footer counts the rest.
- **Several days.** An event that covers the whole household day, all-day or timed, becomes a chip. Its title takes one line, and "day 2 of 4" stands on a line of its own below, so a long title never hides it. A timed event that starts or ends today is a normal row.
- **Several meals.** A planned meal and repeating meals of the day are one tile. "with" names the side dishes of the first meal; the dishes of the others are "also".
- **Dinner once.** A meal event of the dinner category is left out of the agenda while the dinner tile is on and the event says no more than the meal: it stands on the meal's day at the dinner time, its title is made of the meal's dishes and it has no place or note. One that was moved, renamed or given a place or a note is listed like any other event, because the tile shows none of that. Events planned before the dinner time was changed in settings keep their time and are listed too. Other meal events stay, under the calendar's rule for hidden categories (`withoutHiddenMealEvents`).

### 3.5 States

| State | What the screen shows |
|---|---|
| Many events | As many whole rows as fit; the footer counts the rest |
| No events today | A calm card "Nothing planned today", then the next days |
| All events are over | The card says "Nothing more today", then the next days. The footer still says "3 earlier" |
| Nothing in the next seven days | The card alone, and the footer "See the calendar" |
| No dinner planned | A suggestion for tonight. "Not planned" and a Plan button when there is none to make: suggestions off, no recipes, all left out by the food rules, past 20:00, or not calculated yet |
| Dinner category hidden in settings | No dinner tile |
| No chores today | "No chores today" on one line |
| The household has no chores at all | No chore tile |
| No shopping list | The grocery tile stays, headed "Groceries", with "Nothing to buy"; Add creates the list |
| All chores done | A check mark with the number, in `successText` |
| Members without chores today | Not listed |
| Chores for nobody in particular | A row "Anyone", as on the chore wall |
| More than 8 rows of chores | 7 rows and "+2 more" |
| A count does not fit whole beside its avatar in two columns (a narrow tile at large text) | 5 or more rows stay in one column, with bars |
| Long names | The name is cut with an ellipsis; count and avatar always show whole. VoiceOver says the full name |
| Weather off or no forecast | No chip; the date gets the space |
| Weather out of date | The chip is muted, as on the calendar: text and icon in `textSecondary`, not faded, so that they keep 4.5:1 |
| Loading | The header is drawn at once. Regions stay empty for up to 300 ms and then show their quiet placeholder. "Nothing planned today", "Nothing else today" and "Nothing more today" appear only when every source has answered for today, and no answer that is being read again is out of date: older than 15 minutes while external calendars are polled, or from before a calendar was turned on or off on this device. Without an external calendar nothing is polled and an answer does not age. Events that are known may show while the rest is read |
| A query fails | The region says "Could not load the calendar" with a Try again button. The other regions keep working. A tile says so for itself ("Could not load dinner", "Could not load the list") and is also read again every 5 minutes and when the app comes back, until it answers |
| Some calendars could not be read: a failed or hanging one, a subscription never fetched on this device or left out for lack of time | The events that are known stay, with one line above the footer, "Some calendars could not be loaded", and Try again. Where the card would say that nothing is planned, it says "Could not load the calendar" with Try again instead. Both stay until the calendar answers, also while it is polled, and the button stays in its place while it reads. What could not be read is tried again every 5 minutes, also when no external calendar is followed. Try again also downloads the subscriptions that have no saved copy yet. A subscription with an older saved copy counts as read, and so does a calendar whose polls fail while its last answer is at most 15 minutes old, checked each minute |
| No calendar permission | Nothing on Today. The Calendar settings already explain it |

### 3.6 Text sizes

Text goes through `components/ui/Text.tsx`, so both the app's text size and Dynamic Type apply. At factor 1.25 the wide form remains and shows fewer rows. Above that the form changes as in 3.2, and the page scrolls. The clock stops growing at 1.25 and the date at 1.5 (`maxTextScale`), because they are already large. All fixed heights go through `box()`, and the gaps and row heights through `roomy()`, as on the chore wall (#486). At the largest total factor (2) the narrow form is used on every device, with no text cut except names.

## 4. What a tap does

| Region | Opens | Way back |
|---|---|---|
| Date, clock | Nothing; they are not buttons | |
| Weather | The 7 day forecast sheet | Close |
| All-day chip, now, next, later, next days | The event (`/event/[id]`), or `routeForExternalEvent` for an external one | Close or Back returns to Today |
| "+2" and the agenda footer | The Calendar tab on today in the day view, for everybody: `?day=2027-05-13` clears the member filter | Today tab |
| Dinner | The Meals tab in this week: `?week=2027-05-13` | Today tab |
| Plan | The same, as the tile without a plan | Today tab |
| A suggested dinner's words | The same | Today tab |
| Plan it | Nothing opens: it plans tonight, and a toast offers Undo | |
| Another idea | Nothing opens: the tile shows the next of the three ideas | |
| A person's chore row | The chore wall with that person's column in view: `?wall=1&member=<id>&from=today` | Exit on the wall returns to Today |
| "+2 more" in the chore tile | The same wall, with the column of the first person left out of the tile in view | Exit on the wall returns to Today |
| "No chores today" | The chore wall: `?wall=1&from=today` | Exit on the wall returns to Today |
| Groceries | The list: `/list/[id]` | Back returns to Today |
| Add | The same list with the add field focused: `/list/[id]?add=1`. Without a shopping list it first creates "Groceries" | Back returns to Today |
| Countdown | The event | Close or Back returns to Today |

Today is always one tap away as the first item of the rail or the tab bar. Pushed screens return to it with Back.

**A tile that moves.** A tile can grow or shrink under a finger: the dinner tile gets a suggestion, or loses it after "Plan it". Then "Plan it" could lie where a chore row was, or the second tap of a double tap could fall on the tile below. So for half a second after a tile moved or changed its height, the tiles take no new touch (`lib/today/settle.ts`). React Native picks the target when the finger comes down, so waiting for the finger to lift would not help. A layout report without a change starts no pause.

**Children and the PIN.** Today adds no new permission. A child can open everything above without a PIN, as they can today from the tabs, and can plan a suggested dinner, as on the Meals tab. On a shared display a child ticks off a chore on the chore wall without a PIN, with Undo. The chore tile on Today only shows progress and opens the wall, for three reasons:

- One place decides who did a chore. The rules for the own column, "Who did it?", the PIN on personal devices and Undo stay in the chore wall.
- A checkbox on Today could only show each person's next chore. After a tap the following chore would take its place under the finger, and a second quick tap would tick off that one too.
- Room. Checkboxes for four people need rows of 76 pt, which would push out groceries and countdowns.

The wall opened from Today uses the scope "all", so that its counts are the counts the person just saw.

**The wall opened by the link.**

- For half a second after the link, a chore takes no tap. The second tap of a double tap on a row would otherwise tick off a child's chore.
- Somebody who leaves that wall by the tab bar and taps Tasks later finds the wall still up. Its Exit then leads to the chore list, not to Today.
- The Undo of a tick belongs to the chores screen, so an Exit that leads to Today leaves it out of sight. This is accepted.

## 5. Navigation

### 5.1 Options for the iPhone's five tabs

| Option | Effect | Judgement |
|---|---|---|
| 1. Today on every device; More becomes a gear on Today (#367) | Every iPhone gets Today. More holds "Switch profile" and all settings; they would be reached only from Today, so every existing iPhone loses a tab it knows | Good, but only for a phone whose owner wants Today. This is what happens there |
| 2. Today on iPads and shared displays; a personal iPhone turns it on in settings. Then More becomes a button on Today, with the same cog and the same word as the tab | Nobody loses a tab without asking for it. A phone is also read at arm's length, where the calendar already answers the question. A parent has to find the switch once | Chosen |
| 3. Today as a view inside the Calendar tab on iPhones | No tab moves | Rejected. The calendar already has four views, and Today would exist in two places with different behaviour |
| 4. Merge Lists and Meals | Five tabs with Today | Rejected. It takes away two known places to add one |

### 5.2 What each device gets

"Not chosen" follows the device mode (`hooks/useDeviceMode.ts`), also when the mode changes later. An explicit choice always wins.

| Device | Today tab | The app opens on | More |
|---|---|---|---|
| iPad, shared | first | Today | tab, as now |
| iPad, personal | first | Calendar, as now | tab, as now |
| iPhone, shared | first | Today | button on Today |
| iPhone, personal | none, until turned on | Calendar, as now | tab, as now |

A personal iPhone whose owner turns Today on still opens on the calendar, until "Open the app on Today" is turned on as well. Then More is the button there too: whether More is a button depends only on whether an iPhone shows Today, so an iPhone never has more than five tabs. An iPad in a narrow Split View is still an iPad and keeps its More tab.

An Android device has no Today screen (`todayOffered` in `lib/today/settings.ts`): it keeps its five tabs with More, opens on the calendar, and has no row "Today screen", also as a shared display.

An iPad has no five-tab limit here: the app draws its own rail, and the bottom bar shows six items of at least 53 pt even in the narrowest Split View (320 pt).

### 5.3 Existing installs

- **The wall iPad after the update.** The app opens on Today. Below it are Calendar, Tasks, Lists, Meals and More in their old order. A notice above the page says once: "New: Today. The calendar is the next tab." (Not "down": in portrait the tabs are at the bottom.) It has two buttons, "Open on Calendar" and "Keep Today". The first one turns "Open the app on Today" and "Go back to Today" off and goes to the calendar. The second one chooses nothing, so the start still follows the device mode.
- **How long the notice stays.** Until one of its buttons is tapped, also after a restart, because on a wall nobody may have been there to read it. After that it never comes back. It is not shown where the app opens on the calendar, nor once "Open the app on Today" was chosen in Settings.
- **A new install.** The onboarding screen marks the notice as seen, because nothing is new there. This holds for a restore and for a household from iCloud on that screen too.
- **An existing iPhone that is set as a shared display.** It opens on Today too, and More moves to the button. Its notice says so: "New: Today. More is now the button at the top."
- **An existing personal iPhone.** Nothing changes, and there is no notice. Settings, Display has a new row "Today screen".
- **Switching it off.** Settings, Display, Today screen, "Show Today". The tab goes away, More returns as a tab on an iPhone, and the app opens on the calendar.

A notification or a deep link still opens its own target. The start screen only matters when the app starts without one.

### 5.4 How it works

- The new route is `app/(tabs)/today/index.tsx`. The tab layout always registers it and hides it with `href: null` when Today is off. expo-router 6 supports this for the stock bar; `railItems` in `lib/tab-shell.ts` must drop hidden routes for the rail.
- `HOME_PATH` becomes a function `homePath(startOnToday)` in `lib/shell/route.ts`. Its callers are `app/index.tsx`, `hooks/useFirstRunGate.ts`, `app/onboarding/index.tsx` and `app/settings/data.tsx`. `HouseholdContext` reads the settings and the device mode together with `onboarding_complete`, so the first redirect already knows the answer and the calendar does not flash. It also puts them into the query cache, so the first frame of the tab bar has Today in its place.
- `lib/today/settings.ts` holds the table of 5.2 as pure functions: `showsToday`, `moreIsOnToday`, `startsOnToday`, `goesBackToToday` and `owesTodayNotice`.
- What was said to Siri and needs a person (`smart-home.md` 4.4) shows on Today, on Lists, and also on Calendar where the app opens there.
- If reading the settings fails, the app opens on the calendar.
- On an iPhone with Today on, the More tab is hidden with `href: null` but stays registered, so all `/(tabs)/more` links keep working. The More screen then shows a back button to Today.
- The button to More stands in the header. It needs nothing that was read, and it is also there when the header or the whole page could not be drawn, because on such an iPhone there is no other way to the settings. Its place is decided for the widest day of the year (`moreBelowDate` in `lib/today/layout.ts`), so it does not move from one day to the next.
- On an iPhone the notice and the card of what was said to Siri scroll with the page, above the date. On its side with the largest text they could otherwise push the button to More off the screen. On an iPad they stand above the page, as before.
- An iPhone reads the settings of Today in one statement, together with the household, and nowhere else. The household's own settings are one statement instead of two for that, so an iPhone without Today reads no more than before and draws nothing more.

## 6. Settings

There is a new screen `app/settings/today.tsx` under Settings, Display. Like Appearance it needs no PIN, because nothing on it deletes or reveals anything new. The choice for the screensaver stays on the Screensaver screen, which already asks an admin; this screen links to it.

| Setting | Key | Default | Backup | Sync |
|---|---|---|---|---|
| Show Today | `today.device` → `show` | on for every iPad and for shared displays, off for a personal iPhone | no | no |
| Open the app on Today | `today.device` → `start` | on for shared displays | no | no |
| Go back to Today | `today.device` → `goBack` | on for shared iPads, off for personal devices and for every iPhone | no | no |
| Tiles: Dinner, Chores, Groceries, Countdowns | `today.tiles` | all on | yes | no |
| Today on the screensaver: Off, Times only, Times and titles | `screensaver.settings` → `today` | Times and titles for shared iPads, Off for personal devices and for every iPhone | no, like all screensaver settings | no |
| The notice was answered | `today.notice` | | no | no |

- `today.device` is a JSON object with three optional booleans. A missing field means "not chosen". `today.tiles` is a JSON object with four optional booleans; a missing field means on, so a tile added later appears.
- Both are read with a normalizer that checks each field, as `lib/screensaver/settings.ts` does. A broken value gives the defaults and never an error.
- The events cannot be switched off, because without them the screen has no point. Weather has no switch here: it appears when weather is on. The countdown tile does not depend on "Always show countdowns", which is about the calendar.
- Why the split: the tiles say what this family wants to see, so a restored iPad should have them (#256 asks for it). Tab, start screen and screensaver depend on where a device hangs, so a parent's iPhone must not take them over from the wall's backup. This matches `device.mode`.
- Why nothing is synced: the wall and a phone want different answers.

Each new key follows the existing recipe: `lib/db/kv-keys.ts` with a comment, `BACKUP_KV_KEYS` and the header of `lib/db/backup.ts` for `today.tiles` only, the query key in `hooks/useLocalInvalidation.ts`, and a store with a hook modelled on `lib/countdown-store.ts` and `useCountdownsAlways`.

## 7. Return to Today

**Rule.** When the screensaver or sleep mode has covered the app for five minutes without a break, and "Go back to Today" is on, the app goes to Today underneath the cover. Whoever wakes the display sees Today at once, without a jump.

**A short pause.** Whoever wakes the display before the five minutes are over finds the screen exactly as they left it. The screensaver itself only starts after its own idle time (5 minutes by default), so in total nobody has touched the display for about 10 minutes when it returns. When sleep mode takes over from the screensaver, that is one cover and not two.

**When iOS locks the device.** Under sleep mode iOS may lock the device after a few minutes and stop the app's timers. Nobody sees the app then either, so this is no break: when the app comes back and five minutes have passed since the cover came up, it goes to Today at once. That is after the unlocking, not under a cover, so the old screen can be seen for a moment. Time in the background without a cover before it changes nothing.

**What may be left, and what never.** The rule is a list of screens that may be left. Everything else stays.

| Screen | Behaviour |
|---|---|
| The five other tabs | Go to Today, unless text in one of them is not saved: a half-typed list item, or a changed name in the profile or household pane of More. The chore wall closes, and the calendar's selected day, month and week become today's; its view (month, week, day) stays. This happens too when Today was in front already |
| `event/external`, `rewards/index`, `settings/menu/[category]`, `settings/about` | Go to Today. They hold nothing a person entered |
| `list/[id]` | Goes to Today, unless its add field contains text. This is the screen that Groceries on Today opens, so it is the one most often left open on a wall |
| `recipe/[id]` | Stays. Someone may be cooking from it |
| `recipe/ideas` | Stays. It can hold a list of ingredients somebody is correcting (`recipe-ideas.md` 5.2) |
| `recipe/index`, `recipe/starter`, `pantry/index`, `pantry/[id]` | Stay. They hold a search, a form or a choice somebody made |
| `event/import`, `recipe/import*`, `photos/index`, `photos/[albumId]`, `grocery/kroger-send` | Stay. An import or a transfer may be running |
| `settings/sharing`, `settings/data`, `settings/household` and all other settings | Stay. A settings screen may move to the "leave" list when it is shown that it saves every change at once |
| `event/[id]`, `task/[id]`, `recipe/new`, every sheet and dialog, the household sync questions (`HouseholdJoinHost`) | Cannot be open under the screensaver: `lib/screensaver/idle.ts` does not go idle while anything is presented or the keyboard is up. They are still not on the list, as a second guard. Sleep mode does not wait for the keyboard, so at bedtime the text in a form is protected by this table alone |
| A system alert or action sheet ("Delete List?") | The app stays, during the whole cover that began while one was open, also when it is answered meanwhile. iOS draws these itself, so the idle time goes on under them. An action sheet is presented by the app's own window, and iOS probably refuses the screensaver over it while the app believes that it is up: whoever closed the sheet would see the screen go away |

So #367's "close open sheets" is not needed: a sheet that is open keeps the screensaver away.

**Screens on top of each other.** Going to Today pops every screen above the tabs, so each of them must be on the "leave" list, not only the one in front. A list opened from a recipe stays, because the recipe would go too.

**Links and notifications.** They win. When anything else navigated since the cover came up, or a link or a tapped notification led to the screen that is open, the app stays there until the next cover. A tapped notification takes the cover down, as before, and its screen opens on top of Today when the app has gone there already.

**Safeguards.**

- `lib/shell/return-home.ts` holds the list and the pure function `mayReturnHome({ enabled, coveredMs, screens, unsaved, presented, moved })`; `screens` are all those that would be left. A test reads all route files under `app/` and fails when one is not classified as "leave" or "stay". A screen without a class stays. A new screen therefore needs a decision.
- A screen on the "leave" list that has an input calls `useUnsavedInput(dirty)`, a small counter modelled on `usePresented`. While it is above zero the app stays where it is, whatever screen the text is on. So text that somebody forgot in a tab keeps the display there until it is saved or removed. The add field of a list and every form with `useSyncedForm` report it.
- `lib/shell/open-dialogs.ts` knows whether a system alert or action sheet is open, by watching React Native's two functions for them. A touch that reaches the app ends the watch, because an open one takes every touch.

**Limits.** If the screensaver is off and there is no sleep mode, there is no return, because the app then has no notion of "idle". The switch says it: "When the screensaver or sleep mode has been on for 5 minutes." Popping a pushed screen while the screensaver's `Modal` is up has to be checked on a real iPad before the PR is merged; tab changes do not pop anything.

## 8. Today on the screensaver

**What.** One band at the bottom with the next event ("Next, 4:00 PM" over "Soccer practice") and dinner ("Dinner" over "Vegetable lasagna"). With "Times only" the event part says "Next" over "4:00 PM"; dinner still shows. A part without content is left out, and without both there is no band. After the last event of the day the event part shows tomorrow's first event ("Tomorrow, 8:00 AM"): the first with a time, or one that takes the whole day ("Tomorrow, all day") when there is no other. When nothing more starts today but an event is still on, it says so, as the card on Today does ("Now, until 5:30 PM"). All-day events of today are not in the band. The band appears over photos and over the plain clock. Sleep mode never shows it.

**The same as on Today.** The events and dinner come from the same functions as the Today screen (`useAgenda`, `usePlannedDinner`), so repeating events, the household's day and the hidden dinner category are treated alike. Where the dinner tile is switched off, the band has no dinner, and dinner's event counts as an event, as on Today. A dinner is never suggested here. When some calendars could not be read, the band shows what is known of today, and nothing about tomorrow, because that would mean that today is over.

**Why a band and not lines inside the clock's panel.** The clock's panel can be scaled from small to large, moves through eight places and would grow to about 300 pt with four more lines. A low band leaves the middle of the photo free.

**Geometry.** On an iPad the band is 92 high, centred, at most as wide as the screen less 40 on each side, and 40 above the bottom edge. Labels are 22, titles 30 on one line. On an iPhone, and in a narrow Split View, the texts are 17 and 22. The parts stand one above the other where the width, divided by the text factor, is under 600: on an iPhone in portrait, and on the wall at the largest text sizes. An iPhone in landscape has them side by side at every text size, because it is too low for two rows. The texts grow with the text size setting and Dynamic Type up to factor 2. A long title is cut; a short part leaves its room to the other, and two long ones share the line equally. The widths are estimated with 10 percent to spare, so that Bold Text in the iOS settings cuts nothing. When a low screen would leave the clock less than 140 points, the band takes smaller text, and when even factor 1 has no room (a small iPhone in landscape with captions and the largest text) it is not shown. A pure function `bandPlace()` in `lib/screensaver/today-band.ts` gives position, height and `lift`, by how much everything else moves up.

- The clock keeps clear: `placeClock` gets the area without the band's height, its margin and a gap of 16. This covers the moving clock and all nine fixed places.
- The caption (`CAPTION_RESERVE`) moves up by the same amount.
- The mute button stays in its corner, beside the band. Raised above the band it would lie on the clock much more often. The band leaves that corner free whenever the screensaver shows photos, not only during a video, so it does not move when one starts. It still stands in the middle of the screen unless it is too wide for that.
- The room is kept from the first moment, before the events are read, so the clock does not move when the band comes, however long a slow calendar takes (it is given up on after 10 seconds). Only when everything has answered and there is nothing to say is the room given back.

**Legibility.** The panel is the clock's: black at `CLOCK_SCRIM_OPACITY` 0.6 with radius 28 and padding 24 and 14. On a pure white photo the white title has 5.7:1 and the label at 85 percent opacity 4.7:1. The clock's own options for transparency do not apply to the band, so nobody can make it unreadable by changing the clock.

**Burn-in.** The band hops with `pinnedDrift(burnInStep(now))`, the 8 pt ring that a pinned clock uses, every 4 minutes. It never glides.

**Time.** The clock of the Today screen stands still under the screensaver, so the band has one of its own (`lib/today/clock.ts`), with one timer. It runs while the band is there and not in the background. Both parts change in one step, also at midnight. External calendars are read every 5 minutes only while one is active, as on Today. A screen under the screensaver may poll them too, so the band reads only its own days, and only when nobody has read them for 5 minutes. At its first poll after midnight the covered Today screen goes on to the new day, so that both read the same days: one read every 5 minutes, as without the band.

**Errors.** The band has an error boundary of its own. What goes wrong in it takes the band away and gives its room back; the photos and the clock stay.

**Photos.** The photo and video layers are not drawn again for the band: `PhotoBackdrop` is drawn only for the slideshow itself.

**Video.** The band stays over videos with the same panel. It has no touches of its own: a tap on it dismisses the screensaver like a tap anywhere else.

**Privacy.** On a personal device and on an iPhone it is off until somebody turns it on, because a phone on a table shows it to anybody. On the wall it shows no more than Today does. "Times only" is for families with visitors. The band never shows a place, a description or a person.

**VoiceOver.** The screensaver's one label gets "Next: Soccer practice, 4:00 PM. Dinner: Vegetable lasagna" after date and countdown, and with "Times only" "Next: 4:00 PM". It is not announced when it changes.

## 9. A private event on a shared display

OpenSlate has no "private" flag for events, and adding one would need a migration and a change of the sync shape. It is not needed for this screen:

- Calendars of the device (EventKit) are chosen per device. A calendar that is not turned on for the wall never appears there. The Today settings say this where a person will look for it.
- An event entered in OpenSlate is for the household, and it already appears on every device in the Calendar tab. Today shows the same events as that tab and never more.
- The screensaver has its own, stricter choice.

If a real need for private OpenSlate events appears, it deserves its own issue, for the calendar, the widgets and notifications as well.

## 10. Time, sync and performance

**Which day.** Today is the household's day (`hooks/useHouseholdToday.ts`), not the device's day, and all times are shown in the household's zone, as in the calendar. A parent who travels therefore sees the family's day. When the device's zone has a different offset at that moment, the narrow form shows a line "Times at home" below the date.

**Midnight.** `useHouseholdToday` changes, all query keys follow, and the screen starts the new day by itself. The dinner tile changes to the new day's dinner at the same moment.

**Clock changes.** "In 48 minutes" and "ended" are calculated from instants, never from wall-clock times, so they are right across both changes. A day has 23 or 25 hours; the range runs from the start of the household's day to the start of its eighth day (`lib/calendar-layout.ts wallClockRange`), never by adding 24 hours. Tests cover March 14 and November 7, 2027 in America/New_York, and one zone that changes at midnight (America/Havana).

**Data that arrives by sync.** The change bus invalidates the queries of the changed tables, and the rows change in place. There is no spinner and no jump. Because the agenda does not scroll in the wide form, there is no scroll position to lose. What the event screen does when its event is deleted elsewhere stays as it is.

**Timers.** There are at most two while Today is in front:

1. One minute timer, aligned to the minute (`msToNextMinute`), in the small components `TodayClock` and `NextLabel`. Only these two render each minute.
2. One timer for the next change of the list (an event starts or ends, a chore block changes, midnight), modelled on `hooks/useBoardClock.ts` and `hooks/usePastEvents.ts`.

While tonight has no dinner and "Suggest meals" is on, the suggestion adds one for its next change (14:00, 20:00, midnight; `hooks/useSuggestions.ts`).

The screensaver's band has a clock of its own (section 8). All of Today's timers stop when another tab is in front, when the screensaver or sleep overlay is up (`presentation.isOverlayActive`) and when the app is in the background. They read the clock again when they resume. The weather chip has its own minute interval today; it takes the shared minute instead.

**Queries.** All read the local database, and all but the first are shared with the tabs through the query cache: events for today and the next seven days, external events for the same range, meals and repeating meals of the day, tasks, lists, countdowns, weather. Today starts no network request of its own, except when somebody presses Try again and a subscription has no saved copy. External calendars are polled every 5 minutes only while one is active, as now, or while Today says that something could not be read. Coming back to Today from another tab reads at once what is older than that. Only while tonight has no dinner and "Suggest meals" is on, the dinner tile also reads what the suggestions need, as the Meals tab does: the recipes, the pantry, two days of meals and the meal history. It calculates as there, in small pieces after the screen was drawn, and takes the result of the Meals tab when nothing has changed.

**Budget on the 6th generation iPad.** At rest: 2 small renders per minute, no query, no list render. First display after a cold start: the header before any query has answered, the agenda within 1 second of the household being loaded. The pure work (sorting 200 events, 40 tasks) stays under 16 ms in the unit test's budget (`lib/testing/perf-budget.ts`). The last two numbers are targets that the build must measure.

## 11. Accessibility

- **Order for VoiceOver.** Date and time as one element ("Thursday, May 13, 3:12 PM"), More button (iPhone), weather, all-day events, now, next, later, next days, footer, dinner, chores by person, groceries, Add, countdowns.
- **Names.** Next: "Next, in 48 minutes: Soccer practice, 4:00 to 5:30 PM, North field, for Leo and Robin", role button, hint "Opens the event". Chores: "Mia, 3 of 5 chores done", hint "Opens the chore wall". Groceries: the list's name, as in "Costco, 7 to buy", and "Add to Costco" for the button. The rows reuse the label of `ScheduleView`.
- "Today", "Dinner", "Chores", the grocery list's name and the day headings have the role header, so the rotor can jump.
- A suggested dinner: the heading "Suggested for tonight", then "Beef stew. You have everything. To buy: lemon." with the warnings, hint "Opens the meal planner"; then "Plan it", hint "Plans Beef stew for tonight", and "Another idea", after which the new title and its warnings are announced.
- The clock and "in 48 minutes" are not live regions. Nothing speaks by itself, except the toast after "Plan it" and after Undo, and the notice of 5.3 when it appears.
- Every target is at least 44 pt high; on the wall 48 to 60.
- Colour is never the only sign. A person has an initial, "done" has a check mark, an event has its time and title. The chore bars are decoration for the count beside them, because some member colours have less than 3:1 against the track.
- Contrast was calculated for all five themes. The lowest value for text is 4.5:1 (the out-of-date weather chip in the light theme; next is 4.6:1 in pastel). The dinner label must use `textPrimary`: `textSecondary` on the meal tint has only 4.2:1 in the light theme.
- With Reduce Motion the bars jump instead of growing (`ProgressBar` already does this). Nothing else on the screen moves.

## 12. Where every tile gets its data

| Piece | Reused as it is | To be extracted or extended |
|---|---|---|
| Events | `hooks/queries` `useEventsQuery`, `useExternalEvents` (`lib/external-calendar/providers.ts`), `eventsOnDay`, `toHouseholdDate`, `localDayStart` (`lib/calendar-layout.ts`), `resolveEventColor` (`lib/event-colors.ts`), `MemberAvatarStack` | The merging of local, external and meal events and the hiding of meal categories move out of `app/(tabs)/calendar/index.tsx` into `hooks/useCalendarEvents.ts`, used by both screens |
| Now, next, later | `lib/past-events.ts` | New and pure: `lib/today/agenda.ts` (`buildAgenda`, `fitRows`, `nextLabel`) |
| Whole day | `DayView`, `handleOpenDay` | The calendar tab learns `?day=`, read once and cleared like `?week=` in Meals |
| Dinner | `useMealsQuery`, `useMealSeriesQuery`, `occurrencesBySlot` and `slotView` (`lib/meal-repeat.ts`), `cellLines` and `cellSentence` (`lib/meal-sheet.ts`), `categoriesOf`, `categoryName`, `categoryTint` (`lib/meal-plan/categories.ts`), `useSuggestions`, `useIdeaSettings`, `useAddedToast`, `PantryToast` | `useSuggestions` can be asked for tonight only. What "Plan it" says moves to `lib/recipe-ideas/plan-toast.ts` |
| Chores | `useTasksQuery`, `buildWallColumns` (`lib/task-wall.ts`; its columns already have done, total, percent and the VoiceOver label), `ProgressBar` (`components/tasks/MemberProgress.tsx`), `useBoardClock` | The tasks tab learns `?wall=1&member=&from=`. `TasksWallView` gets an optional first member and scope |
| Groceries | `useListsQuery`, `resolveTargetListId` (`lib/meal-plan/review.ts`), `useCreateList`, `GROCERIES_LIST_NAME` | `ListDetail` learns to focus its add field (`?add=1`) |
| Countdowns | `useCountdowns({ limit })`, `countdownWords` | The tile is a new small view. `CountdownBand` stays with the calendar, because it takes its number of slots from the window's width |
| Weather | `useWeather`, `chipText`, `todayEntry`, `ForecastSheet` | `WeatherChip` gets a `size` ("bar" or "wall") and takes the minute from its parent |
| Undo, profiles, PIN | On the chore wall, unchanged | Nothing |
| Text | `components/ui/Text.tsx` | Nothing |
| Screensaver band | `CLOCK_SCRIM_*`, `pinnedDrift`, `burnInStep`, `placeClock`, `createTodayClock` | `lib/screensaver/today-band.ts`, `hooks/useTodayBand.ts`, `components/display/TodayBand.tsx`; `useAgenda` and `hooks/useTodayDinner.ts` are taken out of the Today screen for both |

**Leftovers.** Saved leftovers are a pantry item (`recipe-ideas.md` 3.3). Without a dinner tonight, the dinner tile suggests them before any recipe: "Leftovers: Beef stew", "Use by Saturday.", "Plan it", "Used up" and, with more to show, "Another idea". "Used up" removes the item, with Undo on a toast. Planned leftovers are a typed dinner like any other.

**Picture chores.** The pictures appear on the chore wall. The tile has only counts, so it does not need them.

## 13. Test plan

**Pure functions, unit tested**

- `buildAgenda`: running, next, later, ended, no end time, several starting together, over midnight, several days, both clock changes, a household zone that is not the device's, dinner left out only while its tile is on.
- `fitRows`: none fits, all fit, exactly full, the last one half visible.
- `todayForm`: every size in 3.2, the rail's edge at 996, factors 1, 1.25, 1.5 and 2.
- `homePath` and the visible tabs for each row of the table in 5.2, for missing and broken settings.
- `mayReturnHome` for each row of the table in section 7, and the test that classifies all routes.
- `bandPlace`: no overlap of clock, caption, mute button and band for the moving clock and all nine fixed places, clock sizes 50 to 200, every text size, with and without a caption, on iPads and iPhones in both directions. `components/display/today-band.test.tsx` checks the same in the real overlay, and that the photo layers are not drawn again.
- Normalizers for `today.device`, `today.tiles` and the new screensaver field, with a round trip through a backup for `today.tiles` and a proof that `today.device` is not in the backup.

The suggested dinner has its journey in `integration/journeys/today-dinner-idea.test.tsx`.

**Journeys** in `integration/journeys/today.test.tsx`, unless noted. The harness uses an iPad of 1080 x 810 and an iPhone of 393 x 852. Its seeded iPads open on the calendar with Today off; `start: 'default'` gives what the device itself does. What the app opens on (1, 10, links, notifications, a restore) is in `integration/journeys/today-start.test.tsx`, and everything about iPhones (11) in `integration/journeys/today-iphone.test.tsx`.

1. A shared iPad starts on Today. The next event, dinner, chores and groceries of the seeded household are visible. The other five tabs are there in their order.
2. Tapping the next event opens it. Closing it returns to Today.
3. Tapping a child's chore row opens the chore wall. The child ticks off a chore without a PIN. Exit returns to Today, and the count is one higher.
4. Add opens the grocery list with the field focused. The new item is saved, and Today shows one more.
5. The clock moves past the end of an event. The event leaves, the next one moves up, and the footer counts it. No query ran.
6. The clock moves past midnight. Date, agenda, dinner and chores belong to the new day.
7. Another device adds an event (written through `app.repos()`, standing in for sync). It appears in its place.
8. The household has no events, no dinner, no chores and no list. Each region shows its quiet state, and each button leads somewhere.
9. Tiles are switched off, a backup is made and restored into a fresh install. The tiles are still off; the start screen follows the device.
10. An existing install on a shared iPad is updated. The notice shows once. "Open on Calendar" is respected after a relaunch.
11. An existing personal iPhone is updated. The five tabs are unchanged, and the app starts on the calendar. After "Show Today" is turned on, More is reachable from Today, and every settings screen still opens. Also there: a shared iPhone with its notice, links and notifications, switching while Today, More or a screen under More is open, a header or page that cannot be drawn, and three sizes of iPhone in both directions.
12. `integration/journeys/today-return.test.tsx`: the display sits on the Meals tab and the screensaver covers it for 4 minutes: Meals is still there. After 6 minutes: Today. The same from `list/[id]` with an empty field (Today) and with typed text (stays, text intact), from `recipe/[id]` and from `event/import` (both stay). Also there: links and notifications during the cover, system alerts, sleep mode, a device that iOS locked, and the devices on which nothing changes.
13. `integration/journeys/today-screensaver.test.tsx`: the band shows the next event and dinner, "Times only" hides the title, "Off" hides the band, and sleep mode never shows it. Also there: what each kind of device does by itself, events and midnight passing without a moment in which the band is gone, changes from another device, and that "Off" reads nothing.

**On a real 6th generation iPad**, before the sixth PR is merged: read it from 1.5 m by day and in the evening, in pastel and dark; measure the cold start; leave it on for a day and check memory and the time; test VoiceOver once through the screen; pop a pushed screen under the screensaver.

**Guards that must stay green:** `components/ui/text-guard.test.ts`, `theme/no-color-literals.test.ts`, `lib/time-format-guard.test.ts`, `lib/no-cloud-code.test.ts`, `lib/device-neutral-copy.test.ts`, `lib/screensaver/presented.test.ts`, `lib/calendar-screen-a11y.test.ts`.

## 14. Build order

Each PR is useful by itself, can ship by itself, and needs no migration and no change of the sync shape. PRs 2 to 5 are visible only to someone who turns Today on. "Tier" is the kind of worker that should build it.

| PR | Content | Files | Tier | Accepted when |
|---|---|---|---|---|
| 1. The calendar opens on a given day | Extract `useCalendarEvents`. Add `?day=YYYY-MM-DD`, which opens the day view with "Back to month" | `hooks/useCalendarEvents.ts`, `app/(tabs)/calendar/index.tsx` | sonnet | All calendar tests pass unchanged. A link with a valid day opens it, and a broken one opens today. The parameter is cleared after use. The calendar file gets shorter, and no merge code exists twice |
| 2. Today with the agenda | Route, tab, rail; header with date and clock; agenda in all three forms; Settings, Display, Today screen with "Show Today". Off for everybody, offered on iPads only | `app/(tabs)/today/index.tsx`, `components/today/*`, `lib/today/{agenda,layout,settings,store}.ts`, `hooks/useTodaySettings.ts`, `app/(tabs)/_layout.tsx`, `lib/tab-shell.ts`, `app/settings/today.tsx`, `lib/settings/menu.ts`, `lib/db/kv-keys.ts` | opus | With the switch off nothing differs. With it on, journeys 2 and 5 to 7 pass for the agenda. Two leaf renders per minute, proven by a render count test. Text sizes and forms as in section 3 |
| 3. Dinner and groceries | Two tiles, their switches, `today.tiles` in backups, `?add=1` | `components/today/{DinnerTile,GroceriesTile}.tsx`, `components/lists/ListDetail.tsx`, `app/list/[id].tsx`, `lib/db/backup.ts` | sonnet | Journeys 4 and 9. Dinner appears once. Hidden dinner category: no tile |
| 4. Chores | The tile; the tasks tab opens the wall by link; Exit returns to Today | `components/today/ChoresTile.tsx`, `lib/today/chores.ts`, `app/(tabs)/tasks/index.tsx`, `components/tasks/TasksWallView.tsx` | sonnet | Journey 3. Counts equal those of the wall it opens. 1, 4, 5, 8 and 10 people are drawn as in section 3. The wall opened from the Tasks tab behaves as before |
| 5. Countdowns and weather | The tile, and the larger weather chip | `components/today/CountdownTile.tsx`, `components/weather/WeatherChip.tsx` | sonnet | Both vanish when they have nothing to show. The calendar's chip looks as before. No extra minute interval |
| 6. Today becomes the first screen of shared displays | Defaults by device mode, `homePath`, the notice, "Open the app on Today" | `lib/shell/route.ts`, `contexts/HouseholdContext.tsx`, `app/index.tsx`, `hooks/useFirstRunGate.ts`, `app/onboarding/index.tsx`, `app/settings/data.tsx`, `components/today/TodayNotice.tsx` | opus | Journeys 1, 10 and the unchanged part of 11. No flash of the calendar at launch. Deep links and notifications open their target. The check on the real iPad is done |
| 7. Return to Today | The rule of section 7 with both safeguards | `lib/shell/return-home.ts`, `hooks/useReturnHome.ts`, `hooks/useUnsavedInput.ts`, `components/display/ScreensaverProvider.tsx`, `components/lists/ListDetail.tsx` | opus | Journey 12. Every route is classified. Nothing typed is lost in any case of the table |
| 8. Today on the screensaver | The band and its setting | `lib/screensaver/{settings,today-band}.ts`, `components/display/{Screensaver,TodayBand}.tsx`, `app/settings/screensaver.tsx` | opus | Journey 13. No overlap in the placement test. With "Off" the screensaver is the same as before, to the point |
| 9. Today on the iPhone | "Show Today" on personal iPhones, and Today as the start of shared ones with its notice; More as a button | `app/(tabs)/_layout.tsx`, `components/today/TodayHeader.tsx`, `app/(tabs)/more/index.tsx`, `app/settings/today.tsx` | sonnet | Journey 11. Never more than five tabs on an iPhone. All More entries are reachable |

PR 7 and 8 both touch `ScreensaverProvider.tsx` or `Screensaver.tsx`, and the open PR #493 (keep the screen on, Guided Access) touches the provider, `lib/screensaver/settings.ts`, `lib/screensaver/presented.ts`, `lib/db/kv-keys.ts`, `hooks/useLocalInvalidation.ts` and the More screen. It should be merged before PR 2, or PR 2 has to be rebased. PRs 3, 4 and 5 can be built in parallel after PR 2; PRs 7, 8 and 9 after PR 6.

**What the issues ask for, and where it is.** #367: first tab and start screen (2, 6), date and time (2), events (2), dinner and groceries (3), chores (4), screensaver band (8), return (7), iPhone with five tabs (9). #256: tiles with real data (3 to 5), switches that survive a backup (3), narrow widths with normal tabs (2), start on Home (6). The week grid is replaced as described in 3.1.

## 15. Not part of this

- Moving or resizing tiles, more than the four tiles, tiles for photos, pantry or rewards.
- Ticking off chores or changing events directly on Today.
- A private flag for events.
- Home Screen widgets (#253). They can reuse `buildAgenda`.

## 16. Questions for the owner

The recommended answer is used unless the owner says otherwise.

1. **#256 asks for a week calendar on this screen. May the agenda with the next seven days replace it?** Recommended: yes. A week grid cannot be read from 1.5 m on this iPad.
2. **Should Today appear on the parents' iPhones without asking?** Recommended: no. They keep their five tabs, and each parent can turn it on.
3. **May the wall's screensaver show event titles from the first day?** Recommended: yes, on shared displays only. "Times only" and "Off" are in the settings.
