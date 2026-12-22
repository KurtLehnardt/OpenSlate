import { Linking } from 'react-native'

/**
 * Open the prefilled issue URL with the system (Safari, or the GitHub app if it claims the link).
 *
 * Not an in-app browser: an in-app browser lets the user follow links to any web page inside the
 * app, which Apple's age rating questionnaire counts as Unrestricted Web Access (a 16+ rating, #216).
 * Cost: the GitHub app can claim github.com links and may drop the prefilled text. The report
 * screen's Share button hands the same text to the share sheet as a fallback.
 */
export async function openIssueUrl(url: string): Promise<void> {
  await Linking.openURL(url)
}
