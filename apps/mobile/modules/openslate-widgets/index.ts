/**
 * JS side of the file that the Home Screen widgets read (issue #253, docs/specs/widgets.md, section 2.2), iOS only.
 *
 * Only a build with OPENSLATE_WIDGETS=1 has widgets. In any other build, on Android, before iOS 17 and in tests
 * everything here does nothing.
 *
 * It imports no Expo module directly, because the app entry loads it before the startup guard
 * (lib/startup/native-startup.test.ts).
 */

export interface WidgetFileModule {
  /** False when nothing was written: no widgets in this build, too large, or iOS refused. */
  write(text: string): Promise<boolean>
  /** False when the file is still there. */
  clear(): boolean
  reload(kinds: string[]): void
}

/** The number that the widgets accept (target/WidgetReader.swift). */
export const SNAPSHOT_VERSION = 1
/** The largest file that is written and read, in bytes of UTF-8 (ios/WidgetFile.swift, target/WidgetReader.swift). */
export const SNAPSHOT_MAX_BYTES = 64 * 1024
/** The name of the test widget (target/TestWidget.swift). iOS knows a widget by it. */
export const TEST_WIDGET = 'OpenSlateTest'

/** The native module, or null when this build does not contain it (Expo Go, Android, web, tests). */
export function widgetFileModule(): WidgetFileModule | null {
  try {
    return (require('expo') as typeof import('expo')).requireOptionalNativeModule<WidgetFileModule>('OpenSlateWidgetFile')
  } catch {
    return null
  }
}

/**
 * Step W1: writes only when it was written, no data of the family. Called once at the start of the app (index.ts). Never
 * throws or rejects, and logs nothing: without the file the widget asks to open OpenSlate.
 */
export async function writeWidgetTestFile(native: WidgetFileModule | null = widgetFileModule()): Promise<void> {
  if (!native) return
  try {
    const written = await native.write(JSON.stringify({ version: SNAPSHOT_VERSION, builtAt: Math.floor(Date.now() / 1000) }))
    if (written) native.reload([TEST_WIDGET])
  } catch {
    // The widget keeps what it has.
  }
}

/** Erase all data: deletes the file and lets the widgets draw without it. Throws when the file is still there. */
export function deleteWidgetFile(native: WidgetFileModule | null = widgetFileModule()): void {
  if (!native) return
  if (!native.clear()) throw new Error('The file for the widgets could not be deleted.')
  try {
    native.reload([TEST_WIDGET])
  } catch {
    // The file is gone, which is what counts.
  }
}
