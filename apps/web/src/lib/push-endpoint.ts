/**
 * The push services browsers register with. A subscription's endpoint is
 * always an https address at one of them:
 * - Chrome, Edge on Android, Brave, Opera, Samsung Internet: FCM (some Chrome
 *   channels get the jmt17 name for the same service)
 * - Firefox: Mozilla's push service
 * - Safari (macOS and iOS): Apple, which documents `*.push.apple.com`
 * - Edge on Windows: WNS, with a regional name under `notify.windows.com`
 */
const PUSH_HOSTS: ReadonlySet<string> = new Set([
  'fcm.googleapis.com',
  'jmt17.google.com',
  'updates.push.services.mozilla.com',
])
const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.notify.windows.com']

export function isPushServiceEndpoint(endpoint: string): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    (PUSH_HOSTS.has(url.hostname) || PUSH_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix)))
  )
}
