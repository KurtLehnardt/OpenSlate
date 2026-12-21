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
export function traceGlobalErrors(g: { ErrorUtils?: ErrorUtilsLike; HermesInternal?: HermesLike } = globalThis as never): void {
  const utils = g.ErrorUtils
  if (utils) {
    const previous = utils.getGlobalHandler()
    utils.setGlobalHandler((error, isFatal) => {
      mark(isFatal ? 'js-error:fatal' : 'js-error', describeError(error))
      previous(error, isFatal)
    })
  }
  // Release builds do not track unhandled rejections; this only records them.
  g.HermesInternal?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id, error) => mark('unhandled-rejection', describeError(error)),
    onHandled: () => {},
  })
}
