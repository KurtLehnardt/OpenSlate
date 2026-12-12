/**
 * Rules for a recipe page link on the server, before any fetch (issue 151).
 *
 * - A Pinterest address is never requested: not a pin page, not the API, not a
 *   pin.it short link (which redirects to api.pinterest.com). Pinterest's Terms
 *   of Service forbid reading its pages by automated means. The caller shows the
 *   guidance instead: open the pin, click through to the original recipe
 *   website, and paste that link.
 * - Every redirect target goes through the same check, so a site cannot send the
 *   server to Pinterest.
 * - The rest is the existing validateUrl (https only, no private or local hosts).
 *
 * Pure: no network. The link import route (issue 154) calls checkRecipeLinkForFetch
 * for the pasted address and for each redirect hop, and recipeLinkOutcome on the page.
 */
import {
  HOME_PAGE_MESSAGE,
  detectPinterestLink,
  isHomePageWithoutRecipe,
  isPinterestHost,
  pinterestGuidance,
  type WebExtractResult,
} from '@skylite/shared'
import { validateUrl } from './url-validation'

/** Photo import (local OCR) exists on the web app, so the guidance can offer it. */
export const PINTEREST_GUIDANCE_WEB = pinterestGuidance({ platform: 'web', photoImport: true })

export type RecipeLinkCheck =
  | { ok: true; url: string }
  | { ok: false; reason: 'pinterest' | 'invalid'; message: string }

/** Checks one address (the pasted one, or a redirect target) before the server requests it. */
export function checkRecipeLinkForFetch(input: string): RecipeLinkCheck {
  if (typeof input !== 'string' || input.trim() === '') return { ok: false, reason: 'invalid', message: 'Enter a web address.' }
  const raw = input.trim()
  // Text only, so it also catches http:, odd ports and a link inside a share message.
  if (detectPinterestLink(raw)) return { ok: false, reason: 'pinterest', message: PINTEREST_GUIDANCE_WEB.message }
  let host = ''
  try {
    host = new URL(raw).hostname
  } catch {
    return { ok: false, reason: 'invalid', message: 'That does not look like a web address.' }
  }
  // The URL parser has folded full-width letters, dot look-alikes and punycode by now.
  if (isPinterestHost(host)) return { ok: false, reason: 'pinterest', message: PINTEREST_GUIDANCE_WEB.message }
  const v = validateUrl(raw)
  if (!v.valid) return { ok: false, reason: 'invalid', message: v.error ?? 'That web address cannot be imported.' }
  return { ok: true, url: raw }
}

export type RecipeLinkOutcome = { error: 'home_page'; message: string; destination: string }

/**
 * After a page is fetched and read: a site's front page with no Recipe data is
 * not a recipe. Returns the message and the host that was read, so the page can
 * show where the link led and ask for the recipe address. Null otherwise.
 */
export function recipeLinkOutcome(finalUrl: string, result: WebExtractResult): RecipeLinkOutcome | null {
  if (!isHomePageWithoutRecipe(finalUrl, result)) return null
  let destination = ''
  try {
    destination = new URL(finalUrl).hostname
  } catch {
    // keep empty
  }
  return { error: 'home_page', message: HOME_PAGE_MESSAGE, destination }
}
