import { afterEach, describe, expect, it, vi } from 'vitest'
import { traceGlobalErrors } from './global-errors'
import { resetTraceForTests, traceEntries } from './trace'

afterEach(() => resetTraceForTests())

describe('traceGlobalErrors', () => {
  it('records an uncaught error and still hands it to the previous handler', () => {
    const previous = vi.fn()
    let handler: (e: unknown, fatal?: boolean) => void = previous
    const ErrorUtils = { getGlobalHandler: () => handler, setGlobalHandler: (h: typeof handler) => (handler = h) }
    traceGlobalErrors({ ErrorUtils })
    const err = new Error('boom')
    handler(err, true)
    expect(previous).toHaveBeenCalledWith(err, true)
    expect(traceEntries().at(-1)).toMatchObject({ step: 'js-error:fatal', detail: 'Error: boom' })
  })

  it('records unhandled promise rejections when Hermes can track them', () => {
    let onUnhandled: ((id: number, e: unknown) => void) | undefined
    traceGlobalErrors({
      HermesInternal: {
        enablePromiseRejectionTracker: (opts) => {
          onUnhandled = opts.onUnhandled
        },
      },
    })
    onUnhandled!(1, new TypeError('nope'))
    expect(traceEntries().at(-1)).toMatchObject({ step: 'unhandled-rejection', detail: 'TypeError: nope' })
  })

  it('does nothing without ErrorUtils or Hermes (tests, web)', () => {
    expect(() => traceGlobalErrors({})).not.toThrow()
  })
})
