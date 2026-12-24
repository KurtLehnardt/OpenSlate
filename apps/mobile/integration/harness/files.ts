/**
 * expo-file-system for the harness: lib/db/testing/fake-fs.ts (in-memory files
 * and directories), kept on globalThis so the files outlive relaunch() the
 * way the app's Documents folder outlives the process.
 */
import * as fakeFsModule from '../../lib/db/testing/fake-fs'

const KEY = Symbol.for('openslate.integration.fs')
type Holder = { [KEY]?: typeof fakeFsModule }

const holder = globalThis as Holder
holder[KEY] ??= fakeFsModule

/** The shared fake: inspect or seed files from a journey. */
export const fakeFs = () => holder[KEY]!.fakeFs
export const fakeExpoFileSystem = () => holder[KEY]!.fakeExpoFileSystem
