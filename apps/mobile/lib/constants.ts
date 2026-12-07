/**
 * App-wide link constants.
 *
 * OWNER ACTION REQUIRED before release: PRIVACY_URL is a placeholder on the
 * reserved .invalid domain, so it never reaches a real site. Replace it with
 * the published privacy policy.
 */

/**
 * The project repository. Every GitHub link in the app derives from this one
 * constant, so a repository rename changes one line.
 */
export const GITHUB_REPO_URL = 'https://github.com/KurtLehnardt/OpenSlate'

/** The repository's new-issue form (Settings > About > Report an issue). */
export const GITHUB_NEW_ISSUE_URL = `${GITHUB_REPO_URL}/issues/new`

/** Public privacy policy page. Placeholder: set the real URL. */
export const PRIVACY_URL = 'https://openslate.invalid/privacy'

/**
 * Open the prefilled issue in an in-app browser (SFSafariViewController)
 * instead of handing the github.com link to the system. The GitHub iOS app can
 * claim github.com universal links and drop the prefill; the in-app browser
 * keeps it. Cost: its cookies are separate from Safari, so the user may need
 * to sign in to GitHub again. Set false to use Linking.openURL.
 */
export const OPEN_ISSUE_IN_APP_BROWSER = true
