import { afterEach, describe, expect, it } from 'vitest'
import { describeError, formatTrace, lastMark, mark, markError, onMark, resetTraceForTests, setTraceWriter, traceEntries } from './trace'
import { startupDetails } from './details'

afterEach(() => resetTraceForTests())

describe('startup trace', () => {
  it('records milestones in order and rewrites the whole trace on every mark', () => {
    const writes: string[] = []
    setTraceWriter((t) => writes.push(t))
    mark('bundle-start')
    mark('db:open')
    expect(traceEntries().map((e) => e.step)).toEqual(['bundle-start', 'db:open'])
    expect(lastMark()).toBe('db:open')
    expect(writes.at(-1)).toMatch(/^\+\d+ms bundle-start\n\+\d+ms db:open\n$/)
  })

  it('writes what was recorded before the writer was installed', () => {
    mark('early')
    const writes: string[] = []
    setTraceWriter((t) => writes.push(t))
    expect(writes).toHaveLength(1)
    expect(writes[0]).toContain('early')
  })

  it('records an error as its class and message on one line, without the stack', () => {
    markError('router-entry', new Error("Cannot find native module 'FileSystem'\n    at requireNativeModule"))
    const [entry] = traceEntries()
    expect(entry.step).toBe('router-entry:error')
    expect(entry.detail).toBe("Error: Cannot find native module 'FileSystem' at requireNativeModule")
    expect(describeError('plain')).toBe('plain')
  })

  it('keeps working in memory when the file write throws', () => {
    setTraceWriter(() => {
      throw new Error('disk full')
    })
    expect(() => mark('a')).not.toThrow()
    expect(() => mark('b')).not.toThrow()
    expect(traceEntries().map((e) => e.step)).toEqual(['a', 'b'])
  })

  it('bounds the number of entries and the detail length', () => {
    for (let i = 0; i < 250; i++) mark(`step-${i}`, 'x'.repeat(1000))
    const list = traceEntries()
    expect(list).toHaveLength(200)
    expect(list[0].step).toBe('step-50')
    expect(list[0].detail!.length).toBeLessThanOrEqual(300)
  })

  it('formats the "Copy details" text with the stuck step, the OS and the trace', () => {
    mark('db:open')
    const text = startupDetails('db:open', 'ios 17.7', formatTrace())
    expect(text).toContain('Last step: db:open')
    expect(text).toContain('OS: ios 17.7')
    expect(text).toMatch(/Startup trace:\n\+\d+ms db:open$/)
  })

  it('tells mark listeners about each step, and a throwing listener changes nothing', () => {
    const seen: string[] = []
    onMark(() => {
      throw new Error('listener')
    })
    const stop = onMark((step) => seen.push(step))
    expect(() => mark('a')).not.toThrow()
    stop()
    mark('b')
    expect(seen).toEqual(['a'])
    expect(traceEntries().map((e) => e.step)).toEqual(['a', 'b'])
  })

  it('stops writing the file once the writer is removed (after the first screen), keeping later steps in memory', () => {
    const writes: string[] = []
    setTraceWriter((t) => writes.push(t))
    mark('first-screen')
    setTraceWriter(null)
    mark('js-error', 'Error: later')
    expect(writes.at(-1)).not.toContain('later')
    expect(traceEntries().at(-1)?.step).toBe('js-error')
  })
})
