/**
 * The source link of a recipe (recipes.source_url, schema v6): the web page a
 * recipe was imported from, or one the family typed in the recipe form.
 *
 * Pure (no URL class: React Native's is partial, so Node tests and Hermes
 * behave the same). The rule is deliberately narrow, because the link is
 * opened in the browser from the recipe screen:
 * - http:// or https:// only (any case), followed by a host;
 * - no user name or password ('@' before the path), no backslash in the host;
 * - no whitespace or control characters anywhere (this includes NUL, which the
 *   database driver refuses and iOS would cut a value at);
 * - at most MAX_SOURCE_URL_CHARS characters.
 * The schema's CHECK (migrations.ts V6) repeats the scheme and length part.
 */

export const MAX_SOURCE_URL_CHARS = 2048

const URL_SHAPE = /^https?:\/\/[^\s/?#@\\]+(?:[/?#]\S*)?$/i
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

/** True when `v` is a source link this app stores (already trimmed). */
export function isValidSourceUrl(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= MAX_SOURCE_URL_CHARS &&
    !CONTROL.test(v) &&
    URL_SHAPE.test(v)
  )
}

/**
 * The looser rule a stored value must meet: the schema's CHECK (http:// or
 * https:// prefix in any case, 1 to MAX_SOURCE_URL_CHARS characters) plus no
 * NUL. Backup validation uses this one, so that every row the database holds
 * backs up and restores, even one written before a stricter app rule; the
 * recipe screen only offers a link to open when isValidSourceUrl holds.
 */
export function isStorableSourceUrl(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= MAX_SOURCE_URL_CHARS &&
    !v.includes('\u0000') &&
    /^https?:\/\//i.test(v)
  )
}

export type SourceUrlCheck = { ok: true; value: string | null } | { ok: false; message: string }

export const SOURCE_URL_INVALID_MESSAGE = 'The source link must be a web address starting with https:// or http://.'
export const SOURCE_URL_TOO_LONG_MESSAGE = `The source link is too long (at most ${MAX_SOURCE_URL_CHARS} characters).`

/**
 * Check what the form (or an importer) holds. Blank means "no link" (null).
 * Surrounding whitespace is trimmed; anything else is kept exactly.
 */
export function checkSourceUrl(input: string | null | undefined): SourceUrlCheck {
  if (input == null) return { ok: true, value: null }
  const v = input.trim()
  if (v === '') return { ok: true, value: null }
  if (v.length > MAX_SOURCE_URL_CHARS) return { ok: false, message: SOURCE_URL_TOO_LONG_MESSAGE }
  if (!isValidSourceUrl(v)) return { ok: false, message: SOURCE_URL_INVALID_MESSAGE }
  return { ok: true, value: v }
}

/** The link's host for display ("www.example.com"), or the link itself if it has none. */
export function sourceUrlHost(url: string): string {
  const m = /^https?:\/\/([^/?#]+)/i.exec(url)
  return m ? m[1].toLowerCase() : url
}
