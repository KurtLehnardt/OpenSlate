import { useSyncExternalStore } from 'react'
import { ALL_TABLES, subscribe as subscribeBus } from '../lib/db/bus'
import { getDb } from '../lib/db/client'
import { readFileShareStates, type FileShareState, type SharedFileKind } from '../lib/picture-elsewhere'
import { householdSyncFlags } from '../components/sync/syncStore'
import { useHouseholdSyncFlags } from './useHouseholdSyncFlags'

/**
 * Photos and pictures this device does not have yet while household sharing is on
 * (docs/specs/household-sync.md section 9, phase 5): which placeholder each shows
 * ("Downloading", "Not shared yet", "Too large to share"), from one shared read of the
 * device-only sync_files table, read again when the media, rewards or recipes table
 * changes (the sync engine reports a downloaded file that way). Only tiles whose file
 * is missing while sharing is on subscribe, so with sharing off (or a build without
 * it) nothing is ever read and a missing file looks as it always did.
 */
interface Snapshot {
  /** Changes on every read: a tile resolves its file again (it may have arrived). */
  version: number
  states: ReadonlyMap<string, FileShareState>
}

const IDLE: Snapshot = { version: 0, states: new Map() }
const FILE_TABLES: ReadonlySet<string> = new Set(['media', 'rewards', 'recipes', ALL_TABLES])

let snapshot: Snapshot = IDLE
const listeners = new Set<() => void>()
let stopWatching: (() => void) | null = null
let reading = false
let readAgain = false

async function read(): Promise<void> {
  if (reading) {
    readAgain = true
    return
  }
  reading = true
  try {
    do {
      readAgain = false
      const states = householdSyncFlags.get().enabled ? await readFileShareStates(await getDb()) : new Map<string, FileShareState>()
      snapshot = { version: snapshot.version + 1, states }
      for (const fn of [...listeners]) fn()
    } while (readAgain)
  } catch {
    // Keep the last answer; the next change reads again.
  } finally {
    reading = false
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  if (!stopWatching) {
    const offBus = subscribeBus((table) => {
      if (FILE_TABLES.has(table)) void read()
    })
    const offFlags = householdSyncFlags.subscribe(() => void read())
    stopWatching = () => {
      offBus()
      offFlags()
    }
    void read()
  }
  return () => {
    listeners.delete(fn)
    if (listeners.size === 0 && stopWatching) {
      stopWatching()
      stopWatching = null
    }
  }
}

const idle = () => () => undefined
const idleSnapshot = () => IDLE
const currentSnapshot = () => snapshot

/**
 * The placeholder state of a file this device does not have (`here` false) while
 * sharing is on, or null; `version` changes whenever the files may have changed, so
 * the caller resolves its file again.
 */
export function useSharedFile(kind: SharedFileKind, name: string | null | undefined, here: boolean): { state: FileShareState | null; version: number } {
  const sharingOn = useHouseholdSyncFlags().enabled
  const active = sharingOn && typeof name === 'string' && name !== '' && !here
  const snap = useSyncExternalStore(active ? subscribe : idle, active ? currentSnapshot : idleSnapshot, idleSnapshot)
  if (!active) return { state: null, version: snap.version }
  return { state: snap.states.get(`${kind}:${name}`) ?? 'not_shared', version: snap.version }
}

/** Back to nothing read (tests). */
export function resetSharedFilesForTests(): void {
  stopWatching?.()
  stopWatching = null
  listeners.clear()
  snapshot = IDLE
  reading = false
  readAgain = false
}
