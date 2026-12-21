import { afterEach, describe, expect, it, vi } from 'vitest'
import { traceGlobalErrors } from './global-errors'
import { resetTraceForTests, traceEntries } from './trace'

afterEach(() => resetTraceForTests())

type Handler = (e: unknown, fatal?: boolean) => void

function errorUtils(previous: Handler) {
  let handler: Handler = previous
  return {
    ErrorUtils: { getGlobalHandler: () => handler, setGlobalHandler: (h: Handler) => (handler = h) },
    raise: (e: unknown, fatal?: boolean) => handler(e, fatal),
  }
}

describe('traceGlobalErrors', () => {
  it('records an uncaught error and still hands it to the previous handler', () => {
    const previous = vi.fn()
    const { ErrorUtils, raise } = errorUtils(previous)
    traceGlobalErrors({ ErrorUtils }, false)
    const err = new Error('boom')
    raise(err, true)
    expect(previous).toHaveBeenCalledWith(err, true)
    expect(traceEntries().at(-1)).toMatchObject({ step: 'js-error:fatal', detail: 'Error: boom' })
  })

  it('hands on an error that cannot even be printed', () => {
    const previous = vi.fn()
    const { ErrorUtils, raise } = errorUtils(previous)
    traceGlobalErrors({ ErrorUtils }, false)
    const unprintable = Object.create(null)
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    raise(unprintable, true)
    raise(proxy, false)
    expect(previous).toHaveBeenCalledTimes(2)
    // Compared by identity: a matcher would touch the revoked proxy and throw.
    expect(previous.mock.calls[0][0] === unprintable && previous.mock.calls[0][1] === true).toBe(true)
    expect(previous.mock.calls[1][0] === proxy && previous.mock.calls[1][1] === false).toBe(true)
    expect(traceEntries().map((e) => e.detail)).toEqual(['(error that cannot be printed)', '(error that cannot be printed)'])
  })

  it('records unhandled promise rejections in a release build', () => {
    let onUnhandled: ((id: number, e: unknown) => void) | undefined
    traceGlobalErrors(
      {
        HermesInternal: {
          enablePromiseRejectionTracker: (opts) => {
            onUnhandled = opts.onUnhandled
          },
        },
      },
      false
    )
    onUnhandled!(1, new TypeError('nope'))
    expect(traceEntries().at(-1)).toMatchObject({ step: 'unhandled-rejection', detail: 'TypeError: nope' })
    expect(() => onUnhandled!(2, Object.create(null))).not.toThrow()
  })

  it("leaves React Native's own rejection tracker in place in development (its LogBox warnings)", () => {
    const enablePromiseRejectionTracker = vi.fn()
    const previous = vi.fn()
    const { ErrorUtils, raise } = errorUtils(previous)
    traceGlobalErrors({ ErrorUtils, HermesInternal: { enablePromiseRejectionTracker } }, true)
    expect(enablePromiseRejectionTracker).not.toHaveBeenCalled()
    // Uncaught errors are still recorded in development.
    raise(new Error('dev'), false)
    expect(previous).toHaveBeenCalledTimes(1)
    expect(traceEntries().at(-1)).toMatchObject({ step: 'js-error' })
  })

  it('does nothing without ErrorUtils or Hermes (tests, web)', () => {
    expect(() => traceGlobalErrors({}, false)).not.toThrow()
  })
})
