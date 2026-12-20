/**
 * Which product picture addresses the app will load. Kroger's Products API returns picture
 * addresses on its own site (for example https://www.kroger.com/product/images/medium/front/...).
 * Only https addresses on kroger.com, with no user name, port or query tricks, are accepted; any
 * other address is dropped and the row shows no picture.
 */
const IMAGE_HOST = /^https:\/\/(?:[a-z0-9-]+\.)*kroger\.com\/[^\s#\\]*$/

/** The address with surrounding spaces removed (Kroger's own example has a leading space), or null when it is not allowed. */
export function safeImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const url = raw.trim()
  if (url.length === 0 || url.length > 2048) return null
  if (!IMAGE_HOST.test(url)) return null
  // A host with a user name, a port or a look-alike (kroger.com.evil.test) never gets here, but be explicit.
  const host = url.slice('https://'.length).split('/')[0]
  if (host.includes('@') || host.includes(':') || !(host === 'kroger.com' || host.endsWith('.kroger.com'))) return null
  return url
}
