/**
 * JS side of the file that the Home Screen widgets read (issue #253, docs/specs/widgets.md, section 2.2), iOS only.
 *
 * Only a build with OPENSLATE_WIDGETS=1 has widgets. In any other build, on Android, before iOS 17 and in tests
 * `available` is false or there is no module, and nothing of lib/widgets runs.
 */

export interface WidgetFileModule {
  /** Whether this build has widgets and can reach their file. It does not change while the app runs. */
  available(): boolean
  /** The file as it is; null when there is none or iOS does not hand it out. */
  read(): Promise<string | null>
  /** False when nothing was written: no widgets in this build, too large, or iOS refused. */
  write(text: string): Promise<boolean>
  /**
   * False when the file is still there. Where `available` is false, it deletes nothing, and false says that an earlier
   * build with widgets may have left its file (docs/specs/widgets.md, section 2.5).
   */
  clear(): boolean
  reload(kinds: string[]): void
}

/** The number that the widgets accept (target/WidgetReader.swift). */
export const SNAPSHOT_VERSION = 1
/** The largest file that is written and read, in bytes of UTF-8 (ios/WidgetFile.swift, target/WidgetReader.swift). */
export const SNAPSHOT_MAX_BYTES = 64 * 1024
/** The names of "Next event" and "Today" (target/CalendarWidgets.swift). iOS knows a widget by its name. */
export const NEXT_EVENT_WIDGET = 'OpenSlateNextEvent'
export const TODAY_WIDGET = 'OpenSlateToday'
/** The name of "Chores" (target/ChoreWidgets.swift). */
export const CHORES_WIDGET = 'OpenSlateChores'

/** Which widgets draw which part of the file, by the names that iOS knows them by. */
export interface WidgetKinds {
  calendar: string[]
  chores: string[]
  /** Those that show when the file was written. */
  everyWrite: string[]
}
export const WIDGET_KINDS: WidgetKinds = { calendar: [NEXT_EVENT_WIDGET, TODAY_WIDGET], chores: [CHORES_WIDGET], everyWrite: [] }

/** The native module, or null when this build does not contain it (Expo Go, Android, web, tests). */
export function widgetFileModule(): WidgetFileModule | null {
  try {
    return (require('expo') as typeof import('expo')).requireOptionalNativeModule<WidgetFileModule>('OpenSlateWidgetFile')
  } catch {
    return null
  }
}
