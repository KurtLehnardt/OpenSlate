/**
 * What Settings > Siri shows and where it is offered (docs/specs/smart-home.md, 5.4). Pure data, no react-native import.
 *
 * The phrases are those of modules/openslate-commands/app-target/OpenSlateShortcuts.swift, with the name of the app in
 * place of `\(.applicationName)`. A test reads both.
 */
export const SIRI_PHRASES = [
  {
    title: 'Add to groceries',
    phrases: ['Add to groceries in OpenSlate', 'Add to the grocery list in OpenSlate', 'Add groceries in OpenSlate'],
  },
  {
    title: 'Hear the list',
    phrases: ["What's on the grocery list in OpenSlate", 'Read the groceries in OpenSlate', 'Read the grocery list in OpenSlate'],
  },
] as const

/** The intents need iOS 17. `os` and `version` are Platform.OS and Platform.Version. */
export function siriAvailable(os: string, version: number | string): boolean {
  return os === 'ios' && Number.parseInt(String(version), 10) >= 17
}
