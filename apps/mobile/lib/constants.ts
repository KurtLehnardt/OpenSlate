/**
 * App-wide link constants.
 */

/**
 * The project repository. Every GitHub link in the app derives from this one
 * constant, so a repository rename changes one line.
 */
export const GITHUB_REPO_URL = 'https://github.com/KurtLehnardt/OpenSlate'

/** The repository's new-issue form (Settings > About > Report an issue). */
export const GITHUB_NEW_ISSUE_URL = `${GITHUB_REPO_URL}/issues/new`

/**
 * Public privacy policy: PRIVACY.md at the repository root, shown by GitHub.
 * App Store Connect needs a public URL and this one works without any hosting.
 * A GitHub Pages address (docs/privacy-policy.md is the mirror made for it)
 * can replace it later: change this line and the App Store Connect field
 * together.
 */
export const PRIVACY_URL = `${GITHUB_REPO_URL}/blob/main/PRIVACY.md`
