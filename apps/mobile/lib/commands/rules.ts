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
  /** A chore is done, for a person who is named. Only Alexa sends it, after a parent connected it. */
  | 'chore.done'
  /** "Where is everyone": not built before its privacy review. */
  | 'everyone'

/** One's own device unlocked, a locked device, a HomePod that uses a locked device, and the wall display while it is unlocked. */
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
  // As on the wall display (issue #366): whoever is there says whose chore it was. Nothing is lost by it, and it can be undone.
  'chore.done': { unlocked: 'allow', locked: 'allow', homepod: 'allow', wall: 'allow' },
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
 * Which column counts. The lock decides, not the speaker: somebody is using an unlocked device, and what it may show it may
 * also say. A lock that is not known counts as locked. On a locked device a request that is known to be voice only gets the
 * column of the HomePod, which is never milder than the one of a locked device.
 *
 * A HomePod can use the wall display as its device, when a family has set My Location to it, and before iOS 27 the app
 * cannot know that. A change and a delete are therefore never a plain "yes" in the column of the wall: they are read back
 * or confirmed, whoever asked.
 */
export function placeOf({ mode, locked, voiceOnly }: Circumstances): Place {
  if (locked === false) return mode === 'shared' ? 'wall' : 'unlocked'
  return voiceOnly === true ? 'homepod' : 'locked'
}

export const ruleFor = (action: Action, circumstances: Circumstances): Verdict => RULES[action][placeOf(circumstances)]
