import { Linking } from 'react-native'
import { logError } from '../../lib/logger'

/** Opens an address in the browser. A refusal (no browser, a blocked address) is logged, never thrown into the screen. */
export function openLink(url: string): void {
  Linking.openURL(url).catch((err: unknown) => logError('weather', err, { op: 'open_link' }))
}
