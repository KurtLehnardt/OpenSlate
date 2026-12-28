/**
 * JS side of the OpenSlate speech module (iOS only, Apple Speech, on the device only).
 *
 * `getSpeech()` is null when the native module is not in the app: Expo Go, Android, the web, and unit
 * tests. Use it through lib/recipe-ideas/listening.ts, which owns the times and the order of the calls.
 */
import { requireOptionalNativeModule } from 'expo'

export type PermissionAnswer = 'granted' | 'denied' | 'restricted' | 'undetermined'

export interface SpeechPermissions {
  microphone: PermissionAnswer
  /** "undetermined" when the microphone was refused: then nobody was asked. */
  speech: PermissionAnswer
}

/** `busy`: a phone or FaceTime call has the microphone. */
export type StartResult = 'listening' | 'notOnDevice' | 'notAllowed' | 'busy' | 'failed'

/** `dictationOff`: Siri and Dictation are turned off, and iOS then has no recognition on the device. */
export type EndReason = 'finished' | 'limit' | 'background' | 'interrupted' | 'dictationOff' | 'failed'

export interface SpeechText {
  id: number
  /** The text so far of this part of the speech. */
  text: string
  /** The next text starts from nothing: iOS 18 and later do that after a pause. */
  ended: boolean
}

export interface SpeechEnd {
  id: number
  reason: EndReason
}

export interface SpeechModule {
  /** Whether this device can recognise English without a server. Shows no question. */
  isSupportedAsync(): Promise<boolean>
  /** Shows the questions of iOS that were not answered yet: the microphone, then speech recognition. */
  requestPermissionsAsync(): Promise<SpeechPermissions>
  /** Turns the microphone on. `id` comes back with every event. Never asks for a permission. */
  startAsync(id: number, hints: string[], limitSeconds: number): Promise<StartResult>
  /** Turns the microphone off. The last words may still come, then `onSpeechEnd`. */
  finishAsync(id: number): Promise<void>
  /** Turns the microphone off and forgets the words. No event follows. */
  cancelAsync(id: number): Promise<void>
  addListener(event: 'onSpeechText', listener: (event: SpeechText) => void): { remove(): void }
  addListener(event: 'onSpeechEnd', listener: (event: SpeechEnd) => void): { remove(): void }
}

let cached: SpeechModule | null | undefined

/** The native module, or null when this build does not contain it. Never throws. */
export function getSpeech(): SpeechModule | null {
  if (cached !== undefined) return cached
  try {
    cached = requireOptionalNativeModule<SpeechModule>('OpenSlateSpeech')
  } catch {
    cached = null
  }
  return cached
}
