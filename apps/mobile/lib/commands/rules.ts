/**
 * Who may do what (docs/specs/smart-home.md, section 6), as data. A speaker hears everybody in the room, so the rules are
 * about the device and not about the voice.
 */
import type { DeviceMode } from '../device-mode'

export type Action =
  | 'grocery.add'
  | 'grocery.read'
  | 'event.add'
  | 'event.change'
  /** A delete on a device without a PIN, and on one with a PIN. */
  | 'delete'
  | 'delete.pin'
  /** The calendar, dinner, "what is X doing". */
  | 'family.read'
  /** "Where is everyone": not built before its privacy review. */
  | 'everyone'

/** One's own device unlocked or locked, a HomePod, and the wall display. */
export type Place = 'unlocked' | 'locked' | 'homepod' | 'wall'

export type Verdict =
  | 'allow'
  /** Done, and what was changed is read back. */
  | 'readBack'
  /** Asked first. */
  | 'confirm'
  /** Goes on in the app, which asks for the PIN. A PIN is never spoken. */
  | 'app'
  /** Only when "Say calendar and meals out loud" allows it. */
  | 'setting'
  /** After the device was unlocked. */
  | 'unlock'
  /** Not here: "please use your phone". */
  | 'phone'
  | 'never'

export const RULES: Readonly<Record<Action, Record<Place, Verdict>>> = {
  'grocery.add': { unlocked: 'allow', locked: 'allow', homepod: 'allow', wall: 'allow' },
  'event.add': { unlocked: 'confirm', locked: 'confirm', homepod: 'confirm', wall: 'confirm' },
  'grocery.read': { unlocked: 'allow', locked: 'allow', homepod: 'allow', wall: 'allow' },
  'family.read': { unlocked: 'allow', locked: 'setting', homepod: 'setting', wall: 'allow' },
  'event.change': { unlocked: 'readBack', locked: 'unlock', homepod: 'phone', wall: 'readBack' },
  delete: { unlocked: 'confirm', locked: 'unlock', homepod: 'phone', wall: 'confirm' },
  'delete.pin': { unlocked: 'app', locked: 'unlock', homepod: 'phone', wall: 'app' },
  everyone: { unlocked: 'never', locked: 'never', homepod: 'never', wall: 'never' },
}

export interface Circumstances {
  mode: DeviceMode
  locked: boolean | null
  voiceOnly: boolean | null
}

/**
 * Which column counts. What is not known counts as the stricter one: an unknown lock as locked, and a request on a personal
 * device that may come from a HomePod as one from a HomePod. A wall display is an exception to the second: what
 * is said there is on its screen, and a HomePod runs its requests on the phone of the person who speaks. Its rule is only
 * for a screen that can be seen, so a locked wall display counts as locked.
 */
export function placeOf({ mode, locked, voiceOnly }: Circumstances): Place {
  if (voiceOnly === true || (voiceOnly === null && mode === 'personal')) return 'homepod'
  if (locked !== false) return 'locked'
  return mode === 'shared' ? 'wall' : 'unlocked'
}

export const ruleFor = (action: Action, circumstances: Circumstances): Verdict => RULES[action][placeOf(circumstances)]
