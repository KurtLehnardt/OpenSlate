/**
 * Shows the cart page after a send (#478). An address handed to iOS (Linking.openURL) opens the store's own
 * app when it is installed, because the store's sites give their /cart page to those apps (universal links),
 * and that app does not work on every device. So on iPhone and iPad the page is shown in a Safari view inside
 * the app, which loads the website. That view has its own cookies, apart from Safari's: the person signs in to
 * the store there.
 *
 * Only an address on the cart allow-list is shown. While it is up the screensaver is held off, as for Kroger
 * sign-in (auth-session.ts): the view is a system presentation, and touches in it do not reach the app.
 */
import type { PresentationGate } from '../../screensaver/presented'
import { isAllowedCartUrl } from './links'

export function createCartPageOpener(gate: Pick<PresentationGate, 'register' | 'requestPresent'>, show: (url: string) => Promise<unknown>) {
  return async (url: string): Promise<void> => {
    if (!isAllowedCartUrl(url)) throw new Error('not a cart page address')
    const release = gate.register()
    try {
      // If the screensaver is up, it is dismissed first, because iOS refuses to present two things at once.
      await new Promise<void>((resolve) => gate.requestPresent(resolve))
      await show(url)
    } finally {
      release()
    }
  }
}
