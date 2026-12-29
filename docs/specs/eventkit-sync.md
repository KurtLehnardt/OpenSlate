# Calendar sync with the iPad's own calendars (EventKit)

Status: draft for review. Closes #188. Refs #97, #189, #190.

## 1. Problem

Families keep their schedules in iCloud, Google, Outlook or Exchange calendars. OpenSlate only shows the events that were typed into OpenSlate itself, so a family that uses OpenSlate on a kitchen iPad has to enter every event twice.

iPadOS already holds all of those accounts. A person adds a Google, Outlook or Exchange account once in the iPad's Settings app, and the system Calendar app then shows and edits those events. If OpenSlate reads and writes the iPad's calendars through EventKit, it gets every account the person has already set up, with no sign-in screens, no server and no tokens of its own.

## 2. Scope and non-goals

In scope:

- Reading events from the device calendars the user selects and showing them in every calendar view, merged with OpenSlate's own events.
- Creating, editing and deleting events in a writable device calendar from OpenSlate.
- Mapping each selected calendar to household members, so the member filter and member colours work for device events.
- A Settings screen for the permission, the calendar picker, the member mapping and the default calendar for new events.
- A small provider seam (`lib/external-calendar`) that a second provider (ICS subscriptions) can plug into.

Non-goals:

- No server, no account, no network request. OpenSlate never talks to Google, Microsoft or iCloud. Only iPadOS does that, on the person's behalf.
- Device events are never copied into OpenSlate's SQLite database. They are read live from EventKit for the visible range.
- Device events are not included in OpenSlate's own reminder notifications (iPadOS already notifies for them), and they are not included in backups. Only the settings are.
- Moving an existing event from one calendar to another.
- Editing attendees, invitations, travel time, URLs or attachments. Those are left untouched on edit.
- Creating, renaming or deleting calendars, and managing accounts. That belongs to the Calendar app and the iPad's Settings.
- Android. The app is an iPad app first. The code uses `expo-calendar`, which also supports Android, but only iPadOS behaviour is specified and tested.
- Reminders (the EventKit "reminders" entity). Only events.

## 3. User stories

- As a parent, I want to turn on my iCloud and work Google calendars in OpenSlate so the kitchen iPad shows everything the family has on.
- As a parent, I want each calendar to belong to a family member so that filtering by that person shows their calendar and the event takes their colour.
- As a family member, I want to add an event on the kitchen iPad and have it appear in my Google calendar on my phone.
- As a family member, I want to move or delete an event from OpenSlate and have it change in my calendar everywhere.
- As a person who does not want OpenSlate to see my calendars, I want everything to work as it does today if I never allow access, and I want to know it stays on the iPad if I do.

## 4. Requirements

Each requirement has acceptance criteria that a test or the manual checklist (section 9) proves.

### R1. Permission

Settings, Calendars explains what is read and asks for full calendar access through `expo-calendar`.

