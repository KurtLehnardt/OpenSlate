Skylight Calendar Clone — Agent Build Prompt
Mission
Build a full-featured family calendar web application that replicates Skylight Calendar's functionality. The app runs in a Chromium browser as a standalone webpage, optimized for a 1920x1080 full-HD display (touch-friendly, kiosk-style). It must also be fully responsive for mobile browser access.


Tech Stack
Frontend: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS + shadcn/ui
Backend: Next.js API routes (serverless)
Database: Supabase (Postgres + Row Level Security + Realtime subscriptions)
Auth: Supabase Auth (email/password + magic link invites)
Storage: Supabase Storage (photos, recipe images, imported files)
Weather: OpenWeatherMap API (or similar free tier)
AI/Smart Features ("Sidekick"): Anthropic Claude API (recipe generation, meal plan generation, magic import OCR/parsing)
Grocery Delivery: Instacart API integration
Hosting: Vercel


Architecture Principles
Offline-first: Service worker caches calendar data; syncs when reconnected.
Real-time: Supabase Realtime subscriptions push changes to all linked devices instantly.
Touch-optimized: All interactions must work with touch. No hover-dependent UI.
Kiosk-ready: Fullscreen mode with no browser chrome needed. App handles its own nav.
Mobile-responsive: Same codebase serves both the wall display (1920x1080) and mobile browsers.


Data Model (Supabase)
Core Tables
households

  id: uuid PK

  name: text

  created_at: timestamptz

  settings: jsonb (sleep_mode_start, sleep_mode_end, parental_lock_pin, timezone, meal_preferences: {dietary_restrictions[], cuisine_preferences[], family_size, budget_level})

members

  id: uuid PK

  household_id: uuid FK → households

  user_id: uuid FK → auth.users (nullable — kids may not have accounts)

  name: text

  color: text (hex color code)

  avatar_url: text (nullable)

  role: enum('admin', 'member', 'child')

  created_at: timestamptz

events

  id: uuid PK

  household_id: uuid FK → households

  member_id: uuid FK → members (nullable — household-wide events)

  title: text

  description: text (nullable)

  location: text (nullable)

  start_time: timestamptz

  end_time: timestamptz

  all_day: boolean

  recurrence_rule: text (iCal RRULE format, nullable)

  color_override: text (nullable — defaults to member color)

  created_by: uuid FK → members

  created_at: timestamptz

  updated_at: timestamptz

tasks

  id: uuid PK

  household_id: uuid FK → households

  assigned_to: uuid FK → members

  title: text

  description: text (nullable)

  due_date: date (nullable)

  recurrence_rule: text (nullable)

  is_completed: boolean

  completed_at: timestamptz (nullable)

  sort_order: integer

  category: enum('chore', 'routine', 'habit', 'other')

  created_at: timestamptz

task_completions (for recurring tasks — track daily completion)

  id: uuid PK

  task_id: uuid FK → tasks

  completed_by: uuid FK → members

  completed_date: date

  stars_earned: integer (0 if rewards disabled)

rewards

  id: uuid PK

  household_id: uuid FK → households

  member_id: uuid FK → members

  title: text (e.g., "30 minutes extra screen time")

  stars_required: integer

  is_redeemed: boolean

  redeemed_at: timestamptz (nullable)

  created_at: timestamptz

lists

  id: uuid PK

  household_id: uuid FK → households

  title: text

  type: enum('todo', 'grocery', 'custom')

  sort_order: integer

  created_at: timestamptz

list_items

  id: uuid PK

  list_id: uuid FK → lists

  title: text

  is_checked: boolean

  sort_order: integer

  added_by: uuid FK → members

  created_at: timestamptz

meals

  id: uuid PK

  household_id: uuid FK → households

  date: date

  meal_type: enum('breakfast', 'lunch', 'dinner', 'snack')

  recipe_id: uuid FK → recipes (nullable)

  title: text (fallback if no recipe linked)

  created_at: timestamptz

recipes

  id: uuid PK

  household_id: uuid FK → households

  title: text

  description: text (nullable)

  ingredients: jsonb (array of {item, quantity, unit})

  instructions: jsonb (array of step strings)

  image_url: text (nullable)

  source: enum('manual', 'ai_generated', 'imported')

  tags: text[] (e.g., ['vegetarian', 'quick', 'kid-friendly'])

  created_at: timestamptz

media

  id: uuid PK

  household_id: uuid FK → households

  type: enum('photo', 'video')

  storage_path: text

  thumbnail_path: text (nullable — auto-generated)

  duration_seconds: integer (nullable — videos only)

  file_size_bytes: integer

  album_id: uuid FK → albums (nullable)

  uploaded_by: uuid FK → members

  created_at: timestamptz

