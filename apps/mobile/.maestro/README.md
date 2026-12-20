# Maestro E2E Test Suite

End-to-end tests for the OpenSlate mobile app using [Maestro](https://maestro.mobile.dev/).

## Prerequisites

- **Maestro CLI** installed:
  ```bash
  curl -Ls 'https://get.maestro.mobile.dev' | bash
  ```
- **iOS Simulator** or **Android Emulator** running with the OpenSlate app installed
- Build the app for simulator:
  ```bash
  # iOS
  npx expo run:ios
  # Android
  npx expo run:android
  ```

## Setup

1. Copy the example env file and fill in test credentials:
   ```bash
   cp .env.test.example .env.test
   # Edit .env.test with valid test account credentials
   ```

2. Ensure the app is built and running on a simulator/emulator.

## Running Tests

Run the full test journey:
```bash
./run-tests.sh
```

Run a single flow:
```bash
./run-tests.sh --flow 01_tab_navigation.yaml
./run-tests.sh --flow 03_tasks_crud.yaml
```

Run a subflow directly:
```bash
./run-tests.sh --flow shared/login.yaml
```

Use a custom env file:
```bash
./run-tests.sh --env /path/to/.env.test
```

## Test Flows

| Flow | Description |
|------|-------------|
| `00_full_journey.yaml` | Master flow that runs all tests in sequence |
| `01_tab_navigation.yaml` | Navigates all tabs and asserts key elements |
| `02_calendar_crud.yaml` | Calendar view switching and event creation |
| `03_tasks_crud.yaml` | Task create, complete, and delete |
| `04_lists_crud.yaml` | List create, add items, check items |
| `05_meals_crud.yaml` | Meal planning week navigation and meal add |
| `06_settings_navigation.yaml` | Visit every settings screen |
| `07_theme_color.yaml` | Theme accent color switching |
| `08_sign_out.yaml` | Sign out and re-login cycle |
| `shared/login.yaml` | Reusable login subflow |
| `shared/logout.yaml` | Reusable logout subflow |

## Logs

Test run logs are saved to `logs/` with timestamps. This directory is gitignored except for `.gitkeep`.

## CI Integration

For CI pipelines, set `TEST_EMAIL` and `TEST_PASSWORD` as environment variables:
```bash
TEST_EMAIL=ci-test@skylite.app TEST_PASSWORD=secret ./run-tests.sh
```

Maestro Cloud can run tests without a local simulator:
```bash
maestro cloud --app-file=path/to/app.apk flows/00_full_journey.yaml
```

## Notes

- Tests use accessibility labels (`accessibilityLabel`) defined in the React Native codebase.
- Each flow calls `shared/login.yaml`, which launches with `clearState: true`. That
  is what makes the suite re-runnable: the app used to persist a cloud session to
  SecureStore, so a bare `launchApp` would reuse whatever session is already on the
  device and the login screen would never appear again after the first run.
  Clearing state also resets the stored accent colour, which `07_theme_color.yaml`
  relies on.
- The full journey runs flows sequentially; each flow is independent and can be run standalone.

### Assertions

Assert something that exists **only** on the destination state, never the same
string you just tapped. A menu row stays on screen when navigation fails, so
`tapOn: text: "Appearance"` followed by `assertVisible: text: "Appearance"`
passes whether or not anything happened.

Where an element exposes `accessibilityState` -- the calendar view tabs, the
task filter chips, the accent swatches, the list item checkboxes -- assert on
it (`selected: true`, `checked: true`) and assert that its sibling is *not* in
that state. That fails when a tap lands on nothing.

### Test data

Flows 02 (calendar), 03 (tasks) and 04 (lists) create and then delete their own
records, so they can run repeatedly against the same account.

`05_meals_crud.yaml` cannot: there is no way to remove a planned meal from the
UI. `useRemoveMeal()` exists in `hooks/mutations/useMealMutations.ts` but is
never imported, and `MealCell` has no long-press or swipe handler. The flow
works around this by always planting into the same cell (Monday dinner of the
current week) and skipping the add when that cell is already filled, so it stays
idempotent instead of accumulating a new row per run. Wiring `useRemoveMeal`
into `MealCell` would let it become a real create-and-delete cycle.
