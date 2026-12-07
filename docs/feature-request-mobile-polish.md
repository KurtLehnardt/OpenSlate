# Feature Request: Mobile App Polish — Icons, Themes, Device Pairing

## 1. Tab Bar Icons Update

**Current state:** All tabs use Ionicons outline variants. Some don't match the desired style.

**Requested changes:**

| Tab | Current Icon | Requested Icon |
|-----|-------------|---------------|
| Calendar | `calendar-outline` | Calendar day icon (e.g. `calendar` or `calendar-number-outline`) |
| Tasks | `checkmark-circle-outline` | Checked checkbox icon (e.g. `checkbox-outline` or `checkmark-done-outline`) |
| Lists | `list-outline` | Page with lines (e.g. `document-text-outline`) |
| Meals | `restaurant-outline` | Fork or fork-and-knife (e.g. `restaurant` filled, or a single fork icon) |
| More | `ellipsis-horizontal` | Three-line hamburger menu (e.g. `menu-outline`) |

**Files:** `apps/mobile/app/(tabs)/_layout.tsx`

## 2. Theme Color Options in Settings

**Current state:** Settings page has no theme/color customization.

**Requested:** Add a "Theme" or "Appearance" section to the Settings/More screen that shows color swatches the user can tap to change the app's primary accent color.

**Suggested colors:** Blue (#3B82F6), Purple (#7C3AED), Green (#10B981), Red (#EF4444), Orange (#F59E0B), Pink (#EC4899)

**Implementation approach:**
- Add a `ThemeContext` that stores the selected accent color in AsyncStorage/SecureStore
- Settings screen shows a grid of color swatches, selected one has a checkmark
- The accent color is used for: tab bar active tint, FAB background, buttons, chips, links
- Default remains #3B82F6 (current blue)

**Files to create/modify:**
- `apps/mobile/contexts/ThemeContext.tsx` (new)
- `apps/mobile/app/(tabs)/more/index.tsx` or `apps/mobile/app/settings/appearance.tsx` (new screen)
- `apps/mobile/app/(tabs)/_layout.tsx` (consume theme for tab bar tint)

## 3. Device Pairing — Rethink and Simplify

**Current state:** The "Pair New Device" screen shows a QR scanner and manual code entry. It assumes a pairing flow where the web calendar display needs to be explicitly linked to the mobile app.

**Problem:** This flow is unnecessary and confusing. The web app (wall-mounted display) and mobile app already share the same Supabase backend and household. Any household member who signs into the mobile app automatically sees the same data as the web display. There is no separate "device" that needs pairing.

**Requested changes:**
- **Remove** the "Pair New Device" / QR scanner flow from the More menu
- **Replace** the Devices screen with a simple "Linked Displays" info screen that shows:
  - The household's web display URL (e.g., `skylite.vercel.app`)
  - A note: "All household members automatically see the same calendar on the wall display and mobile app"
  - Optionally: a way to send the web app URL to another household member via share sheet
- **Remove** device pairing routes (`app/devices/`) or repurpose as the info screen above

**Rationale:** The OpenSlate architecture already syncs data through Supabase. The web app is accessed via browser — there's no native device to "pair." The QR code flow adds confusion without functionality.

**Files to modify:**
- `apps/mobile/app/(tabs)/more/index.tsx` — change menu item from "Pair New Device" to "Wall Display"
- `apps/mobile/app/devices/index.tsx` — replace with info screen
- Remove camera permission if no longer needed for QR scanning

## Acceptance Criteria

- [ ] Tab icons match the requested style (checkbox, document, fork, hamburger menu)
- [ ] Settings shows theme color picker with 6+ color options
- [ ] Selected theme color persists across app restarts
- [ ] Theme color applies to tab bar, buttons, FABs, and accent elements
- [ ] Device pairing screen replaced with simple "Wall Display" info screen
- [ ] No broken routes or dead links after device pairing removal
