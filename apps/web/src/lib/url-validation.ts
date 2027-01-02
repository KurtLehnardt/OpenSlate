export function validateUrl(url: string): { valid: boolean; error?: string } {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return { valid: false, error: 'Only HTTPS URLs are allowed' }
    const hostname = parsed.hostname.toLowerCase()
    const blocked = ['localhost', '127.0.0.1', '[::1]', '169.254.169.254']
    if (blocked.includes(hostname) || hostname.startsWith('10.') || hostname.startsWith('192.168.') || /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)) {
      return { valid: false, error: 'Internal URLs are not allowed' }
    }
    return { valid: true }
  } catch { return { valid: false, error: 'Invalid URL' } }
}

/**
 * Google's image servers: the hosts of a Photos `baseUrl` and a Drive
 * `thumbnailLink`. Google answers with lh3 today; lh4 to lh6 serve the same
 * images and appear in older links. Exact names only, never a suffix.
 */
const GOOGLE_MEDIA_HOSTS: ReadonlySet<string> = new Set([
  'lh3.googleusercontent.com',
  'lh4.googleusercontent.com',
  'lh5.googleusercontent.com',
  'lh6.googleusercontent.com',
])

/**
 * True only for an https URL on one of Google's image servers, on the default
 * port and without a user name or password. Check every URL with this before
 * requesting it with a member's Google token.
 */
export function isAllowedGoogleMediaUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return (
    parsed.protocol === 'https:' &&
    parsed.port === '' &&
    parsed.username === '' &&
    parsed.password === '' &&
    GOOGLE_MEDIA_HOSTS.has(parsed.hostname)
  )
}
