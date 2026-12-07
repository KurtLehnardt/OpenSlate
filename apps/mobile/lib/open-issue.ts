import { Linking } from 'react-native'
import * as WebBrowser from 'expo-web-browser'
import { OPEN_ISSUE_IN_APP_BROWSER } from './constants'

/**
 * Open the prefilled issue URL. In-app browser by default (see
 * OPEN_ISSUE_IN_APP_BROWSER); falls back to the system if it cannot open.
 */
export async function openIssueUrl(
  url: string,
  inAppBrowser: boolean = OPEN_ISSUE_IN_APP_BROWSER,
): Promise<void> {
  if (inAppBrowser) {
    try {
      await WebBrowser.openBrowserAsync(url)
      return
    } catch {
      // fall through to the system opener
    }
  }
  await Linking.openURL(url)
}
