import { openDB } from '@/lib/offline-db'

const QUEUE_STORE = 'mutation_queue'
const CONFLICT_STORE = 'conflicts'

export interface QueuedMutation {
  id: string
  actionPath: string
  payload: Record<string, unknown>
  timestamp: number
}

export interface Conflict {
  id: string
  actionPath: string
  payload: Record<string, unknown>
  error: string
  timestamp: number
}

export async function queueMutation(
  actionPath: string,
  payload: Record<string, unknown>
): Promise<void> {
  const db = await openDB()
  const tx = db.transaction(QUEUE_STORE, 'readwrite')
  const store = tx.objectStore(QUEUE_STORE)

  const item: QueuedMutation = {
    id: crypto.randomUUID(),
    actionPath,
    payload,
    timestamp: Date.now(),
  }

  store.add(item)

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      resolve()
    }
    tx.onerror = () => {
      reject(tx.error)
    }
  })
}

export async function getQueueLength(): Promise<number> {
  const db = await openDB()
  const tx = db.transaction(QUEUE_STORE, 'readonly')
  const store = tx.objectStore(QUEUE_STORE)
  const request = store.count()

  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result)
    }
    request.onerror = () => {
      reject(request.error)
    }
  })
}

export async function getAllQueued(): Promise<QueuedMutation[]> {
  const db = await openDB()
  const tx = db.transaction(QUEUE_STORE, 'readonly')
  const store = tx.objectStore(QUEUE_STORE)
  const request = store.getAll()

  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      const items = request.result as QueuedMutation[]
      items.sort((a, b) => a.timestamp - b.timestamp)
      resolve(items)
    }
    request.onerror = () => {
      reject(request.error)
    }
  })
}

async function removeFromQueue(id: string): Promise<void> {
  const db = await openDB()
  const tx = db.transaction(QUEUE_STORE, 'readwrite')
  const store = tx.objectStore(QUEUE_STORE)
  store.delete(id)

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      resolve()
    }
    tx.onerror = () => {
      reject(tx.error)
    }
  })
}

async function addConflict(
  mutation: QueuedMutation,
  error: string
): Promise<void> {
  const db = await openDB()
  const tx = db.transaction(CONFLICT_STORE, 'readwrite')
  const store = tx.objectStore(CONFLICT_STORE)

  const conflict: Conflict = {
    id: mutation.id,
    actionPath: mutation.actionPath,
    payload: mutation.payload,
    error,
    timestamp: Date.now(),
  }

  store.put(conflict)

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      resolve()
    }
    tx.onerror = () => {
      reject(tx.error)
    }
  })
}

export async function getConflicts(): Promise<Conflict[]> {
  const db = await openDB()
  const tx = db.transaction(CONFLICT_STORE, 'readonly')
  const store = tx.objectStore(CONFLICT_STORE)
  const request = store.getAll()

  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result as Conflict[])
    }
    request.onerror = () => {
      reject(request.error)
    }
  })
}

export async function clearConflicts(): Promise<void> {
  const db = await openDB()
  const tx = db.transaction(CONFLICT_STORE, 'readwrite')
  const store = tx.objectStore(CONFLICT_STORE)
  store.clear()

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      resolve()
    }
    tx.onerror = () => {
      reject(tx.error)
    }
  })
}

export async function replayQueue(
  executeAction: (actionPath: string, payload: Record<string, unknown>) => Promise<{ error?: string }>
): Promise<{ replayed: number; conflicts: number }> {
  const queued = await getAllQueued()
  let replayed = 0
  let conflicts = 0

  for (const mutation of queued) {
    try {
      const result = await executeAction(mutation.actionPath, mutation.payload)
      if (result.error) {
        await addConflict(mutation, result.error)
        conflicts++
      } else {
        replayed++
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      await addConflict(mutation, message)
      conflicts++
    }
    await removeFromQueue(mutation.id)
  }

  return { replayed, conflicts }
}
