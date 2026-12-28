import { setCalendarTraceWriter } from './calendar-trace'

/** The trace file in the app's Documents folder (readable with devicectl copy from). */
export const CALENDAR_TRACE_FILE_NAME = 'calendar-trace.log'
/** The previous launch's trace, kept so a crash or a memory kill does not lose it on relaunch. */
export const CALENDAR_TRACE_PREV_FILE_NAME = 'calendar-trace.prev.log'

/** The part of expo-file-system's File this uses (injectable for tests). */
export interface TraceFile {
  readonly exists: boolean
  write(text: string): void
  move(destination: TraceFile): void
  delete(): void
}

let installed = false

/**
 * Sends the calendar trace (lib/calendar-trace.ts) to Documents/calendar-trace.log,
 * after moving the previous launch's file to calendar-trace.prev.log (replacing
 * an older one). Called when the module of the Calendar or the Meals screen loads; the
 * first call counts. Never
 * throws: without expo-file-system the trace stays in memory. The module is
 * required inside the try, as in lib/startup/trace-file.ts, so a missing native
 * module cannot stop the screen from loading.
 */
export function installCalendarTraceFile(open?: (name: string) => TraceFile): void {
  if (installed) return
  installed = true
  try {
    const fileNamed =
      open ??
      ((name: string) => {
        const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system')
        return new File(Paths.document, name) as unknown as TraceFile
      })
    try {
      const last = fileNamed(CALENDAR_TRACE_FILE_NAME)
      if (last.exists) {
        const prev = fileNamed(CALENDAR_TRACE_PREV_FILE_NAME)
        if (prev.exists) prev.delete()
        last.move(prev)
      }
    } catch {
      // Keeping the previous launch's trace is a courtesy; this launch's is still written.
    }
    // A new handle: move() points the old one at the new location.
    const file = fileNamed(CALENDAR_TRACE_FILE_NAME)
    setCalendarTraceWriter((text) => {
      file.write(text)
    })
  } catch {
    // No file system (or no Documents folder): keep the trace in memory only.
  }
}

/** Tests only. */
export function resetCalendarTraceFileForTests(): void {
  installed = false
}
