import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CALENDAR_TRACE_FILE_NAME,
  CALENDAR_TRACE_PREV_FILE_NAME,
  installCalendarTraceFile,
  resetCalendarTraceFileForTests,
  type TraceFile,
} from './calendar-trace-file'
import { CALENDAR_TRACE_FLUSH_MS, calTrace, resetCalendarTraceForTests } from './calendar-trace'

/** A Documents folder in memory: file name to contents. */
function documents(initial: Record<string, string> = {}) {
  const files = new Map(Object.entries(initial))
  const open = (name: string): TraceFile => {
    let at = name
    return {
      get exists() {
        return files.has(at)
      },
      write: (text) => void files.set(at, text),
      delete: () => void files.delete(at),
      move: (destination) => {
        const to = (destination as unknown as { name: string }).name
        files.set(to, files.get(at)!)
        files.delete(at)
        at = to
      },
      name,
    } as TraceFile & { name: string }
  }
  return { files, open }
}

afterEach(() => {
  resetCalendarTraceFileForTests()
  resetCalendarTraceForTests()
  vi.useRealTimers()
})

describe('calendar trace file', () => {
  it("keeps the previous launch's trace as calendar-trace.prev.log and does not overwrite it with an empty one", () => {
    vi.useFakeTimers()
    const docs = documents({ [CALENDAR_TRACE_FILE_NAME]: 'last launch\n', [CALENDAR_TRACE_PREV_FILE_NAME]: 'older\n' })
    installCalendarTraceFile(docs.open)
    expect(docs.files.get(CALENDAR_TRACE_PREV_FILE_NAME)).toBe('last launch\n')
    expect(docs.files.has(CALENDAR_TRACE_FILE_NAME)).toBe(false)
    // Nothing recorded yet: nothing written.
    vi.advanceTimersByTime(5 * CALENDAR_TRACE_FLUSH_MS)
    expect(docs.files.has(CALENDAR_TRACE_FILE_NAME)).toBe(false)
    calTrace('month.tap')
    vi.advanceTimersByTime(CALENDAR_TRACE_FLUSH_MS)
    expect(docs.files.get(CALENDAR_TRACE_FILE_NAME)).toMatch(/ month\.tap\n$/)
    expect(docs.files.get(CALENDAR_TRACE_PREV_FILE_NAME)).toBe('last launch\n')
  })

  it('installs once, and never throws when the file system is missing', () => {
    expect(() =>
      installCalendarTraceFile(() => {
        throw new Error("Cannot find native module 'FileSystem'")
      })
    ).not.toThrow()
    const docs = documents({ [CALENDAR_TRACE_FILE_NAME]: 'x\n' })
    installCalendarTraceFile(docs.open)
    expect(docs.files.get(CALENDAR_TRACE_FILE_NAME)).toBe('x\n')
  })
})
