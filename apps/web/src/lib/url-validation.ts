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
 * The address to request for an image on one of Google's image servers, or
 * null for anything else: only https, the default port, no user name or
 * password. Request the returned address, not the input, when a member's
 * Google token goes with it: its host is always one of the constants below.
 *
 * These are the hosts of a Photos `baseUrl` and a Drive `thumbnailLink`.
 * Google answers with lh3 today; lh4 to lh6 serve the same images and appear
 * in older links. Exact names only, never a suffix.
 */
export function googleMediaUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.port !== '' || parsed.username !== '' || parsed.password !== '') {
    return null
  }
  // `pathname` always starts with the slash that is already in the constants.
  const path = `${parsed.pathname.slice(1)}${parsed.search}`
  // The characters of Google's image addresses: an id, size options after "=", a query.
  if (!/^[A-Za-z0-9_.~%+,/=?&-]*$/.test(path)) return null
  switch (parsed.hostname) {
    case 'lh3.googleusercontent.com':
      return `https://lh3.googleusercontent.com/${path}`
    case 'lh4.googleusercontent.com':
      return `https://lh4.googleusercontent.com/${path}`
    case 'lh5.googleusercontent.com':
      return `https://lh5.googleusercontent.com/${path}`
    case 'lh6.googleusercontent.com':
      return `https://lh6.googleusercontent.com/${path}`
    default:
      return null
  }
}

/** True for a URL that googleMediaUrl accepts. */
export function isAllowedGoogleMediaUrl(url: string): boolean {
  return googleMediaUrl(url) !== null
}
