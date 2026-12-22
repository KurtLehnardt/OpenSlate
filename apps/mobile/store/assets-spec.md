# Store art — requirements, current-state audit, and the exact spec to hand a designer

Nothing in this file can be produced without a designer. It exists so that the
brief is unambiguous and so that no round trip is wasted on a file that the
store validator will reject.

Requirements verified against:
[Apple — Add an app icon](https://developer.apple.com/help/app-store-connect/manage-app-information/add-an-app-icon/) ·
[Apple — Screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) ·
[Apple — App preview specifications](https://developer.apple.com/help/app-store-connect/reference/app-preview-specifications/) ·
[Android — Design adaptive icons](https://developer.android.com/develop/ui/views/launch/icon_design_adaptive) ·
[Play — Icon design specifications](https://developer.android.com/distribute/google-play/resources/icon-design-specifications) ·
[Play — Add preview assets](https://support.google.com/googleplay/android-developer/answer/9866151)

---

## 1. Audit — what is in `assets/images/` today

Real icons now exist, rendered from the web `icon.svg` (white letter "S" on
`#3B82F6`). They are a **letter-S stopgap**: the designer mark in section 2 is
still open and should replace them before launch.

| File | Dimensions | Colour type | What it is |
|---|---|---|---|
| `icon.png` | 1024×1024 | RGB, **no alpha** | Full-bleed `#3B82F6` with a centred white "S". |
| `adaptive-icon.png` | 1024×1024 | RGBA | Foreground only: white "S" (~540 px tall, centred) on transparent. Background colour comes from `android.adaptiveIcon.backgroundColor: '#3B82F6'`. |
| `notification-icon.png` | 96×96 | RGBA | White "S" (~80 px tall) on transparent, so Android gets a real alpha silhouette. |
| `splash-icon.png` | 1024×1024 | RGBA | Centred `#3B82F6` tile (400 px, about 39% of the canvas) with a white "S", transparent surround. |
| `skylite.png` | 1190×1184 | RGBA | A real illustration: a calendar sheet with tick boxes, a clock, and four family figures, on a rounded blue tile with a drop shadow. |
| `skylite-dark.png` | 1242×1250 | RGBA | The same illustration on a dark tile. |

Apple lists placeholder content among its named rejection causes
(Guideline 2.1). The letter-S stopgap is no longer a blank square, but a
designer-made mark is still open work.

### Are `skylite.png` / `skylite-dark.png` usable?

**Not as shipped, for any of the four slots.** They are the closest thing to
brand art in the repository and are a reasonable *reference* for a designer, but
each has a disqualifying property:

| Problem | Consequence |
|---|---|
| Not square — 1190×1184 and 1242×1250 | Any resize to 1024×1024 distorts or crops. |
| RGBA with transparent margins | The iOS 1024 icon must have **no alpha channel**. Uploading one fails validation with **ITMS-90717 "Invalid App Store Icon"**. |
| Corners are already rounded in the artwork | iOS and Play both apply their own corner mask. A pre-rounded icon gets rounded twice, leaving a visibly pinched, inset shape. |
| A drop shadow is baked into the pixels | Play composites its own shadow; iOS expects none. The result is a doubled, dirty edge. |
| Fine detail — tick-box grid, clock hands, four separate figures | Illegible below about 120 px. An app icon is routinely rendered at 40–60 px. |
| Soft, slightly blurred edges typical of a generative render | Visibly mushy against the crisp vector icons beside it on a home screen. |

**Verdict: usable as a mood reference and as the basis for a redraw. Not
usable as a source file.** The concept (calendar + family, blue) is sound; it
needs to be redrawn as clean vector art with one dominant shape.

### One genuine bug hiding in this list

*Fixed by the stopgap icon set; kept as the rationale for the alpha requirement.* The old `notification-icon.png` was **opaque RGB with no alpha channel**. Android
renders a notification small-icon as a *silhouette from the alpha channel* —
every non-transparent pixel becomes solid white. An opaque square therefore
renders as **a plain white square in the status bar** on every Android
notification. This is not a store-policy problem; it is a visible defect
waiting for the first push notification. The replacement is a white glyph
on a fully transparent background, which the stopgap now is.

---

## 2. Icon specification — what a designer must deliver

### Design constraints that apply to all of them

- **One idea, one silhouette.** It will be rendered at 40 px. The current
  illustration has at least six competing elements.
- **No text.** Not the word "OpenSlate", not a letter. Apple and Google both
  discourage it and it is unreadable at size.
- **No pre-rounded corners, no baked shadow, no border.** Both platforms apply
  their own masking and elevation.
- **Full-bleed background.** Fill the whole square edge to edge; never leave
  transparent margins on the iOS or Play store icons.
- The app's accent blue is `#3B82F6` (`app.config.ts`, and the
  `expo-notifications` plugin colour). Using it keeps the icon, the splash, and
  the notification accent consistent.

### Deliverables

| # | File | Size | Format | Alpha | Notes |
|---|---|---|---|---|---|
| 1 | `assets/images/icon.png` | **1024×1024** | PNG | **NO alpha — flatten onto an opaque background** | The iOS App Store icon. Xcode generates every smaller iOS size from this one. Square corners. |
| 2 | `assets/images/adaptive-icon.png` | **1024×1024** | PNG | **YES — transparent background required** | The Android adaptive-icon **foreground layer only**: the logo mark, transparent everywhere else. The background comes from `android.adaptiveIcon.backgroundColor`, now `#3B82F6` (the brand blue) because the mark is white. |
| 3 | `assets/images/notification-icon.png` | **96×96** (xxhdpi; 24×24 dp) | PNG | **YES — required** | A **pure white** glyph on a fully transparent background. Android discards all colour and uses only the alpha channel. Tint comes from the plugin's `color: '#3B82F6'`. |
| 4 | `assets/images/splash-icon.png` | 1024×1024 (or ~1284 wide) | PNG | Either | The centred logo mark shown on launch — **not** a full-screen image. `resizeMode: 'contain'` scales it; `backgroundColor: '#ffffff'` fills the rest. The current file is 1024×1024 with a 400px centred tile on transparent. |
| 5 | Play Store icon | **512×512** | **32-bit PNG with alpha** | Yes (but visually opaque) | Uploaded to Play Console, **not** stored in the repo. sRGB, **max 1024 KB**. Square — Play applies a corner radius of ~30% (≈154 px) and its own shadow. Transparent regions render as the Play UI background, so keep it visually opaque. |
| 6 | Play feature graphic | **1024×500** | **JPEG or 24-bit PNG, no alpha** | No | **Mandatory** to publish. The cover image for the listing and for Play collections. Keep the logo and any wordmark well inside the centre — Play crops the edges on some surfaces. |
| 7 | *(optional)* Android monochrome layer | 1024×1024 | PNG | Yes | Single-colour version of the foreground for Android 13+ themed icons. Not required by Play; from Android 16 QPR2 the system auto-generates one, but a hand-made one looks better. Requires an `<adaptive-icon><monochrome>` entry, which means dropping to a config plugin or a prebuild — not worth it for v1. |

### Android adaptive-icon geometry (for file #2)

Android masks the icon to an OEM-chosen shape, so the artwork must survive
aggressive cropping. On a 108 dp canvas:

| Region | dp | Meaning |
|---|---|---|
| Full layer | **108 × 108 dp** | What you supply. The outer 18 dp on every side is reserved for masking and for parallax/pulse effects. |
| Visible viewport | **72 × 72 dp** | The most that is ever shown. |
| Safe zone | **66 × 66 dp** | Never clipped by any OEM mask. Everything meaningful goes here. |
| The logo itself | **48–66 dp** | Android's stated range: at least 48 dp, no more than 66 dp. |

As pixels, if you work at the densities directly:

| Density | Scale | 108 dp | 72 dp viewport | 66 dp safe zone |
|---|---|---|---|---|
| mdpi | 1× | 108 px | 72 px | 66 px |
| hdpi | 1.5× | 162 px | 108 px | 99 px |
| xhdpi | 2× | 216 px | 144 px | 132 px |
| xxhdpi | 3× | 324 px | 216 px | 198 px |
| **xxxhdpi** | **4×** | **432 px** | **288 px** | **264 px** |

Expo takes a single 1024×1024 foreground and downsamples, so work at 1024 and
scale the proportions: on a 1024 px canvas the safe zone is the **centre
626 px** (66/108 × 1024) and the logo should occupy **455–626 px**.

---

## 3. Screenshots

### How to take them (no tool needed)

The app is local first and needs no backend or account, so screenshots can be
taken today from a simulator or a device, once a realistic household has been
entered. There is no screenshot script in the repository (checked
2026-12-22: nothing in `scripts/` or in either `package.json`), and the
simulator's own commands are enough:

1. Run a development build in the iOS simulator (`npx expo run:ios` from
   `apps/mobile`, or the `development` EAS profile, which builds for the
   simulator). Expo Go is not enough: the app has its own native modules.
   Use these simulators, which produce the exact sizes
   below: **iPad Pro 13-inch (M5 or M4)**, **iPhone 17 Pro Max** (6.9")
   and **iPhone 17 Pro** (6.3").
2. Enter a demo household once (#258, contributor item 1, would automate
   this): four or five members with different colours and invented names,
   about a dozen events this week (school run, practice, dentist, a birthday),
   chores with some done, a few rewards and a star balance, a half-ticked
   shopping list, a filled meal week with two or three recipes. Never use a
   real person's name, email address or photo.
3. Copy it to the other simulators instead of retyping it: More > Security &
   data > Backup & Restore > Back up now, save to Files, drag the `.json` file
   onto the next simulator's Files app, then Restore from backup.
4. Give every capture the same clean status bar, then capture:

   ```bash
   xcrun simctl status_bar booted override --time 9:41 --dataNetwork wifi \
     --wifiBars 3 --cellularBars 4 --batteryState charged --batteryLevel 100
   xcrun simctl io booted screenshot ~/Desktop/openslate-01-calendar.png
   ```

5. Check there is no alpha channel before uploading (Apple rejects it):
   `sips -g hasAlpha ~/Desktop/openslate-*.png` must print `hasAlpha: no`;
   if not, `sips -s format jpeg in.png --out out.jpg`.

Screenshots of empty states fail Guideline 2.3.3 (*"Screenshots should show
the app in use, and not merely the title art, login page, or splash
screen"*), and screenshots that do not match the shipping build fail 2.3.1.

### Apple — required sizes

From [Screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/),
checked 2026-12-22. Apple's "Required device sizes" section says: *"iPhone: At
least one screenshot for iPhone with Dynamic Island (medium display). iPad (if
your app supports iPadOS): At least one screenshot for iPad 13-inch
display."* Apple scales a set down to the smaller sizes when the layout is
the same, but the scaling chain on that page is not a clean "largest wins", so
supply all three sets below. It is one extra simulator run.

| Set | Apple's name | Required? | Portrait size to supply | Simulator |
|---|---|---|---|---|
| **13" iPad** | iPad 13-inch display | **Required**: the app runs on iPad (`supportsTablet: true`) | **2064×2752** (2048×2732 also accepted) | iPad Pro 13-inch (M5 or M4) |
| **6.9" iPhone** | iPhone with Dynamic Island (large display) | Recommended: the largest iPhone set, and the one 6.5" falls back to | **1320×2868** (1290×2796 and 1260×2736 also accepted) | iPhone 17 Pro Max |
| **6.3" iPhone** | iPhone with Dynamic Island (medium display) | **Required** by the current page | **1206×2622** (1179×2556 also accepted) | iPhone 17 Pro |
| 6.5" iPhone | iPhone with Face ID (large display) | Only if 6.9" is not supplied | — | — |
| iPhone Duo | iPhone Duo | Not yet. Apple: required "starting in April 2027" for apps built with the iOS 27.1 SDK or later (see #272) | — | — |

- **1 to 10 per size**, per localisation. Landscape is the same numbers
  transposed. The iPad set can be landscape (the app supports both
  orientations, and the calendar reads best wide); keep one orientation within
  a set.
- **No alpha channel and no transparency.** `.png`, `.jpg`, or `.jpeg`.
- App Review tests on iPad too, because the app supports it.

### Apple — app preview video

**Optional.** Up to 3 per device size per language, **15–30 seconds**, ≤500 MB,
H.264 or ProRes 422 HQ. Processing takes up to 24 hours after upload. Skip it
for v1: when there is no preview, the first 1–3 screenshots appear in search
results instead, so the screenshots carry more weight than a rushed video
would.

### Google Play

| Asset | Requirement |
|---|---|
| Format | **JPEG or 24-bit PNG, no alpha** |
| Dimensions | min side **320 px**, max side **3840 px**, and the longer side may not exceed **2× the shorter** |
| Minimum to publish | **2 screenshots across different device types** |
| Maximum | **8 per device type** |
| Phone (strongly recommended) | at least **4** at **1080 px** — 9:16 portrait (min 1080×1920) or 16:9 landscape (min 1920×1080) |
| Tablet / Chromebook | at least **4**, between 1080 px and 7680 px, 16:9 or 9:16. Not a hard publish gate, but **required to be eligible for tablet promotion and featuring**. |

The iPhone 6.9″ captures (1290×2796) satisfy Play's phone rules as-is — the
ratio is inside the 2:1 cap and the short side exceeds 1080 — so one capture
pass covers both stores if you shoot at that size and strip alpha.

### Which screens to capture, in order

The first two or three are what appear in search results. Lead with the
strongest and the most self-explanatory.

| # | Screen | File | Why it earns the slot |
|---|---|---|---|
| 1 | **Calendar — month view**, a busy week, several members' colours visible | `app/(tabs)/calendar/index.tsx` | The single frame that says what the product is. Seed real-looking family events: school pickup, football practice, dentist. |
| 2 | **Tasks list** with a mix of done and not-done, star values showing | `app/(tabs)/tasks/index.tsx` | The differentiator. Shows the chores-earn-stars idea without needing a caption. |
| 3 | **Rewards** (the Rewards segment of the Tasks tab) with star balances and a couple of rewards | `components/rewards/RewardsView.tsx` | Closes the loop the previous frame opens. |
| 4 | **Calendar — week or day view** with overlapping events | `components/calendar/WeekView.tsx` / `DayView.tsx` | Demonstrates that there is more than one view. |
| 5 | **A shopping list** mid-shop, some items ticked | `app/list/[id].tsx` | Everyday utility; broadens the appeal past families with young children. |
| 6 | **Meal planner** week grid, most slots filled | `app/(tabs)/meals/index.tsx` | The fourth pillar of the description. |
| 7 | **Task detail** with completion history | `app/task/[id].tsx` | Depth — shows the app is not a to-do skin. |
| 8 | *(Play only, 8-slot budget)* **Household members** with colours and roles | `app/settings/household.tsx` | Sells the multi-user idea. |

Optional extra frames: the Calendar with the Weather strip on (only if Weather
is on in the shot, with the Open-Meteo credit visible on its screen), and the
screensaver with a photo album on the iPad.

Do **not** screenshot: setup (onboarding), any empty state, the About screen,
Labs or the Kroger screens (an experimental, off-by-default feature with a
third-party brand), or anything showing a real person's name, email address
or photo. Nothing in a screenshot may suggest the calendar is shared across
family members' devices: household sync is not shipped (#296).

### Caption overlays

Both stores allow framed screenshots with a headline above the device. They
reliably outperform bare captures. If you add them:

- keep the app UI unmistakably the real UI — Apple rejects screenshots that
  misrepresent the app;
- the captions must hold to a **4+ age rating** even though the app is rated
  4+ anyway (Guideline 2.3.8 applies to screenshots as well as icons);
- do not show iOS status-bar carrier names, real notifications, or a
  non-Apple device frame in an App Store screenshot.
