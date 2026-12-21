import { formatTrace, traceEntries } from './trace'

/**
 * The text "Copy details" puts on the clipboard: the step startup stopped at,
 * the OS, and the startup trace. The trace holds step names and error
 * messages only, never household data.
 */
export function startupDetails(stuckAt: string, os: string, trace: string = formatTrace(traceEntries())): string {
  return ['OpenSlate startup did not finish.', `Last step: ${stuckAt}`, `OS: ${os}`, '', 'Startup trace:', trace.trimEnd()].join('\n')
}
