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
  {
    title: 'Add an event',
    phrases: ['Add an event in OpenSlate', 'Add an event to OpenSlate', 'Create an event in OpenSlate'],
  },
  {
    title: 'Hear what is on today',
    phrases: ["What's on today in OpenSlate", "What's happening today in OpenSlate", "What's on the calendar today in OpenSlate"],
  },
  {
    title: 'Hear what is for dinner',
    phrases: ["What's for dinner in OpenSlate", "What's for dinner tonight in OpenSlate", 'What are we having for dinner in OpenSlate'],
  },
] as const

/** The intents need iOS 17. `os` and `version` are Platform.OS and Platform.Version. */
export function siriAvailable(os: string, version: number | string): boolean {
  return os === 'ios' && Number.parseInt(String(version), 10) >= 17
}
