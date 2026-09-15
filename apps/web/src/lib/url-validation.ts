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
 * Hosts that may receive an outbound request carrying a caller's Google OAuth
 * bearer token. Suffix match only -- the leading dot means `evilgoogleapis.com`
 * and `googleusercontent.com.attacker.example` are both rejected.
 */
const GOOGLE_MEDIA_HOST_SUFFIXES = ['.googleusercontent.com', '.googleapis.com']

/**
 * Strict allowlist check for the thumbnail proxy. Returns true only for HTTPS
 * URLs on a Google-owned media/API host. Never forward an OAuth token to a URL
 * this rejects.
 */
export function isAllowedGoogleMediaUrl(url: string): boolean {
  if (!validateUrl(url).valid) return false
  let hostname: string
  try {
    hostname = new URL(url).hostname.toLowerCase()
  } catch {
    return false
  }
  return GOOGLE_MEDIA_HOST_SUFFIXES.some(
    (suffix) => hostname.length > suffix.length && hostname.endsWith(suffix)
  )
}
