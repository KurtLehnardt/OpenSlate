import type { SharedItemsModule } from '../../../modules/openslate-share'

/** A name as the extension makes it. `n` is the order. */
export const itemName = (n: number): string => `${String(1_796_000_000_000 + n).padStart(13, '0')}-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** The folder of the shared items, without a native side. ios/SharedItems.swift does the same; its checks are in modules/openslate-share/checks. */
export interface FakeItems {
  module: SharedItemsModule
  items: Map<string, string>
  /** Every call, in order. */
  calls: string[]
  /** What take() gives files to; a journey puts pictures there. */
  onTake: (name: string, folder: string) => void
  available: boolean
  /** The device is locked: nothing can be read. */
  locked: boolean
  /** The disk is full: nothing can be taken. */
  full: boolean
  clears: boolean
  add(n: number, ...parts: unknown[]): string
}

/** In the caches of lib/db/testing/fake-fs.ts, which has no file:// in its addresses. */
export const TAKEN = '/cache/shared-items'

export function fakeItems(): FakeItems {
  const fake: FakeItems = {
    items: new Map(),
    calls: [],
    onTake: () => undefined,
    available: true,
    locked: false,
    full: false,
    clears: true,
    add(n, ...parts) {
      fake.items.set(itemName(n), JSON.stringify({ version: 1, parts }))
      return itemName(n)
    },
    module: {
      available: () => (fake.calls.push('available'), fake.available),
      waiting: async () => (fake.calls.push('waiting'), [...fake.items.keys()].sort()),
      read: async (name) => (fake.calls.push('read'), fake.locked ? null : (fake.items.get(name) ?? null)),
      take(name) {
        fake.calls.push('take')
        if (fake.full || !fake.items.delete(name)) return null
        const folder = `${TAKEN}/${name}/`
        fake.onTake(name, folder)
        return folder
      },
      drop: (name) => void (fake.calls.push('drop'), fake.items.delete(name)),
      clear() {
        fake.calls.push('clear')
        if (fake.clears) fake.items.clear()
        return fake.clears
      },
    },
  }
  return fake
}
