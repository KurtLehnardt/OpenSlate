/** The User-Agent the recipe import sends: plain, names the app, says why. */
export function buildUserAgent(version: string): string {
  const v = /^[0-9A-Za-z.+_-]{1,32}$/.test(version) ? version : '0'
  return `OpenSlate/${v} (recipe import; +https://github.com/KurtLehnardt/OpenSlate)`
}
