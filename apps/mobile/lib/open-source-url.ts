import { Linking } from 'react-native'
import * as WebBrowser from 'expo-web-browser'
import { isValidSourceUrl } from './recipe-source-url'

/**
 * Open a recipe's source link in the in-app browser (expo-web-browser
 * openBrowserAsync, as the report-issue flow does: no native rebuild), falling
 * back to the system opener if that fails. The link is checked again here, so
 * only an http(s) link is ever handed to either. Returns false when refused.
 */
export async function openSourceUrl(url: string | null | undefined): Promise<boolean> {
  if (!isValidSourceUrl(url)) return false
  try {
    await WebBrowser.openBrowserAsync(url)
    return true
  } catch {
    // fall through to the system opener
  }
  await Linking.openURL(url)
  return true
}
