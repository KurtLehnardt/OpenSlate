/** The native side of the widgets' file for tests (modules/openslate-widgets/ios/WidgetFile.swift), in memory. */
import type { WidgetFileModule } from '../../../modules/openslate-widgets'
import type { Snapshot } from '../snapshot'

export interface FakeFile extends WidgetFileModule {
  text: string | null
  writes: number
  /** The widgets that were drawn again, one entry for each time. */
  reloads: string[][]
  /** iOS does not write, or does not delete. */
  refuses: 'write' | 'clear' | null
  /** The next write waits until what this returns is called. */
  hold(): () => void
  snapshot(): Snapshot
}

export function fakeFile(available = true): FakeFile {
  let held: Promise<void> | null = null
  const file: FakeFile = {
    text: null,
    writes: 0,
    reloads: [],
    refuses: null,
    available: () => available,
    read: async () => file.text,
    async write(text) {
      const wait = held
      held = null
      await wait
      if (file.refuses === 'write') return false
      file.text = text
      file.writes++
      return true
    },
    clear() {
      if (file.refuses === 'clear') return false
      file.text = null
      return true
    },
    reload: (kinds) => void file.reloads.push(kinds),
    hold() {
      let letGo = () => {}
      held = new Promise((resolve) => (letGo = resolve))
      return () => letGo()
    },
    snapshot: () => JSON.parse(file.text!) as Snapshot,
  }
  return file
}
