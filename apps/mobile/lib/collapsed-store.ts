/**
 * The collapsed Tasks sections as a small store with async persistence, kept
 * apart from React so the load race can be tested.
 *
 * Rules:
 * - Toggles apply to memory at once.
 * - Nothing is saved until the stored value has been read: a save made before
 *   that would overwrite the stored set with only what was toggled since
 *   launch. After the read, the stored set and the toggles are merged (a
 *   toggle wins for its own key) and saved once if anything was toggled.
 * - If the read fails, nothing is saved this session (the stored value is
 *   unknown, so overwriting it could lose it); memory still works.
 * - Saves run one at a time, in order.
 */
import { toggleCollapsed } from './tasks-group'

export interface CollapsedStoreOptions {
  load: () => Promise<ReadonlySet<string>>
  save: (keys: ReadonlySet<string>) => Promise<void>
  onError?: (op: 'load' | 'save', err: unknown) => void
}

export interface CollapsedStore {
  get(): ReadonlySet<string>
  subscribe(listener: () => void): () => void
  /** Read the stored set; resolves once merged (and the first save, if any, has been queued). */
  start(): Promise<void>
  toggle(key: string): void
  /** Drop stored keys `keep` rejects; applied after the read when it has not finished. Saves only on a change. */
  prune(keep: (key: string) => boolean): void
  /** Resolves when every queued save has finished. */
  flush(): Promise<void>
}

export function createCollapsedStore(opts: CollapsedStoreOptions): CollapsedStore {
  let current: ReadonlySet<string> = new Set()
  let loaded = false
  let loadFailed = false
  let dirty = false
  const touched = new Map<string, boolean>()
  let pendingKeep: ((key: string) => boolean) | null = null
  let chain: Promise<void> = Promise.resolve()
  const listeners = new Set<() => void>()

  const notify = () => listeners.forEach((l) => l())
  const persist = () => {
    if (!loaded || loadFailed) return
    const snapshot = new Set(current)
    chain = chain
      .then(() => opts.save(snapshot))
      .catch((err) => opts.onError?.('save', err))
  }
  const applyPrune = (keep: (key: string) => boolean) => {
    const kept = new Set([...current].filter(keep))
    if (kept.size === current.size) return
    current = kept
    notify()
    persist()
  }

  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async start() {
      let stored: ReadonlySet<string> = new Set()
      try {
        stored = await opts.load()
      } catch (err) {
        loadFailed = true
        opts.onError?.('load', err)
      }
      const merged = new Set(stored)
      for (const [key, isCollapsed] of touched) {
        merged.delete(key)
        if (isCollapsed) merged.add(key)
      }
      current = merged
      loaded = true
      notify()
      if (dirty) persist()
      if (pendingKeep) {
        const keep = pendingKeep
        pendingKeep = null
        applyPrune(keep)
      }
    },
    toggle(key) {
      current = toggleCollapsed(current, key)
      touched.set(key, current.has(key))
      dirty = true
      notify()
      persist()
    },
    prune(keep) {
      if (!loaded) {
        pendingKeep = keep
        return
      }
      applyPrune(keep)
    },
    flush: () => chain,
  }
}
