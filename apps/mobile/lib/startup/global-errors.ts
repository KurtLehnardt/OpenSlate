import { describeError, mark } from './trace'

type GlobalHandler = (error: unknown, isFatal?: boolean) => void
interface ErrorUtilsLike {
  getGlobalHandler(): GlobalHandler
  setGlobalHandler(handler: GlobalHandler): void
}
interface HermesLike {
  enablePromiseRejectionTracker?: (opts: {
    allRejections: boolean
    onUnhandled: (id: number, error: unknown) => void
    onHandled: (id: number) => void
  }) => void
}

/**
 * Records uncaught JS errors and unhandled promise rejections in the startup
 * trace, then hands errors on to the previous handler unchanged. In a release
 * build both are otherwise invisible: an error thrown while the splash is up
 * leaves the app on the splash with no message.
 */
export function traceGlobalErrors(
  g: { ErrorUtils?: ErrorUtilsLike; HermesInternal?: HermesLike } = globalThis as never,
  dev: boolean = typeof __DEV__ !== 'undefined' && __DEV__
): void {
  const utils = g.ErrorUtils
  if (utils) {
    const previous = utils.getGlobalHandler()
    utils.setGlobalHandler((error, isFatal) => {
      try {
        mark(isFatal ? 'js-error:fatal' : 'js-error', describeError(error))
      } catch {
        // Recording is best effort.
      } finally {
        // React Native's handler always gets the error (red screen in development, report in Release).
        previous(error, isFatal)
      }
    })
  }
  // Release builds only. In development React Native installs its own tracker, which feeds the "Possible unhandled
  // promise rejection" warnings, and Hermes keeps only the last tracker installed: replacing it would hide them.
  if (dev) return
  g.HermesInternal?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id, error) => {
      try {
        mark('unhandled-rejection', describeError(error))
      } catch {
        // Recording is best effort.
      }
    },
    onHandled: () => {},
  })
}