albums

  id: uuid PK

  household_id: uuid FK → households

  title: text

  is_screensaver: boolean (included in screensaver rotation)

  created_at: timestamptz

device_links

  id: uuid PK

  household_id: uuid FK → households

  device_name: text

  device_token: text (unique, for push/realtime auth)

  last_seen: timestamptz

  created_at: timestamptz
Row Level Security
Every table filtered by household_id. Users can only access data for households they belong to. Admin role required for: deleting events/tasks, managing members, changing household settings, toggling parental lock.


Feature Specifications
F01: Calendar Views
Four toggleable views accessible via top nav bar:

Day View: Full vertical timeline (6 AM–10 PM default, scrollable). Events as colored blocks. Shows weather for each hour block.
Week View: 7-column grid. Events as compact colored bars. Member initials or avatars on each event.
Month View: Traditional grid. Dots/pills for events, color-coded by member. Tap a day to expand.
Schedule View (agenda): Chronological list of upcoming events grouped by day. Infinite scroll forward. Shows event title, time, member, location.

Interactions:

Swipe left/right to navigate between periods (touch gesture + arrow buttons).
Tap any empty time slot to create a new event.
Tap an event to view/edit.
Pinch to zoom on day/week views to adjust time granularity.

Display target: Optimized for 1920x1080. Week view is the default "glance" view for the wall display.
F02: Color Coding
Each family member gets a unique color assigned during setup.
Colors are displayed on: events, tasks, chore checklists, meal plans.
Color picker in member settings (preset palette of 12 family-friendly colors + custom hex input).
Events inherit the assigned member's color. Multi-member events show a gradient or striped indicator.
F03: Tasks Manager (Chores & Routines)
Interactive checklist UI designed for kids:

Large, touch-friendly checkboxes with satisfying animations on completion (confetti burst, star animation).
Tasks grouped by member, displayed in a dedicated "Tasks" tab/panel.
Recurring tasks auto-reset daily/weekly per schedule.
Task categories: morning routine, after school, evening routine, chores, custom.
Progress bar per member showing daily completion percentage.
Admin can create task templates (e.g., "Morning Routine" with 5 sub-items) and assign to members.

Wall display mode: Shows today's tasks for all members side by side in columns.
F04: Rewards System (Plus)
Each completed task earns configurable star count (default: 1 star).
Star balance displayed on member's profile and task completion screen.
Admin creates reward items with star cost (e.g., "Pizza night — 20 stars").
Kids can browse available rewards and "redeem" when they have enough stars.
Redemption requires admin approval (confirm dialog or PIN).
History log of earned and redeemed stars.
Fun animations: stars float up on earn, treasure chest opens on redeem.
F05: Custom Lists
A default grocery list is auto-created for every new household.
Create unlimited additional lists: to-do, packing, custom.
Drag-to-reorder items.
Check/uncheck items (checked items move to bottom, greyed out).
Share a list — all household members see updates in real time.
"Clear checked" button to remove completed items.
Accessible from both wall display and mobile.
F06: Meal Planning (Plus)
Weekly meal planner grid: rows = days (Mon–Sun), columns = meal types (breakfast, lunch, dinner, snack).
Tap a cell to assign a recipe or free-text meal name.
Recipe browser: search saved recipes, filter by tag.
Recipe detail view: ingredients, instructions, image.
"Add to grocery list" button on a recipe auto-creates list items from ingredients.
AI Recipe Generation ("Sidekick"): User provides ingredients or a description → Claude generates a full recipe (title, ingredients, steps). User can edit and save.
AI Meal Plan Generator ("Sidekick"): User sets household preferences (dietary restrictions, cuisine preferences, family size, budget level) → Claude generates a full week's meal plan across all meal types. User can accept, swap individual meals, or regenerate. Preferences are saved per household and refined over time.
Recipes can be manually entered or imported via photo (see Magic Import).
F07: Weather Integration
Weather widget in the header bar: current temp, condition icon, high/low.
Day view: weather forecast overlaid at each hour block.
Event detail view: weather forecast for the event's specific time and location.
Location-based: uses household's set location (zip code or city). Event-specific location overrides for travel.
Data source: OpenWeatherMap free tier (or equivalent). Cache aggressively (15-min intervals).
F08: Sleep Mode
Configurable start/end times per household (e.g., 9 PM–7 AM).
During sleep mode: screen dims to black (or shows a minimal clock with very low brightness).
Wake trigger: touch the screen OR scheduled wake time.
CSS-driven: schedule state managed by a client-side timer that checks against household settings.
Optional: during sleep mode, show a subtle analog clock or "Good night, [family name]" message.
F09: Photo & Video Screensaver (Plus)
When calendar is idle for configurable duration (default: 5 minutes), transition to screensaver.
Screensaver cycles through photos and videos from selected albums.
Photo transitions: fade, slide, ken burns (subtle zoom/pan). Cycle interval configurable (default: 10 seconds per photo).
Video playback: Short videos (up to 60 seconds) play inline with auto-mute by default (tap to unmute). Videos auto-advance to next item when finished.
Tap anywhere to exit screensaver and return to calendar.
Photo/video management: upload from device, organize into albums, select which albums appear in screensaver.
Media stored in Supabase Storage. Photo thumbnails auto-generated. Videos transcoded to WebM/MP4 (max 720p) to keep storage and bandwidth reasonable.
Upload limits: photos max 2MB (auto-compressed to WebP), videos max 50MB per clip.
F10: Parental Lock
Toggle in household settings. Requires a 4-digit PIN to enable/disable.
When active: all create, edit, and delete actions require PIN entry.
View-only mode for the wall display — kids can browse but not modify.
PIN entry UI: large digit buttons, touch-optimized, auto-submit on 4th digit.
Admin members bypass parental lock when logged in on mobile.
F11: Device Linking
Multiple browser instances (devices) can connect to the same household.
Pairing flow: Admin generates a 6-character code on device A. Enter code on device B to link.
Supabase Realtime: all linked devices receive live updates (events, tasks, lists, photos).
Device management page: see all linked devices, last active time, option to unlink.
Each device can have independent display preferences (default view, sleep schedule) while sharing data.
F12: Share Access / Multi-User
Invite flow: admin enters email → system sends magic link invitation.
Roles: Admin (full control), Member (can create/edit own events and tasks), Child (view + complete assigned tasks only).
Co-parenting support: a member can belong to multiple households and switch between them.
Shared calendar overlay: when viewing, toggle which members' events are visible (filter chips at top).
F13: External Calendar Sync
Two-way sync with external calendar providers so family members' existing calendars appear on the display and changes flow back:

