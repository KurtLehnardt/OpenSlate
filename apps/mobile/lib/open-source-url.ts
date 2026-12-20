import { Linking } from 'react-native'
import * as WebBrowser from 'expo-web-browser'
import { isValidSourceUrl } from './recipe-source-url'

export type OpenSourceUrlResult = 'opened' | 'refused' | 'failed'

/** The link with its scheme in lower case ("HTTPS://A/b" -> "https://A/b"); the rest is kept exactly. */
export function lowerScheme(url: string): string {
  return url.replace(/^https?:/i, (scheme) => scheme.toLowerCase())
}

/**
 * Open a recipe's source link in the in-app browser (expo-web-browser
 * openBrowserAsync, as the report-issue flow does: no native rebuild), falling
 * back to the system opener if that fails. The link is checked again here, so
 * only an http(s) link is ever handed to either, with its scheme in lower case
 * (SFSafariViewController refuses an upper-case scheme). 'refused' means the
 * link was not valid; 'failed' means both openers failed.
 */
export async function openSourceUrl(url: string | null | undefined): Promise<OpenSourceUrlResult> {
  if (!isValidSourceUrl(url)) return 'refused'
  const target = lowerScheme(url)
  try {
    await WebBrowser.openBrowserAsync(target)
    return 'opened'
  } catch {
    // fall through to the system opener
  }
  try {
    await Linking.openURL(target)
    return 'opened'
  } catch {
    return 'failed'
  }
}