- R1.1 The screen states in plain words that events are read from and saved to the calendars the person chooses. That this happens on the device only, and that nothing is sent anywhere by OpenSlate, is said by `PRIVACY.md` and the iOS permission text, not by the screen (#545).
- R1.2 When access has not been asked for, the screen shows a button that asks for it. Pressing it calls `requestCalendarPermissionsAsync` and the screen updates to the answer.
- R1.3 Full access is requested, not write-only access. `app.config.ts` adds the `expo-calendar` config plugin with a `calendarPermission` text, which produces `NSCalendarsFullAccessUsageDescription` (and the older `NSCalendarsUsageDescription`). The reminders usage string is disabled because OpenSlate does not use reminders.
- R1.4 When access is denied or restricted, the screen says so, explains how to turn it on (iPad Settings, OpenSlate, Calendars) and shows a button that opens the app's settings page (`Linking.openSettings`). `expo-calendar` reports a restricted state (for example Screen Time or a device manager) the same way as a refusal, so there are three states (granted, undetermined, denied) and the denied text also mentions that the choice may be restricted. iPadOS reports "Add Events Only" (write-only access) as a refusal too, so the denied text says that full access is needed, that "Add Events Only" is not enough and that it must be changed to "Full Calendar Access", with the Open Settings button.
- R1.5 When access is never granted, no `expo-calendar` read or write call is made by the calendar views, and the app behaves exactly as it did before this feature.
- R1.6 The permission state is read again when the app returns to the foreground, so a change made in iPad Settings shows without a restart.

### R2. Calendar picker

- R2.1 When access is granted the screen lists the device's event calendars grouped by account (source), for example iCloud, Gmail, Exchange, Other. Each row shows the calendar's colour and name.
- R2.2 Each row has a switch that turns the calendar on or off in OpenSlate. Default: all off. Nothing from the device shows until the user turns a calendar on.
- R2.3 Calendars are listed in a stable order: sources alphabetically with iCloud first, calendars alphabetically inside a source. Calendars that cannot be modified are labelled "Read only".
- R2.4 A subscribed or birthday calendar is listed like any other and is read only.
- R2.5 A selected calendar id that no longer exists on the device is ignored and never makes the screen or the calendar views fail.

### R3. Member mapping

- R3.1 Each selected calendar can be assigned to zero or more household members, shown as member chips under the calendar row.
- R3.2 A device event takes the members of its calendar. The member filter (`lib/calendar-filter.ts`) therefore includes or excludes it exactly as it does an OpenSlate event with those members.
- R3.3 A device event of an unassigned calendar is shown with the label "Family", is not tied to any member, and is always visible under the member filter (the existing rule for unassigned events).
- R3.4 A device event's colour is the colour of its first assigned member when there is one. With no member it is the calendar's own colour. Colours go through `resolveEventColor`.
- R3.5 A member who was removed from the household is ignored in the mapping.

### R4. Display

- R4.1 Events from the selected calendars appear in the Month, Week, Day and Schedule views, and in the split month view's day pane, merged with OpenSlate events.
- R4.2 They are read live from EventKit for the range the screen shows. No row is written to SQLite.
- R4.3 Recurring device events arrive already expanded from EventKit, one entry per occurrence, and each occurrence has a distinct key.
- R4.4 An all-day device event shows as all-day on the right day. A multi-day all-day event covers each of its days and does not spill onto the day after it ends. EventKit reports an all-day end at the end of the last day or at the midnight after it, and both are handled.
- R4.5 A timed event that crosses midnight, or lasts several days, renders on each day it covers.
- R4.6 Times use the app's 12 or 24 hour setting, through the existing formatters. No new time formatting code is added.
- R4.7 Cancelled events are not shown.
- R4.8 Wherever the app lists today's events outside the Calendar screen (the screensaver and any dashboard that does), the same `useExternalEvents` hook is the source. At the time of writing no such place exists, so no screen other than Calendar changes. The hook is the only thing a later screen needs.
- R4.9 If a provider throws, the other providers' events still show. A failing EventKit read shows OpenSlate's own events as before.

### R5. Create

- R5.1 The event form has a "Calendar" field with the choices "OpenSlate (this device)" and every selected calendar that allows modifications. The default is "OpenSlate (this device)", or the default calendar the user chose in Settings.
- R5.2 Saving with a device calendar creates the event in EventKit in that calendar with the title, start, end, all-day flag, location, notes, a repeat rule and a reminder, and the event then appears in the views.
- R5.3 With a device calendar chosen, the form hides the member picker and the colour picker, because a device event takes its members and colour from its calendar. It says so in one line.
- R5.4 Saving with "OpenSlate (this device)" behaves exactly as it does today.
- R5.5 Repeat presets and the custom repeat that the form already offers are converted to an EventKit recurrence rule. A rule that EventKit cannot express is refused with a clear message before anything is written.
- R5.6 If EventKit rejects the write, the form stays open with the error shown and nothing is lost.

### R6. Edit and delete

- R6.1 Tapping a device event opens the same event detail screen and the same form that OpenSlate events use.
- R6.2 An event in a calendar that does not allow modifications opens a read-only detail: no Edit button, a line saying "Read only" with the calendar's name.
- R6.3 Editing and deleting a writable event writes through EventKit.
- R6.4 For a recurring device event, saving and deleting always ask "This event only" or "All future events" (EventKit `futureEvents` false or true). The change is never applied to the whole series without that choice, and Cancel does nothing. "All events" is never offered for a device event, and a write that is asked for it is refused rather than treated as "All future events".
- R6.5 The detail shows the source calendar's name. The edit form shows the calendar as a fixed label (an event is not moved between calendars).
- R6.6 If the event no longer exists (deleted on another device meanwhile) the detail says so instead of crashing, and the views refresh.
- R6.7 An edit sends only the fields the form can change, so attendees, URLs and other fields on the event are kept. EventKit resets the alarms and the availability of an event when an update omits them, so an edit always sends the event's own alarms and availability back. When the reminder changed, only the matching "N minutes before" alarm is replaced, removed or added.
- R6.8 A repeat the form cannot express (for example "the second Tuesday of the month", a yearly rule by month, a monthly rule by day of the month) is shown on the detail and in the form as read only text and is never written back. Removing a repeat ("Never") is supported and needs the choice "All future events".
- R6.9 A write to a repeating event must hit the occurrence that was tapped. Before it, OpenSlate asks the native module for the occurrence the way the write will and refuses unless it is the tapped one; after it, OpenSlate checks the calendar and reports a delete that left the occurrence or an edit it cannot find. A plain event is looked up without an occurrence start. A delete or update of an event that is not found fails with an error that the screen shows; the screen never reports a success that did not happen.
- R6.10 The detail of a device event is read fresh each time it is shown (no stale time, not kept after the screen closes), after every write and when the app returns to the foreground. A save and a delete read the event again first, and a save refuses with a message when the event changed after the form was opened, so a stale form cannot revert another change. A failed write or a missing event also refreshes the calendar views.

### R7. Freshness

- R7.1 Device events refresh when the app returns to the foreground, when the visible range changes, and when the settings (selected calendars, mapping) change.
- R7.2 `expo-calendar` 15 does not expose a change notification, so while the Calendar screen is visible and calendar access is granted the events refresh every 5 minutes. The poll stops when the screen is not visible, and nothing polls or refreshes in the background when access has not been granted (R1.5).
- R7.3 After OpenSlate writes to EventKit, the views refresh immediately.
- R7.4 The calendar screens that are lists support pull to refresh (Schedule view). The pull spinner shows only for a pull the person made, never for a background refresh.

### R8. Storage

Settings live in kv, as small JSON strings, and all three keys are added to `BACKUP_KV_KEYS`. There is no schema migration.

- R8.1 `calendar.device.selected`: JSON array of selected calendar ids.
- R8.2 `calendar.device.members`: JSON object from calendar id to an array of member ids.
- R8.3 `calendar.device.target`: the default calendar for new events, either `local` or a calendar id.
- R8.4 Unreadable, wrongly shaped or unknown stored values read as the defaults (nothing selected, no mapping, `local`) and never throw.
- R8.5 Restored on another iPad, ids that do not exist there are ignored without a crash, and the settings screen shows only calendars that exist on this device. Ids that match nothing are not written back until the user changes something.
- R8.6 Saving a change is one read and one write in a transaction, so two quick toggles cannot overwrite each other.

### R9. Privacy

- R9.1 No network call is added. `lib/no-cloud-code.test.ts` passes unchanged.
- R9.2 `PRIVACY.md`, `store/data-safety.md` and the store listing copy say that calendar data is read and written on this device only, only after the user allows it, and is never sent to OpenSlate or to anyone else by OpenSlate. The "no device calendar" statements are corrected.
- R9.3 The `NSCalendarsFullAccessUsageDescription` text states the same promise.

### R10. Accessibility and design

- R10.1 Colours come from theme tokens. A device calendar's colour is data and is only passed through `resolveEventColor` or as a style value from data. No colour literal is added, and the colour literal guard passes.
- R10.2 Every control is at least 44 points tall.
- R10.3 VoiceOver labels include the source calendar name, for example "Dentist, 3 PM to 4 PM, Family, Work". The source name read is the calendar's own name; the account name is read in the Calendars settings screen and on the event detail.
- R10.4 Any new modal goes through `usePresented`, so the screensaver gate holds.
- R10.5 Switches and chips expose role and state.

## 5. Provider seam

`lib/external-calendar/types.ts` defines `ExternalEvent` and `ExternalEventProvider` exactly as agreed with the ICS subscription work. `lib/external-calendar/providers.ts` holds one small array of providers and the `useExternalEvents(range)` hook, which merges every provider's events, sorted by start and de-duplicated by `key`, and survives a provider that throws. The device provider lives in `lib/external-calendar/device/`. The calendar screen adapts `ExternalEvent` to the shape its views already take (`CalendarEventData`) in one function, `externalToCalendarEvent`.

Each provider is its own query, so a slow or failing provider never holds up the others. A provider call is wrapped so that a synchronous throw is a rejection, and a provider that does not answer within 10 seconds (`PROVIDER_TIMEOUT_MS`) is given up on and logged. An optional `routeFor(event)` on `ExternalEventProvider` names the screen that opens one of its events; the Calendar screen opens an event through the provider it came from (`routeForExternalEvent`) and never builds a device reference itself. An optional `isActive()` says whether a provider can produce events at all (the device provider: calendar access was granted). `useExternalEvents` polls and refreshes on foreground only while some provider is active, so a second provider polls independently of EventKit permission. `types.ts` documents the all-day convention every provider follows: start at device-local midnight of the first day, end at 23:59:59.999 of the last day, inclusive. `providers.ts` documents the seam and how to add a provider at the top of the file.

`key` is `${sourceKind}:${sourceId}:${eventId}:${startISO}`, where `startISO` is the occurrence's start as a UTC ISO string, so every occurrence of a recurring event has its own key.

## 5a. Native patch

`expo-calendar` 15.0.8 has native defects that corrupt device calendars, so the repository patches it with `pnpm patch` (`patches/expo-calendar@15.0.8.patch`, registered under `pnpm.patchedDependencies` in the root `package.json` and in `pnpm-lock.yaml`, applied by `pnpm install --frozen-lockfile`):

- `getEvent(with:startDate:)` returned the first event of a series whenever the asked start differed from it, and its search loop stopped at the first other event. The patch returns the first event only when its start is the asked start, and otherwise finds the occurrence by id and exact start.
- `deleteEventAsync` returned silently when the event was not found. It now throws.
- An update reset the alarms and the availability when they were omitted. They are optional now and unchanged unless sent.
- A null `recurrenceRule` was ignored, so Repeat "Never" did nothing. A new optional `clearRecurrenceRule` flag removes the repeat.

`lib/external-calendar/device/native-patch.test.ts` fails if the patch, its registration, its lockfile entry or its content disappears. The JS probe of R6.9 does not depend on the patch: with the unpatched module it refuses the write instead of editing the wrong occurrence. The Swift changes are parsed (`swiftc -parse`) but have not been compiled or run against EventKit; the manual checklist covers them. Bumping `expo-calendar` requires porting the patch.

## 6. Data model

| kv key | Value | Default | In backup |
| --- | --- | --- | --- |
| `calendar.device.selected` | `["<calendarId>", ...]` | `[]` | yes |
| `calendar.device.members` | `{"<calendarId>": ["<memberId>", ...]}` | `{}` | yes |
| `calendar.device.target` | `"local"` or `"<calendarId>"` | `local` | yes |

Nothing else is stored. Events, calendars and the permission state are read from the system each time.

An event reference used in the detail route is `ek:` followed by JSON of the EventKit event id and the occurrence start, URL encoded. EventKit event ids can contain characters such as `:` and `/`, so the key is not parsed back into parts.

## 7. Permission flow

1. First visit to Settings, Calendars: the state is "undetermined". The screen explains what is read and shows "Allow calendar access".
2. The button calls `requestCalendarPermissionsAsync`. iPadOS shows its own prompt with the usage text. The screen updates to granted or denied.
3. Granted: calendars are listed and the picker, mapping and default calendar appear.
4. Denied or restricted: the screen shows the explanation and "Open Settings". After the person changes it and returns, the foreground refresh re-reads the state.
5. Revoked later while calendars are selected: the stored selection is kept, the provider returns no device events, and the screen shows the denied state. Granting access again brings the selection back.

## 8. Conflicts and edge cases

- Permission revoked while the Calendar screen is open: the next refresh returns no device events and nothing fails.
- Selected calendar deleted on the device: ignored (R2.5). Its member mapping stays in kv until the user changes the mapping, and is ignored.
- Event deleted elsewhere between opening the detail and saving: the write fails with a message, the form stays open, and the views refresh.
- Event edited elsewhere: the next refresh shows it. OpenSlate does not merge, the last write wins, as in the Calendar app.
- Time zones: EventKit gives instants. Timed events are converted to the household time zone with the existing wall-clock helpers. All-day events use the calendar day, whatever the zone.
- Daylight saving: handled by the same wall-clock helpers, no special case.
- Very large ranges: only the visible range is read. The schedule view reads 60 days as it does today.
- Duplicate events (the same event in two selected calendars) show twice, as in the Calendar app.
- Declined invitations and cancelled events: cancelled events are hidden. Declined ones are shown, as the Calendar app does by default.
- A moved (detached) occurrence may be reported by EventKit without a repeat rule. OpenSlate treats it as part of a series (it reports `isDetached`, or was found through its series) and asks for "This event only" or "All future events". Before every write or delete, plain events included, the native lookup is asked for the event and the write is refused unless it starts at the time the screen showed.
- An edit sends the start and end only when the person changed them (compared to the minute). An event that is not on a five minute mark keeps its exact time, and the form shows it unrounded. A new event is still rounded to five minutes.
- A repeat can only be changed or stopped with "All future events", as in Calendar.app.
- An event organized by someone else (EventKit reports an organizer who is not this user) is read only, as are events of read only calendars.
- Location, email and procedure alarms, and a structured location (a place with coordinates), may not round-trip exactly through expo-calendar (it reads `coords` where the write side takes `coord`). The form sends a location or note back unchanged when its text was not edited, and alarms are sent back as read, but an event with such an alarm or a map location should be checked in Calendar.app after the first edit.
- Recurring event edits use `futureEvents` and the occurrence's start date, so one occurrence or all later ones change, never the past ones.
- The member filter is session only, as today. Device events obey it as in R3.2.

## 9. Test plan

Tests run under vitest in node with `expo-calendar` mocked at the module boundary. The screens have no renderer in this repo, so they are covered by pure logic tests and by source guard tests, as the other screens are.

| Requirement | Tests (file) |
| --- | --- |
| R1.1, R1.3 | `lib/external-calendar/device/config.test.ts` reads `app.config.ts`: plugin, `calendarPermission` text, reminders disabled |
| R1.2, R1.4, R1.5, R1.6 | `lib/external-calendar/device/permission.test.ts` (state mapping, request, settings text) and `device/provider.test.ts` (no read when not granted) |
| R2.1 to R2.5 | `lib/external-calendar/device/calendars.test.ts`: normalising, grouping, ordering, stale ids |
| R3.1 to R3.5 | `lib/external-calendar/device/settings.test.ts` (members) and `lib/external-calendar/to-calendar-event.test.ts` (labels, colour, filter) |
| R4.1, R4.9, provider isolation, `routeFor` | `lib/external-calendar/merge.test.ts` (hung and throwing providers), `providers.test.ts`, `refresh.test.ts` (provider keys) |
| R4.2, R4.3, R4.7 | `lib/external-calendar/device/provider.test.ts` |
| R4.4, R4.5, R4.6 | `lib/external-calendar/device/map-event.test.ts`, `to-calendar-event.test.ts` |
| R5.1, R5.3 | `lib/external-calendar/device/targets.test.ts`, and `a11y.test.ts` for the form field |
| R5.2, R5.5, R5.6 | `lib/external-calendar/device/write.test.ts`, `recurrence-map.test.ts` |
| R6.4 prompt choices | `lib/event-edit-prompt.test.ts` |
| R6.1, R6.5, R6.6 | `lib/external-calendar/device/event-ref.test.ts`, `detail.test.ts` |
| R6.2, R6.3, R6.4, R6.7, R6.8, R6.9 | `lib/external-calendar/device/write.test.ts`, `detail.test.ts`, `recurrence-map.test.ts`, `occurrence` probes in `write.test.ts` |
| R6.10 | `lib/external-calendar/device/actions.test.ts` |
| Native patch | `lib/external-calendar/device/native-patch.test.ts` |
| R7.1 to R7.3 | `lib/external-calendar/refresh.test.ts` and an addition to `hooks/useLocalInvalidation.test.ts` |
| R8.1 to R8.6 | `lib/external-calendar/device/settings.test.ts`, backup key test in the same file |
| R9.1 | `lib/no-cloud-code.test.ts` (unchanged), plus `lib/external-calendar/privacy-copy.test.ts` for R9.2 |
| R10.1, R10.2, R10.3, R10.4, R10.5 | existing `theme/no-color-literals.test.ts` (unchanged), `lib/external-calendar/a11y.test.ts` (source guards: `usePresented`, 44 point sizes, labels via the source name in each view, route exists, modals gated by `usePresented`) |

## 10. Manual iPad test checklist

Needs a native rebuild (`expo-calendar` is a native module, patched by `patches/expo-calendar@15.0.8.patch`; an old dev client crashes because the routes import the native module), run on a real iPad with at least an iCloud calendar and, ideally, a Google or Outlook account added in iPad Settings.

1. Fresh install: the Calendar tab looks and works as before. More has a "Calendars" row.
2. Open More, Calendars. Read the explanation. Tap "Allow calendar access". The iPadOS prompt shows the usage text. Choose Don't Allow: the screen shows the denied state and "Open Settings". Tap it, turn Calendars on for OpenSlate, return: the screen shows the calendars without a restart.
3. Calendars are grouped by account with their colours. All are off. The Calendar tab shows no device events.
4. Turn on iCloud Home. Its events appear in Month, Week, Day and Schedule, merged with OpenSlate events, in the calendar's colour.
5. Assign it to one member. The event takes the member's colour. Filter by that member: the events stay. Filter by another member: they hide. Unassign: they show as "Family" and are visible under any filter.
6. An all-day event, a three-day all-day event, an event that crosses midnight and a weekly repeating event all draw correctly in every view. Switch Settings, Display, Time format between 12 and 24 hours: device event times follow.
7. Create an event in OpenSlate with Calendar set to a Google calendar. It appears in the Calendar app and on another device after sync. The member and colour pickers are hidden with the one-line note.
8. Open a device event, edit its title and time, save. The Calendar app shows the change. Delete another one: it is gone.
9. Open a repeating device event, edit it: the prompt offers "This event only" and "All future events". Cancel does nothing. Each choice changes the right occurrences in the Calendar app.
10. Open an event from a read-only calendar (a subscribed or holiday calendar): no Edit button, "Read only" and the calendar name shown.
9a. Weekly repeating event starting Dec 6: tap the Dec 20 occurrence. The detail shows Dec 20. Edit its title with "This event only": only Dec 20 changes. Edit another with "All future events": Dec 6 stays as it was and later ones change. Delete the Dec 27 one with "This event only": only it disappears. Set Repeat to Never with "All future events": the later repeats are gone. Check that alarms and "Show as" (free or busy) of an edited event are unchanged in the Calendar app.
9b. An event with a monthly "second Tuesday" repeat: the form shows its repeat as read only text, and saving a new title keeps the repeat.
9c. A single, non-repeating event: open it, edit and delete it several times in a row: it is never reported as "no longer on the calendar".
9d. In Calendar.app, move one occurrence of a repeating event to another day or time (a detached occurrence). In OpenSlate open that occurrence, edit its title, then delete it. Only that occurrence changes or disappears: the rest of the series and the series' first occurrence are untouched. If OpenSlate cannot be sure it has the right occurrence it refuses with "could not find this occurrence" and changes nothing.
9e. Create an event that starts at 14:52 and ends at 15:52 in Calendar.app, and another at 23:58 to 00:28. Edit only the title of each in OpenSlate: the start and end times and the day stay exactly as they were. Do the same for a weekly event at 14:52 with "All future events": no occurrence moves. Then change a time: the new time is saved.
9f. Change the Repeat of a repeating event with "This event only": OpenSlate refuses and asks for "All future events". An invitation that someone else organizes shows as read only (no Edit button).
11. Change an event in the system Calendar app, return to OpenSlate: it updates on return. Leave OpenSlate on the Calendar tab, change an event on another device and wait up to 5 minutes: it updates.
12. Settings, Calendars, "New events go to": choose a calendar. A new event's form defaults to it. Choose "OpenSlate (this device)" to go back.
13. Back up, erase, restore (or restore on another iPad): the selection, mapping and default come back for calendars that exist and nothing crashes for those that do not.
14. Turn Calendars off for OpenSlate in iPad Settings, return: device events disappear, OpenSlate events stay, no error.
15. VoiceOver: a device event reads its title, time and source calendar. Every control in Settings, Calendars can be reached and has a role and state.
16. Turn on the screensaver and sleep mode while the form or Settings, Calendars is open: the screensaver gate behaves as for other sheets.

## 11. Open questions and decisions

- Full access is used rather than write-only access because OpenSlate must read events to show them.
- A change notification would make the 5 minute poll unnecessary. `expo-calendar` 15 has none. If a later version adds one, the poll in `lib/external-calendar/refresh.ts` can be replaced without touching the screens.
- The ICS provider (separate work) adds itself to the registry array in `providers.ts`. Nothing in this change depends on it.
