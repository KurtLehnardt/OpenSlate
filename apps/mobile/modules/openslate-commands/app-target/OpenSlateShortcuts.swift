import AppIntents

/// The phrases that work without any set-up. An app has one provider like this, so every App Shortcut goes here.
///
/// Each phrase must name the app, and cannot hold free text: Siri asks for it afterwards. The Siri page of the settings
/// shows the same phrases (lib/settings/siri.ts), and a test compares the two.
@available(iOS 17.0, *)
struct OpenSlateShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AddGroceriesIntent(),
      phrases: [
        "Add to groceries in \(.applicationName)",
        "Add to the grocery list in \(.applicationName)",
        "Add groceries in \(.applicationName)",
      ],
      shortTitle: "Add to Groceries",
      systemImageName: "cart.badge.plus"
    )
    AppShortcut(
      intent: ReadGroceriesIntent(),
      phrases: [
        "What's on the grocery list in \(.applicationName)",
        "Read the groceries in \(.applicationName)",
        "Read the grocery list in \(.applicationName)",
      ],
      shortTitle: "Read Groceries",
      systemImageName: "list.bullet"
    )
    AppShortcut(
      intent: AddEventIntent(),
      phrases: [
        "Add an event in \(.applicationName)",
        "Add an event to \(.applicationName)",
        "Create an event in \(.applicationName)",
      ],
      shortTitle: "Add an Event",
      systemImageName: "calendar.badge.plus"
    )
    AppShortcut(
      intent: ReadTodayIntent(),
      phrases: [
        "What's on today in \(.applicationName)",
        "What's happening today in \(.applicationName)",
        "What's on the calendar today in \(.applicationName)",
      ],
      shortTitle: "What's on Today",
      systemImageName: "calendar"
    )
    AppShortcut(
      intent: ReadDinnerIntent(),
      phrases: [
        "What's for dinner in \(.applicationName)",
        "What's for dinner tonight in \(.applicationName)",
        "What are we having for dinner in \(.applicationName)",
      ],
      shortTitle: "What's for Dinner",
      systemImageName: "fork.knife"
    )
    // The config plugin takes these lines out of a build without OPENSLATE_TEST_INTENT=1 (../app.plugin.js).
    // test-intent:begin
    AppShortcut(
      intent: OpenSlateTestIntent(),
      phrases: ["\(.applicationName) start test"],
      shortTitle: "Start test",
      systemImageName: "stopwatch"
    )
    // test-intent:end
  }
}
