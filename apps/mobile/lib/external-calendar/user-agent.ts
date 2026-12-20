/** The User-Agent the calendar feed fetch sends: plain, names the app, says why. */
export function buildFeedUserAgent(version: string): string {
  const v = /^[0-9A-Za-z.+_-]{1,32}$/.test(version) ? version : '0'
  return `OpenSlate/${v} (calendar subscription; +https://github.com/KurtLehnardt/OpenSlate)`
}
