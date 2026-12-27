/**
 * Links from outside that expo-router cannot read. It decodes every query value of a link with an app scheme a
 * second time (its fork/extractPathFromURL.js), and decodeURIComponent throws on what is no escape, as in
 * ?day=%25 or ?day=%E0%A4%A. At a cold start nothing catches that. app/+native-intent.ts hands every link
 * through redirectSystemPath before the router reads it.
 */

/** True when the router can read `url`. Web links and bare paths it does not decode that way. */
export function routerCanRead(url: string): boolean {
  if (/^https?:\/\//.test(url)) return true
  try {
    for (const value of new URL(url).searchParams.values()) decodeURIComponent(value)
    return true
  } catch (error) {
    // Not a URL at all (new URL throws a TypeError): the router takes it as it is.
    return !(error instanceof URIError)
  }
}

/**
 * expo-router's redirectSystemPath. A link it can read passes as it is. Any other one is dropped: a start through
 * it is the app's normal start, and a running app stays where it is.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  if (routerCanRead(path)) return path
  return initial ? '/' : ''
}
