/** The words of "Speak" on "What can I make?" (docs/specs/recipe-ideas.md 5.3). They name no kind of device. Pure. */
import type { ListeningState } from './listening'
import type { Spoken } from './spoken'

export const LISTENING_TEXT = 'Listening. Say what you have, for example: eggs, spinach and half a cabbage.'
/** VoiceOver says it before the microphone goes on, and is quiet after that, so that it is not heard as speech. */
export const LISTENING_SPOKEN = 'Say what you have after this message. Then double tap Done, or wait.'
export const STARTING_TEXT = 'One moment...'
export const MISSING_TITLE = "You said you don't have"
export const MISSING_NOTE = 'Counts for these ideas only. It changes neither the pantry nor the food settings, so it is not for allergies.'

export interface Problem {
  text: string
  /** Settings can change it. */
  settings: boolean
}

export function problemText(state: Extract<ListeningState, { at: 'refused' | 'failed' }>): Problem {
  if (state.at === 'refused') {
    const what = state.what === 'microphone' ? 'the microphone' : 'speech recognition'
    if (state.restricted) return { text: `Use of ${what} is restricted in Screen Time or by an administrator. You can type instead.`, settings: false }
    return { text: `OpenSlate may not use ${what}. Allow it in the Settings app to speak, or type instead.`, settings: true }
  }
  if (state.why === 'call') return { text: 'The microphone is in use, perhaps by a call. Try again after it.', settings: false }
  if (state.why === 'covered') return { text: 'The microphone is off, because OpenSlate was not in front. Tap Speak to try again.', settings: false }
  if (state.why === 'dictation') {
    return { text: 'Speech recognition on this device is off. In the Settings app, open General, Keyboard, and turn on Dictation. Then try again.', settings: false }
  }
  return { text: 'Speaking did not work. Try again, or type instead.', settings: false }
}

const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/** "Is this right?", with where to correct it. */
export function resultText(text: string, { have, dontHave, unclear }: Spoken): string {
  if (text === '') return 'Nothing was heard. Tap Speak to try again, or type.'
  if (have.length + dontHave.length > 0) return 'Is this right? Tap what is wrong.'
  return unclear.length > 0 ? 'Is this right?' : 'No food name in that. Tap Speak to try again, or type.'
}

export function leftoverText({ have }: Spoken): string | null {
  const names = have.filter((h) => h.note === 'leftover').map((h) => h.name)
  return names.length > 0 ? `Leftover: ${listed(names)}.` : null
}

/** What VoiceOver says once the microphone is off. */
export function resultSpoken(text: string, spoken: Spoken): string {
  const said = [resultText(text, spoken)]
  if (spoken.have.length > 0) said.push(`Added: ${listed(spoken.have.map((h) => h.name))}.`)
  if (spoken.dontHave.length > 0) said.push(`${MISSING_TITLE}: ${listed(spoken.dontHave)}.`)
  if (spoken.unclear.length > 0) said.push(`Not understood: ${listed(spoken.unclear)}.`)
  return said.join(' ')
}

/** Names that the recogniser should expect: the family's own, the most used first. Long ones are no short phrase. */
export function hintsFrom(known: ReadonlyMap<string, { name: string; uses: number }>): string[] {
  return [...known.values()]
    .filter(({ name }) => name.split(' ').length <= 3 && !/\d/.test(name))
    .sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name))
    .slice(0, 100)
    .map((k) => k.name)
}
