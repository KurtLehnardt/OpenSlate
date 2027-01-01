# Import events from a photo, PDF or text (on device)

Status: implemented in this pull request. Closes #184, refs #183 and #185.

## 1. Problem

A lot of a family's schedule arrives as something that is not a calendar entry: a photo of the school's
month page, a screenshot of a team schedule, a PDF from the district, a party invitation, a dentist reminder, an email that says
"Tuesday, March 3 at 4:30 PM". Today every one of those is typed in by hand. Skylight calls the fix "Magic
Import" and does it with a cloud service.

Issues #183 and #184 describe the same feature with the user's own AI key. OpenSlate has no backend and the
AI settings (#84, #85, #87) are not built, so this pull request delivers the part that needs no key and no
network: read the text on the device, find the events in it with a deterministic parser, and let the person
check them before anything is saved.

## 2. Scope and non-goals

In scope:

- A Calendar "+" menu entry, "Import events", opening an import screen with four sources: Take photo, Choose
  photo, Choose PDF, Paste text.
- Reading the text of a photo with the existing on-device recogniser (Apple Vision, the local module
  `modules/openslate-text-recognition`). No second OCR path is added.
- Reading the text layer of a PDF with PDFKit, added to the same local module (a few lines, no new
  dependency). A PDF that is a scan has no text layer; the screen says so and suggests a photo.
- A pure TypeScript parser, `lib/event-import/`, that turns lines of text into candidate events.
- A review screen: every candidate with a checkbox, inline editing, the existing event form for full
  editing, member assignment, the target calendar, a duplicate check, then "Add N events". Nothing is saved
  without that tap. Undo removes the batch just added.

Non-goals (later, and optional):

- A network request in this mode. Reading with the user's AI key came later (#183, section 2.1).
- The share extension (#185 other half: Mail, Files and Google Docs sharing into the app). The import screen
  accepts text, so the share handler can open it later; that wiring needs the share extension from #152
  ([share-extension.md](share-extension.md), section 2.2 on later kinds).
- Reading handwriting, month grids with events drawn in cells, and tables where a column holds the dates and
  another column the titles. See section 5.
- Recurring events ("every Tuesday"). A line that says a thing repeats is skipped, never turned into a single event.
- Languages and date formats other than US English (no "3 March", no "03.03.2026", no relative dates such as "tomorrow").

### 2.1 Reading with the family's own AI key (#183)

In a build with AI, when a parent has set up a provider (`docs/specs/recipe-ideas.md` 9 and 10), the screen also
offers "Read the text with Claude" and "Read a photo with Claude". Without one it shows and sends nothing new.

- **What goes out:** the text in the box, or one photo. A PDF is read on the device first, as in the other mode, and
  its text goes through the box. So the file, its metadata and hidden pages stay here, it works with every provider,
  and no new native module is needed. A scan has no text, so the screen suggests a photo. Not taken: the PDF block of
  a provider (not every provider has one, and the whole file goes along) and rendering the pages to pictures (native code).
- **Limits:** 20,000 characters, cut at the end of a line, and the sheet says so. One photo. 40 items in an answer,
  100 characters for a title and a place.
- **The order:** consent for documents (once), the sheet with this text or photo (every time), the PIN, one request.
  `hooks/useSendDocument.ts` is the only way, and source tests keep it so.
- **The answer** is read strictly (`lib/ai/extract-schema.ts`). An item that is not valid is dropped and counted.
- **Dates:** the model copies a date as it is written, often without a year. `lib/ai/extract.ts` finds the real day with
  `resolveDate` from today in the household's time zone, so the date of today is not sent. A weekday that does not
  agree, or a day that does not exist, leaves the item out, and the review says why.
- **The review:** events are the usual rows. Chores and list items are rows below them. Nothing is ticked at first,
  because the words come from a stranger's document. A chore gets no stars. Undo takes back all three kinds.
- **Instructions in a document** can only become suggestions: the answer has no field that could do anything else, and
  nothing is saved that a person did not tick.

## 3. User stories

- U1. As a parent I photograph the school's March page and get "Picture Day", "PTA Meeting 6:30 PM" and
  "Spring Break" as events I can check.
- U2. I paste an email that says "join us for team pizza night on Tuesday, March 3 at 4:30 PM at Gino's Pizza"
  and get one event with the place filled in.
- U3. I open a team's PDF schedule and get the games, and I untick the one I will not attend.
- U4. If I import the same page twice, the second time shows the events as "Already on your calendar" and leaves them unticked.
- U5. If I tap Add by mistake, Undo takes the whole batch away.

## 4. Requirements

Entry and sources

- R1. The Calendar screen's "+" button opens a menu with "New event" and "Import events". "New event" behaves as before.
- R2. The import screen offers Take photo, Choose photo, Choose PDF and Paste text. A source this build cannot
  serve (no text recogniser in Expo Go or on Android; an older native build without PDF reading) is shown with
  a plain message and does not crash.
- R3. Photos use the existing picker and `getTextRecognition()`, and the lines are put in reading order by
  `lib/recipe-import/ocr-order.ts`. The picked photo's temporary copy is deleted as soon as it is read.
- R4. A PDF is read with PDFKit's text layer (first 30 pages). The temporary copy is deleted after reading.
  A PDF with no text says so.
- R5. Whatever the source, the text appears in an editable box. "Find events" parses that text, so the person
  can fix a misread digit before the parser runs. Paste text starts with an empty box. The page shows only the
  first lines of the box; a tap opens the whole text in a full screen editor with Cancel and Save.

Parser (pure, no network, no AI, no native imports)

- R6. Input is a string and `today` (a `YYYY-MM-DD` date in the household's zone). Output is candidate events and the lines
  that looked like events but were skipped, with a reason. It never throws.
- R7. Dates, US English: `March 3`, `Mar 3`, `Mar. 3rd`, `Tuesday, March 3`, `Tue 3/3`, `3/3`, `3/3/26`,
  `3/3/2026`, `March 3, 2026`, `2026-03-03`, each with an optional leading weekday.
- R8. Ranges become one all-day event spanning the days: `Mar 3-7`, `Mar 3 - 7`, `March 30 - April 3`,
  `3/9-3/13`, `March 3-7, 2026`. A range that runs backwards (and cannot be a year change) or is longer than 31 days is skipped.
- R9. A date without a year takes the year from the page when it shows one: a heading such as "March 2026", or a
  school year "2025-2026" (July to December take the first year, January to June the second). Otherwise it is the next occurrence
  on or after today.
- R10. A date written with a weekday must agree with the calendar for the year chosen by R9. If it does not
  (`Thursday, March 3` in 2026), the line is skipped: one of the two is misread.
- R11. Times, 12 and 24 hour: `4:30 PM`, `4:30pm`, `4 p.m.`, `noon`, `16:30`, `09:15`, and ranges `4:30-5:30 PM`,
  `4-5pm`, `11 AM - 1 PM`, `3:00 to 7:00 PM`, `9am-noon`. A range whose first time has no am/pm takes the
  other one, or the opposite if that would put the start after the end (`11-1 PM` is 11 AM to 1 PM).
- R12. A time that cannot be read with confidence is not guessed: `6:30` with no am/pm and no leading zero,
  or a number such as `4` in `Room 4` or `3-5` in `Grades 3-5`. The line is skipped.
- R13. A time with `by`, `before`, `until` or `till` in front is a deadline, not an event. Skipped.
- R14. Date headers: a line with only a date (and a weekday, or a label such as "When:") sets the date for the
  lines that follow until the next date line. A line that has a time but no date uses the header's date. A
  title-only line directly under a header, or under another such line, is an all-day event ("No school").
  A blank line, a timed line or an inline-dated line closes that block.
- R15. A title that sits on the line before the date ("Spring Concert" then "Tuesday, March 3 at 4:30 PM") is used, as is a `Subject:` or `What:` line.
  A time-only line takes its title from the header's title line. Title and time on separate lines
  ("Soccer practice" then "4:30 PM") are joined.
- R16. Titles are cleaned: bullets and numbering, labels ("Reminder:"), lead-in phrases ("Please join us
  for"), trailing connectives ("is", "on", "at"), an all-caps line is title cased. A title needs at least two
  letters and at most 12 words, and "BYE WEEK", "TBD" and the like are not events.
- R17. Location when obvious: `@ Place` or `at Place` with a capitalised place, a `Location:` or `Where:` line,
  or a line that looks like an address (a street number, a street word, or "Park", "Field", "Library")
  within four lines after a timed event.
- R18. "No school", "school closed" and "closed" with a date make an all-day event titled "No school" even inside a sentence.
- R19. Precision over recall. Not events, and skipped: lines that say a thing repeats (every, each, weekly,
  "Tuesdays"), dates after by/before/until/due/deadline, RSVP lines, dates inside long sentences that have no
  time, fractions and amounts that look like dates (`1/2 cup`, `$3/4`), phone numbers, web and email addresses,
  and a bare weekday written as a range or beside "hours", "open" or "closed" (`Mon-Fri 9-5`). A bare weekday with
  a time and a title (`Soccer practice Tuesday 4:30 PM`) is the next such weekday, with a warning shown.
  Also skipped, each with a reason: email, print and receipt lines (`Date:`, `On ... wrote:`, posted, updated,
  printed, order, statement, receipt), a document with a receipt total, times that cannot be read (`6.30pm`, `11-12`,
  `at 7`), times with a time zone, scores and age or grade ranges, deadlines, cancellations and closings, a date
  with a number beside it (`Mar 3, 7 Book fair`), "or" between dates, lists of more than three title lines under
  one date, and years more than two away from today.
- R19a. The year of a date with none comes from a heading ("December 2026", "2025-2026") by choosing the year that puts
  the date nearest the heading's month, and the row says "Year assumed". With no heading, a date up to 60 days
  past is kept as past and an older one is next year. A range is judged by its end.
- R20. Candidates that repeat the same title and start are listed once. A date range with times is one timed
  event for each day, up to 14 days; when it starts and ends on weekdays, Saturday and Sunday are left out with a
  warning. Input that was cut off (over 600 lines, lines over 300 characters, over 200 events, a PDF over 30 pages) is
  reported on the review screen.

Review and save

- R21. The review lists every candidate with a checkbox, its title, date and time, place and any warning (such
  as "Year assumed: 2027"). All candidates are ticked except duplicates. "Select all / none" is available.
- R22. A candidate can be edited in place (title) or fully with the existing event form (sheet). The form's
  result updates the candidate; it does not save it.
- R23. The person chooses the members for the batch, and the calendar: OpenSlate or a device calendar they
  already chose for writing, through the existing target list. Individual members can be set in the event form.
- R24. A candidate whose title (case and spacing ignored) and start match an event already in OpenSlate is
  marked "Already on your calendar" and is unticked.
- R25. Nothing is written before "Add N events" is tapped (N counts the ticked ones). Each event is created with the same code the event form uses
  (`createEvent`, or `createDeviceEvent`). If one fails, the others still go in, and the screen says how many were added.
- R26. After adding, the screen shows "Added N events" with Undo. Undo deletes exactly the events of that batch,
  from OpenSlate or the device calendar. Leaving the screen ends the chance to undo.

Design and safety

- R27. Colours come from theme tokens, every control is at least 44 pt, controls have VoiceOver labels and
  states, times are shown with the app's time format setting (no hand-made times: the time-format guard stays green),
  the sheet uses `usePresented`, and the no-cloud-code guard is untouched.
- R28. No document content is logged. The recognised text is kept in memory on the import screen only.
  Photos are not kept.

## 5. Parsing approach

The parser works line by line with a small state machine, because both sources (Vision output and pasted
text) are lists of lines. For each line it:

1. Normalises the text (dashes, spaces, bullets) and masks phone numbers, prices, web and email addresses.
2. Applies labels (`Subject:`, `What:`, `Location:`, `When:`) and skips recurring lines.
3. Finds dates (R7, R8) and times (R11), blanks them out, and cleans what is left into a title and a place (R16, R17).
4. Decides what the line is, using the state carried from the lines above: a header, an event with its own
   date, a time line under a header, a title-only line, an address line, or noise.

Every rule that skips is on purpose. A wrong event in the review costs the person a tap to untick and some
trust; a missed one costs typing it by hand, which is what they do today. When in doubt, skip.

Known limits, listed on the screen: a month grid (a table of day numbers with text in the cells) reads as a
column of numbers and titles and will mostly be skipped; a table with dates in one column and titles in
another, read by the recogniser one column after the other (issue #234 describes the same reading-order limit for
recipes), loses the pairing; and handwriting is read poorly by Vision. The text box in R5 exists so that
the person can repair these before the parser runs.

## 6. Test plan

Unit tests (vitest, no network, no native code):

- `dates.test.ts`, `times.test.ts`, `title.test.ts`: each rule in R7 to R20 with its edge cases, including
  every "skipped" rule.
- `parse.test.ts`: the corpus below and focused cases (state carried between lines, blank lines, merge of title and time lines).
- `review.test.ts`: items from candidates, ticking, duplicates, edits, counts and labels.
- `add-batch.test.ts`: create and undo with fake dependencies, partial failure, nothing written before confirmation.
- `pdf.test.ts`, `screen-source.test.ts`: the PDF checks, and source checks of the screen (usePresented, labels, 44 pt, theme tokens, nothing saved before Add).
- `time-format-guard`, `no-cloud-code`: unchanged, must stay green. The parser reads times without any of the patterns the time-format guard looks for.

Corpus (`lib/event-import/corpus.json`): realistic synthetic inputs, each with the date of "today" and the
events a person would expect. The corpus test reports precision and recall over all documents and fails if
precision falls below 1.0 (no invented event) or recall below the figure in this document. Documents:

1. School month page, one event per line, with a "March 2026" heading, ranges and a "No school" line.
2. School calendar read as date headers followed by items (all day, timed, a time range).
3. Soccer schedule with weekday and numeric dates, places after "@", a bye week, a recurring practice line.
4. Birthday party invitation: title, date line, time range line, address, RSVP.
5. Dentist reminder with "Dr." and a clinic address on the next line.
6. Email: "Subject:" and a sentence containing "Tuesday, March 3 at 4:30 PM at Gino's Pizza, 88 Main Street."
7. Email: a range with "no school", two dates sharing one time range.
8. Community festival flyer in capitals, with noise (web address, phone, "Free admission!").
9. Choir schedule: times without dates under a date header, 24 hour.
10. Field trip: 12 hour, "noon", a deadline ("Return by 3 PM") that must not be an event.
11. A winter concert in January read in December (year rolls to the next).
12. A wrong weekday ("Thursday, March 3"): nothing.
13. A receipt: nothing.
14. Ambiguous times and bare numbers ("6:30", "Room 4", "Grades 3-5"): nothing.
15. Dentist, orthodontist and recital on numeric dates (`3/12`, `3/26/2026`, `04/19/26`).
16. A pizza menu: nothing.
17. A camp: a range with times every day, a deadline line.
18. Bulleted pasted list with en dashes.
19. Things the parser does not read in v1 ("tomorrow", "3 April"): expected by a person, marked deferred.
20. A bare weekday with a time and a title.

The corpus was written by the same person who wrote the parser, so its numbers show that the rules work and
guard against regressions; they are not an estimate of accuracy on real photos. The real measurement is the
manual checklist.

## 7. Manual iPad checklist

Run on a device with the native module present (a development or TestFlight build, not Expo Go).

- [ ] Calendar "+" shows New event and Import events; New event still opens the form.
- [ ] Take photo: allow the camera, shoot a printed school calendar; the text box fills in; the photo is not left in the library or the app cache.
- [ ] Choose photo of a screenshot of a team schedule; the text box fills in.
- [ ] Choose PDF with a text layer; the text appears. Choose a scanned PDF; the message suggests a photo.
- [ ] Paste text from an email; "Find events" lists the events; the empty text box disables the button.
- [ ] Every candidate can be ticked and unticked; the Add button label counts the ticked ones; with none ticked it is disabled.
- [ ] Edit a title inline; open the form for one; save in the form; the review updates and nothing is in the calendar yet.
- [ ] Assign members to the batch; change the calendar to a device calendar; add; the events appear there.
- [ ] Import the same text twice; the second time shows "Already on your calendar" and unticked.
- [ ] Undo after adding removes exactly that batch, in OpenSlate and in a device calendar.
- [ ] VoiceOver reads each row as "title, date, time, ticked or not ticked", the buttons are 44 pt, the 24 hour setting shows 16:30.
- [ ] Airplane mode: everything above still works.
- [ ] Rotate and use Split View: the review stays readable.

## 8. Deferred

- The Import row under More (#184) that depends on AI being enabled.
- Share-sheet entry (#185) and the Recipe versus Events switch.
- Chores and list items found by the parser on the device. The AI service finds them (2.1).
- Recurring events, relative dates, other date formats and languages.
- Scanned PDFs (rendering pages to images and reading them with Vision).
- Month-grid and table layouts using the box positions rather than lines.

## 9. Results

Corpus run (`corpus.test.ts`): 123 documents, reported per origin. Precision is 1.000 for every origin (no invented event).

| Origin | Documents | Expected events | Found | Correct | Precision | Recall |
|---|---|---|---|---|---|---|
| author | 20 | 43 | 41 | 41 | 1.000 | 0.953 |
| reviewer (round 1) | 46 | 20 | 20 | 20 | 1.000 | 1.000 |
| reviewer-r2 (round 2) | 57 | 84 | 59 | 59 | 1.000 | 0.702 |

The test fails if precision drops below 1.0 for any origin, or recall below 0.90 for the first two and 0.70 for the
round 2 set. The round 2 recall is lower because that set was written to find what the parser cannot read, and its
expected events include ones marked `"deferred": true` (a mail's own subject as the title, two times on one line,
a table row with only a place, a range written as "Mon 1/11 - Fri 1/15"). Those lines are left out, never guessed.

The author wrote 20 of the documents; the reviewer wrote the other 103 (marked `"origin": "reviewer"` and
`"origin": "reviewer-r2"` in `corpus.json`) from inputs that had broken the parser, most of them with no event
expected. The parser was then tuned against those documents, so the numbers are regression guards, not held-out
accuracy on real photos.

The PDF reader (PDFKit) was compiled and run against a generated PDF on macOS. PDFKit may return a PDF's lines joined
with spaces, depending on how the PDF was made; the text box in R5 is where the person repairs that.
The photo path and the PDF path need a native rebuild and an iPad check (section 7): they have not been run on a device.
