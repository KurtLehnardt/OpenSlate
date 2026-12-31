/**
 * The app's writer of the widgets' file (docs/specs/widgets.md, section 4.1). Without React, because an app that iOS starts
 * in the background for a command has no screen.
 *
 * WITHOUT WIDGETS THERE IS NO WRITER. The native module is asked once whether this build has them (OPENSLATE_WIDGETS=1).
 * After a no, whoever asks for the writer gets null and does nothing: no read of the database or of a calendar, no timer,
 * no subscription. What reads the household is not even loaded.
 */
import { widgetFileModule, WIDGET_KINDS, type WidgetFileModule } from '../../modules/openslate-widgets'
import { currentBackupJob } from '../backup/busy'
import { calTrace } from '../calendar-trace'
import type { WidgetFileErased } from '../db/backup'
import { logWarn } from '../logger'
import { createWidgetWriter, type WidgetWriter } from './writer'

let loaded: typeof import('./load') | null = null
const load = async () => (loaded ??= await import('./load'))

/** The class of an error and never its message, which can quote a title. */
export const errorName = (err: unknown): string => (err instanceof Error ? err.name : typeof err)

function make(native: WidgetFileModule | null): WidgetWriter | null {
  try {
    if (!native?.available()) return null
  } catch {
    return null
  }
  return createWidgetWriter({
    native,
    kinds: WIDGET_KINDS,
    load: async (now, options) => (await load()).loadSnapshotInput(now, options),
    busy: () => currentBackupJob() !== null,
    // Documents/calendar-trace.log: how long a build takes on the wall iPad. Numbers only.
    built: (info) => calTrace('widgets', info),
    failed: (step, err) => logWarn('widgets', 'file not written', { step, error: errorName(err) }),
  })
}

let writer: WidgetWriter | null | undefined

/** Null in a build without widgets. The answer does not change while the app runs. */
export function widgetWriter(): WidgetWriter | null {
  if (writer === undefined) writer = make(widgetFileModule())
  return writer
}

/** Empties what the writer remembers of the external calendars. It is family data (./calendar-memory.ts). */
export const forgetWidgetCalendars = (): void => loaded?.forgetCalendars()

/** Whether a setting that the file depends on has changed since the household was read for it. */
export const widgetSettingsChanged = async (): Promise<boolean> => (await load()).settingsChanged()

/** Erase all data: deletes the file, and says what the person has to know. Never rejects. */
export async function eraseWidgetFile(): Promise<WidgetFileErased> {
  const made = widgetWriter()
  forgetWidgetCalendars()
  try {
    if (made) {
      await made.erase()
      return 'gone'
    }
    // Nothing is deleted here. False: an earlier build with widgets wrote a file that this one cannot reach (section 2.5).
    return widgetFileModule()?.clear() === false ? 'unreachable' : 'gone'
  } catch (err) {
    logWarn('widgets', 'file not deleted', { error: errorName(err) })
    return made ? 'left' : 'unreachable'
  }
}
