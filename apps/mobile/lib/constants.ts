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
