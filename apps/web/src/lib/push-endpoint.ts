/**
 * The push services browsers register with. A subscription's endpoint is
 * always an https address at one of them:
 * - Chrome, Edge on Android, Brave, Opera, Samsung Internet: FCM (some Chrome
 *   channels get the jmt17 name for the same service)
 * - Firefox: Mozilla's push service
 * - Safari (macOS and iOS): Apple, which documents `*.push.apple.com`
 * - Edge on Windows: WNS, with a regional name under `notify.windows.com`
 *
 * One anchored expression on the raw text, not on a parsed URL: web-push reads
 * the address with Node's older `url.parse`, which does not read every text
 * the way `new URL` does. For what passes here the two agree on the host,
 * because it is plain letters, digits, hyphens and dots up to the first slash.
 */
const PUSH_ENDPOINT =
  /^https:\/\/(?:fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|[A-Za-z0-9.-]+\.(?:push\.apple|notify\.windows)\.com)\/[\x21-\x7e]*$/

export function isPushServiceEndpoint(endpoint: string): boolean {
  return PUSH_ENDPOINT.test(endpoint)
}
