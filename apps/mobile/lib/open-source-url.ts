import { Linking } from 'react-native'
import { isValidSourceUrl } from './recipe-source-url'

export type OpenSourceUrlResult = 'opened' | 'refused' | 'failed'

/** The link with its scheme in lower case ("HTTPS://A/b" -> "https://A/b"); the rest is kept exactly. */
export function lowerScheme(url: string): string {
  return url.replace(/^https?:/i, (scheme) => scheme.toLowerCase())
}

/**
 * Open a recipe's source link in the system browser (Linking.openURL: Safari or the user's default
 * browser, outside the app). Not an in-app browser: a recipe's source link is any address the user
 * typed or imported, and an in-app browser would let the user browse any site inside the app, which
 * Apple's age rating questionnaire counts as Unrestricted Web Access (a 16+ rating, #216).
 * The link is checked again here, so only an http(s) link is ever handed on, with its scheme in
 * lower case. 'refused' means the link was not valid; 'failed' means the system could not open it.
 */
export async function openSourceUrl(url: string | null | undefined): Promise<OpenSourceUrlResult> {
  if (!isValidSourceUrl(url)) return 'refused'
  try {
    await Linking.openURL(lowerScheme(url))
    return 'opened'
  } catch {
    return 'failed'
  }
}
