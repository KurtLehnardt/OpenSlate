/**
 * Everything that can go wrong with an AI request, as a closed list with one plain sentence each.
 * The sentences are fixed text. Nothing from the request, the answer or the key is ever put into a
 * failure, so none of it can reach a screen or a log this way.
 */
import type { Failure, Usage } from './types'

export const AI_ERRORS = {
  /** The guard is closed: Labs switch, consent or key is missing. No request was made. */
  not_allowed: 'AI is not set up on this device, so nothing was sent.',
  /** The Keychain or the settings could not be read, or the Keychain could not be written. No request was made. */
  storage_not_ready: 'Secure storage on this device is not ready yet, so unlock the device and try again in a moment.',
  /** The payload has something in it that may not be sent, or a food to leave out that cannot be sent. No request was made. */
  not_prepared: 'OpenSlate could not put this request together, so nothing was sent.',
  /** No request was made. */
  photo_not_sendable: 'This photo was not sent, because it was not approved or is too large.',
  /** The model or the service takes text only. Nothing is asked a second time without the photo. */
  no_images: 'This AI model cannot read photos, so choose another model in the settings.',
  too_many_images: 'This AI model cannot read that many photos at once, so use fewer photos or choose another model.',
  no_internet: 'The AI provider could not be reached, so check your internet connection and try again.',
  timeout: 'The AI provider took too long to answer, and this request may still be billed.',
  cancelled: 'Cancelled, but a request that was already sent may still be billed.',
  key_refused: 'The AI provider did not accept the key, so check the key and what it is allowed to do.',
  no_credit: 'Your account with the AI provider has no credit left or has reached its spending limit.',
  busy: 'There are too many AI requests right now, so wait a moment and try again.',
  /** HTTP 401 from an address of the family's own while no key is saved for it. */
  key_needed: 'This address asks for a key, so save one in the settings.',
  /** An address at home did not answer. iOS also refuses the first request while it asks for the permission. */
  home_not_reached: 'The computer at this address did not answer, so check that it is on, that this device is on the same network and that iOS lets OpenSlate use the local network, then try again.',
  /** The service has no list of models at this address. */
  no_model_list: 'No list of models was found, so check the address or type the name of the model.',
  /** The service does not know this way of asking for JSON. The next request asks in a simpler one, and only a person starts it. */
  form_refused: 'This service does not know the form of answer that was asked for, so try again and OpenSlate will ask in a simpler way.',
  /** HTTP 413, or more text than the model can read. Free plans often have a low limit. */
  too_large: 'The request is too large for this model or for the limits of your account, so choose another model.',
  /** HTTP 400, 404 and the like: sending the same thing again will not help. */
  rejected: 'The AI provider did not accept the request, so check which model is chosen.',
  /** HTTP 5xx, a redirect, or a status nobody expects. */
  provider_problem: 'The AI provider reported a problem, so try again later.',
  /** The model declined. */
  refused: 'The AI model declined to answer this request.',
  too_long: 'The AI answer was too long and was cut off, so it was thrown away.',
  invalid_answer: 'The AI answer was not usable, so it was thrown away.',
} as const

export type AiErrorCode = keyof typeof AI_ERRORS

/** A failed result. `usage` is given when the provider counted tokens for it (a refusal is billed too). */
export function fail(code: AiErrorCode, usage: Usage | null = null): Failure {
  return { ok: false, code, message: AI_ERRORS[code], usage }
}