Supported providers: Google Calendar, Apple iCloud Calendar, Outlook/Office 365, Yahoo Calendar, Cozi, Readdle Calendars, and any calendar with a public sharing link (ICS/iCal URL).
Sync methods:
OAuth flow (Google, Outlook, Apple): Member connects their account via OAuth in the mobile PWA or web dashboard. App fetches events via provider APIs (Google Calendar API, Microsoft Graph API, etc.) and merges them into the household calendar. Events created or edited on Skylight sync back to the source calendar.
ICS/iCal URL import: Paste a public calendar URL. App polls the ICS feed on a configurable interval (default: 15 minutes) and upserts events. (One-way only — ICS URLs are read-only.)
Unique email invite: Each Skylight household gets a unique calendar email address (e.g., family-abc123@app.ourskylight.com). Add this email as an attendee to any event on any calendar platform → the event appears on the Skylight.
Sync management UI: Accessible via sync icon in mobile nav and "Synced Calendars" section in web dashboard. Shows all connected calendars, last sync time, and option to disconnect.
Multi-device sync: Sync a calendar to one Skylight and it appears on all linked devices in that household. Sync the same external calendar to multiple Skylights across households for cross-household visibility.
Real-time updates: When the external calendar updates, changes propagate to all linked Skylight devices in real time.
Two-way write-back (OAuth providers only): Events created on Skylight can optionally be pushed to a selected synced calendar. Edits to synced events on Skylight propagate back to the source.
Conflict handling: If an event is modified on both sides between sync intervals, most-recent-write wins with the older version logged for recovery. Provider icon badge (Google, Apple, etc.) distinguishes synced from native events.
Color mapping: External calendar colors can be mapped to member colors, or kept as their source color with a provider badge.

Data model addition:

synced_calendars

  id: uuid PK

  household_id: uuid FK → households

  member_id: uuid FK → members (who connected it)

  provider: enum('google', 'apple', 'outlook', 'yahoo', 'cozi', 'readdle', 'ics_url')

  external_id: text (provider-specific calendar ID or ICS URL)

  display_name: text

  color: text (nullable — override color)

  oauth_token: text (encrypted, nullable)

  oauth_refresh_token: text (encrypted, nullable)

  last_synced_at: timestamptz

  sync_interval_minutes: integer (default: 15)

  is_active: boolean

  created_at: timestamptz

