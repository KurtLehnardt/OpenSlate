# Store art — requirements, current-state audit, and the exact spec to hand a designer

Sections 1 and 2 are the brief for a designer. Section 3 says which screenshots the
stores want and how to take them.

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

### Apple: the sizes

From Apple's
[Screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/),
read on 2026-12-28: *"iPhone: At least one screenshot for iPhone with Dynamic
Island (medium display). iPad (if your app supports iPadOS): At least one
screenshot for iPad 13-inch display."*

| Set | Apple's name | Required? | Portrait size to supply | Also accepted | Simulator |
|---|---|---|---|---|---|
| **13" iPad** | iPad 13-inch display | **Required**, because the app runs on iPad (`supportsTablet: true`) | **2064×2752** | 2048×2732 | iPad Pro 13-inch (M5) |
| **6.3" iPhone** | iPhone with Dynamic Island (medium display) | **Required** | **1206×2622** | 1179×2556 | iPhone 17 or iPhone 17 Pro |
| 6.9" iPhone | iPhone with Dynamic Island (large display) | Optional. Recommended, because large iPhones then get their own pictures. | 1320×2868 | 1290×2796, 1260×2736 | iPhone 17 Pro Max |
| 6.5" iPhone | iPhone with Face ID (large display) | Not required: App Store Connect uses the smaller set | 1284×2778 | 1242×2688 | none needed |
| iPhone Duo | iPhone Duo | Not yet: required from April 2027 for apps built with the iOS 27.1 SDK or later (#272) | 1398×2034 and 2007×2853 | | none needed |

- One to ten pictures for each set. Landscape has the same numbers the other way
  round. Use one orientation within a set.
- `.png`, `.jpg` or `.jpeg`, without an alpha channel or transparency.
- An app preview video is optional. The first version goes without one.

### The household in the pictures

A development build has a button on the first setup screen, **Create the demo
household (development builds)**. It fills an empty device with an invented family of
four: a full week of events, chores with two weeks of history, stars and rewards,
lists, a meal plan of starter recipes and short dish names, and a pantry. Events and meals
are counted from the week of today, so the week shown is full on any weekday. The titles
are short, because an iPhone week view has room for about five letters. The code is in
`lib/demo/`.

- It is refused when the device has a household already, and then changes nothing.
- It never reaches iCloud: in a development build, every way by which a household reaches
  CloudKit asks first whether it is the demo. Only the CloudKit check of development
  builds does not ask; it writes empty test records in an area of its own.
- A release does not contain it. `lib/demo/not-in-release.test.ts` proves that with
  the app's own Metro transformer.
- To remove it: More > Security & data > Backup & Restore > Erase all data.
- Do not restore a backup of it on a family's device: a release treats it like any other
  household, and Household sharing would then be possible.

App Review does not need it. A reviewer sets up a household in the app, as
[`review-notes.md`](./review-notes.md) describes.

### The pictures, in order

The first three appear in search results. All paths were compared with the code on
2026-12-28.

| # | iPad | iPhone | How to get there | What it shows |
|---|---|---|---|---|
| 1 | **Today** | **Calendar, week** | iPad: the Today tab, which the demo turns on. iPhone: Calendar > Week. | The whole idea in one picture. |
| 2 | **Calendar, week** | **Tasks** | Calendar > Week; the Tasks tab | Each person has a colour; chores earn stars. |
| 3 | **Tasks** | **Meals** | The Tasks tab; the Meals tab | |
| 4 | **Meals** | **Groceries** | The Meals tab; Lists > Groceries | A planned week; a list with ticked items, in sections. |
| 5 | **Rewards** | **Rewards** | Tasks > Rewards | Star balances, and a wish that waits for a grown-up. |
| 6 | **Calendar, month** | **Calendar, month** | Calendar > Month | |
| 7 | **What can I make?** | **A recipe** | Meals > Recipes > What can I make?; Meals > Recipes > Lentil soup | Recipes for what is in the kitchen. |

Do **not** show:

- setup, an empty screen, the About screen or a development menu (Guideline 2.3.3:
  *"Screenshots should show the app in use, and not merely the title art, login
  page, or splash screen"*);
- Labs, Kroger or its products: another company's brand, in an experimental feature;
- AI: the store build has none;
- the Household sharing screen: with the demo household it says that the device is not
  signed in to iCloud. A caption may name sharing, because the build has it;
- the Weather strip, unless the credit to Open-Meteo is in the same picture;
- the name, the email address or a photo of a real person.

A caption above the picture is allowed. The app itself must stay the real app, and the
caption must suit a 4+ rating.

### Taking them

The pictures of the first two sets were taken on 2027-01-01, with Xcode 27.1 and iOS 27.0
simulators. The steps need Xcode and build the app on the Mac.

1. Create the simulators once, in Xcode > Window > Devices and Simulators: **iPad Pro
   13-inch (M5)**, **iPhone 17** and, for the optional set, **iPhone 17 Pro Max**. On the
   iPad, choose Settings > Multitasking & Gestures > Full-Screen Apps. Otherwise a handle
   for the window size is in a corner of every picture.
2. Build and start a development build in each one, with the settings of the store
   build, so that the pictures match it:

   ```bash
   cd apps/mobile
   OPENSLATE_ICLOUD_SYNC=1 EXPO_PUBLIC_OPENSLATE_AI=off npx expo run:ios --device "iPhone 17"
   ```

3. Tap **Create the demo household (development builds)**. Do it in the morning: the Today
   screen has a clock of its own, and the chores show the time of day. No warning bar of
   the development build may be in a picture. On the iPad the week view can open at
   midnight: scroll to the morning.
4. Take the pictures. The script sets a clean status bar (9:41, full battery), names
   each picture and waits until you have opened the screen. It then checks the size and
   removes an alpha channel:

   ```bash
   scripts/store-screenshots.sh "iPad Pro 13-inch (M5)" ipad ~/Desktop/openslate-store
   scripts/store-screenshots.sh "iPhone 17" iphone ~/Desktop/openslate-store
   ```

   With `--dry-run` in front it only prints what it would do.
5. Look at every picture once at full size before it is uploaded. Keep the pictures out
   of the repository.

### Google Play

| Asset | Requirement |
|---|---|
| Format | **JPEG or 24-bit PNG, no alpha** |
| Dimensions | min side **320 px**, max side **3840 px**, and the longer side may not exceed **2× the shorter** |
| Minimum to publish | **2 screenshots across different device types** |
| Maximum | **8 per device type** |
| Phone (strongly recommended) | at least **4** at **1080 px** — 9:16 portrait (min 1080×1920) or 16:9 landscape (min 1920×1080) |
| Tablet / Chromebook | at least **4**, between 1080 px and 7680 px, 16:9 or 9:16. Not a hard publish gate, but **required to be eligible for tablet promotion and featuring**. |

The iPhone sizes above are longer than Play's 2:1 limit (1320×2868 is 2.17:1 and
1206×2622 is 2.17:1), so Play needs its own pictures from an Android device.
