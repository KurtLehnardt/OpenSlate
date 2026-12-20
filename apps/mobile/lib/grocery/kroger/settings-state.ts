/** Checks for the Settings > Grocery store form. */
import { KROGER_REDIRECT_URI } from './oauth'

export { KROGER_REDIRECT_URI }

export type FieldResult<T> = { ok: true; value: T } | { ok: false; message: string }

/** The pasted client id and secret, trimmed. Kroger issues plain ASCII values without spaces. */
export function validateCredentials(clientId: string, clientSecret: string): FieldResult<{ clientId: string; clientSecret: string }> {
  const id = clientId.trim()
  const secret = clientSecret.trim()
  if (!id) return { ok: false, message: 'Paste the client id from your Kroger app.' }
  if (!secret) return { ok: false, message: 'Paste the client secret from your Kroger app.' }
  const plain = /^[\x21-\x7e]+$/
  if (!plain.test(id) || !plain.test(secret) || id.includes(':')) {
    return { ok: false, message: 'The client id and secret must be plain text with no spaces. Copy them again from developer.kroger.com.' }
  }
  if (id.length > 200 || secret.length > 500) return { ok: false, message: 'That is too long to be a Kroger client id or secret.' }
  return { ok: true, value: { clientId: id, clientSecret: secret } }
}

/** A 5 digit US ZIP code, or the first 5 digits of a ZIP+4. */
export function validateZip(input: string): FieldResult<string> {
  const m = /^\s*([0-9]{5})(?:-[0-9]{4})?\s*$/.exec(input)
  return m ? { ok: true, value: m[1] } : { ok: false, message: 'Enter a 5 digit ZIP code.' }
}
