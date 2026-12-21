import { setTraceWriter } from './trace'

/** The trace file in the app's Documents folder (readable with devicectl copy from). */
export const TRACE_FILE_NAME = 'startup-trace.log'

/**
 * Sends the startup trace to Documents/startup-trace.log (synchronous writes,
 * so the last milestone is on disk even if the app is killed a moment later).
 * Never throws: when expo-file-system is not available (its native module
 * failed to load, which is one of the failures the trace exists to catch) the
 * trace stays in memory. That is why the module is required here, inside the
 * try, and not imported.
 */
export function installTraceFileWriter(): void {
  try {
    const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system')
    const file = new File(Paths.document, TRACE_FILE_NAME)
    setTraceWriter((text) => {
      file.write(text)
    })
  } catch {
    // No file system (or no Documents folder): keep the trace in memory only.
  }
}
