import { setCalendarTraceWriter } from './calendar-trace'

/** The trace file in the app's Documents folder (readable with devicectl copy from). */
export const CALENDAR_TRACE_FILE_NAME = 'calendar-trace.log'

let installed = false

/**
 * Sends the calendar trace (lib/calendar-trace.ts) to Documents/calendar-trace.log.
 * Called once, when the Calendar screen's module loads. Never throws: without
 * expo-file-system the trace stays in memory. The module is required inside the
 * try, as in lib/startup/trace-file.ts, so a missing native module cannot stop
 * the screen from loading.
 */
export function installCalendarTraceFile(): void {
  if (installed) return
  installed = true
  try {
    const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system')
    const file = new File(Paths.document, CALENDAR_TRACE_FILE_NAME)
    setCalendarTraceWriter((text) => {
      file.write(text)
    })
  } catch {
    // No file system (or no Documents folder): keep the trace in memory only.
  }
}