synced_events (cached external events)

  id: uuid PK

  synced_calendar_id: uuid FK → synced_calendars

  external_event_id: text (provider's event ID)

  household_id: uuid FK → households

  title: text

  description: text (nullable)

  location: text (nullable)

  start_time: timestamptz

  end_time: timestamptz

  all_day: boolean

  recurrence_rule: text (nullable)

  provider_color: text (nullable)

  raw_data: jsonb (full provider response for re-parsing)

  last_updated: timestamptz
F14: Magic Import with Sidekick (Plus)
AI-powered import that converts unstructured content into calendar events, chores, and lists:

Email forwarding: Dedicated email address per household. Forwarded emails are parsed by Sidekick (Claude) to extract events, chores, and list items — auto-added as drafts. Examples: school newsletters → events, coach emails → practice schedule + equipment checklist.
PDF upload: Upload a PDF (school schedule, sports league calendar, lunch menu). Sidekick extracts events and/or meal plans.
Photo/flyer upload: Take a photo of a paper flyer, printed schedule, or handwritten note. Sidekick OCR + extraction → events, chores, or list items.
List import: Photo of a handwritten grocery list or to-do list → parsed into structured list items.
Smart categorization: Sidekick auto-detects content type (event vs. chore vs. list vs. meal) and routes to the correct feature. User confirms categorization before saving.
Processing pipeline: Upload → Supabase Storage → serverless function calls Claude API with vision → structured data → insert as drafts → user reviews/edits/confirms.
Status indicator: "Sidekick is reading..." → "Found 3 events, 2 chores, and 5 grocery items — review and confirm."
F15: Instacart Integration (Plus)
Transfer grocery lists directly to Instacart for delivery:

One-tap export: "Send to Instacart" button on any grocery list or meal plan's ingredient list.
Instacart Connect API: Authenticate once via OAuth. List items are mapped to Instacart product searches.
Item matching: Each list item is searched against Instacart's catalog. User reviews matched products and quantities before placing the order.
Fallback for unmatched items: Items that can't be auto-matched are flagged for manual selection in the Instacart app.
Order status: After export, show a link to the Instacart order. Optionally display delivery ETA on the calendar as an event.
Mobile and wall display both support the export flow. Wall display shows a QR code linking to the Instacart cart if the user prefers to complete checkout on their phone.

Data model addition:

instacart_connections

  id: uuid PK

  household_id: uuid FK → households

  member_id: uuid FK → members (who connected)

  oauth_token: text (encrypted)

  oauth_refresh_token: text (encrypted)

  is_active: boolean

  created_at: timestamptz

instacart_exports

  id: uuid PK

  household_id: uuid FK → households

  list_id: uuid FK → lists (nullable — from grocery list)

  meal_plan_date: date (nullable — from meal plan ingredient export)

  instacart_order_url: text (nullable)

  status: enum('pending', 'exported', 'ordered', 'delivered')

  exported_by: uuid FK → members

  created_at: timestamptz
F16: Mobile App (Progressive Web App)
Since the spec calls for a Chromium web app, implement as a PWA:

manifest.json with app name, icons, theme color, display: standalone.
Service worker for offline caching (calendar data, recipes, lists).
Push notifications via Web Push API: event reminders, task reminders, reward redemptions.
Install prompt on mobile Chrome/Safari.
Mobile-specific layouts: bottom tab bar (Calendar, Tasks, Lists, Meals, More).
Pull-to-refresh for manual sync.


UI/UX Requirements
Design Language
Clean, warm, family-friendly aesthetic. Rounded corners. Soft shadows. No sharp edges.
Large text and touch targets. Minimum 48px tap targets. Body text 18px+ on wall display.
High contrast. WCAG AA minimum. Kids and grandparents need to read it from across the room.
Member colors as the primary visual language. The calendar should look like a colorful, organized family hub.
Animations: Subtle, purposeful. Task completion celebrations. View transitions. Nothing distracting.
Layout (Wall Display — 1920x1080)
┌──────────────────────────────────────────────────────┐

│  [Family Name]   [View Toggles]   [Weather]  [Clock] │  ← Header (64px)

├──────────────────────────────────────────────────────┤

│                                                      │

│                                                      │

│              MAIN CALENDAR VIEW                      │

│              (Day / Week / Month / Schedule)          │

│                                                      │

│                                                      │

│                                                      │

├──────────────────────────────────────────────────────┤

│  [Tasks Summary]  │  [Upcoming]  │  [Meal Plan]      │  ← Footer Bar (120px)

└──────────────────────────────────────────────────────┘
Layout (Mobile — 390px width)
┌─────────────────────┐

│  [Family] [Weather]  │  ← Header

├─────────────────────┤

│                     │

│   MAIN CONTENT      │

│   (selected tab)    │

│                     │

│                     │

├─────────────────────┤

│ 📅  ✅  📋  🍽  ⋯  │  ← Bottom Tab Bar

└─────────────────────┘
Theming
Light mode default (optimized for wall display readability).
Dark mode available (better for evening/sleep mode transition).
Auto-switch based on sleep mode schedule.


Non-Functional Requirements
Performance: First Contentful Paint < 1.5s. Calendar view switch < 200ms. Real-time sync latency < 500ms.
Storage: Photos compressed client-side before upload (max 2MB per photo, WebP format). Total storage per household governed by Supabase plan.
Security: All API routes validate auth. RLS on every table. PIN stored as bcrypt hash. No PII in logs.
Accessibility: Keyboard navigable. Screen reader labels. High contrast mode. Minimum WCAG AA.
Browser support: Chromium 90+ (primary), Safari 16+ (mobile), Firefox 100+ (secondary).


Implementation Order
Build in this sequence — each phase is independently deployable:
Phase 1: Core Calendar (MVP)
Supabase schema + RLS policies for households, members, events
Auth flow (signup, login, magic link invites)
Household creation + member setup with color assignment
Event CRUD with recurrence support
Day, Week, Month, Schedule views with view toggle
Real-time sync via Supabase Realtime
PWA manifest + service worker shell
Phase 2: Tasks & Lists
Tasks schema + CRUD
Tasks UI with kid-friendly animations
Recurring task auto-reset logic
Custom lists schema + CRUD
Lists UI with drag-to-reorder and real-time sync
Phase 3: Household Management
Device linking (pairing code flow)
Share access (invite via magic link, role management)
Parental lock (PIN gate on mutations)
Sleep mode (client-side timer + dim screen)
Phase 4: External Calendar Sync
OAuth integration for Google Calendar, Outlook, Apple iCloud (two-way sync)
ICS/iCal URL import with polling (one-way)
Unique household email address for event invites
Synced calendars management UI
External event display with provider badges + two-way write-back
Phase 5: Plus Features — Sidekick AI & Content
Rewards system (stars, redemption, admin approval)
Meal planning grid + recipe CRUD
AI recipe generation via Sidekick (Claude API)
AI meal plan generator via Sidekick (preference-based weekly plans)
Photo + video upload, album management
Photo & video screensaver mode
Magic Import with Sidekick — email/PDF/photo → events, chores, lists (Claude Vision API)
Phase 6: Integrations
Instacart OAuth connection
Grocery list → Instacart export flow
Meal plan ingredients → Instacart export
Instacart order status tracking + calendar event for delivery ETA
Phase 7: Polish
Weather integration
Push notifications (event + task reminders)
Offline support (service worker caching strategy)
Performance optimization (image lazy loading, virtual scrolling for long lists, video transcoding)
Onboarding flow (first-run wizard: create household, add members, set colors, set location, set meal preferences)


Acceptance Criteria
The app is complete when:

A household can be created, members added with unique colors, and events appear on all four calendar views.
Events support recurrence (daily, weekly, monthly, custom).
Tasks can be assigned to members, completed with animations, and auto-reset on schedule.
Custom lists sync in real time across all linked devices. A default grocery list is auto-created per household.
Rewards stars are earned on task completion and redeemable with admin approval.
Meal planner allows weekly planning with recipe linking and grocery list generation.
Sidekick AI generates recipes from user prompts.
Sidekick AI generates a full weekly meal plan based on household dietary preferences.
Photos and videos can be uploaded, organized into albums, and displayed as a screensaver (videos play inline).
Magic Import with Sidekick extracts events, chores, and list items from forwarded emails, PDFs, and photos of flyers.
Grocery lists can be exported to Instacart for delivery with product matching and order tracking.
Weather shows for the household location and per-event location.
Sleep mode activates/deactivates on schedule.
Parental lock prevents edits without PIN.
Multiple devices can link via pairing code and sync in real time.
Members can be invited via email with role-based permissions.
PWA installs on mobile with offline support and push notifications.
Wall display (1920x1080) and mobile layouts are both polished and usable.
External calendars (Google, Apple, Outlook, Yahoo, Cozi, Readdle, ICS URL) support two-way sync (OAuth providers) and display on all linked devices.
Household unique email address can be added as event attendee to import events.
Synced calendars can be managed (connect/disconnect) from mobile and web dashboard.
Tasks and chores can be created for multiple members simultaneously.
All data access enforced by Supabase RLS — no data leaks between households.

