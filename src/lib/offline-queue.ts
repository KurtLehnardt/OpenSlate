import { openDB } from '@/lib/offline-db'

const QUEUE_STORE = 'mutation_queue'
const CONFLICT_STORE = 'conflicts'

/**
 * Map of action identifiers to dynamic imports of server action functions.
 * Only the most critical mutation actions are mapped for offline replay.
 * Cross-session replay (after page reload while offline) only works for mapped actions.
 */
const ACTION_MAP: Record<string, () => Promise<(formData: FormData) => Promise<any>>> = {
  'createEvent': () => import('@/app/(dashboard)/calendar/actions').then(m => m.createEvent),
  'updateEvent': () => import('@/app/(dashboard)/calendar/actions').then(m => m.updateEvent),
  'createTask': () => import('@/app/(dashboard)/tasks/actions').then(m => m.createTask),
  'updateTask': () => import('@/app/(dashboard)/tasks/actions').then(m => m.updateTask),
  'addItem': () => import('@/app/(dashboard)/lists/actions').then(m => m.addItem),
  'createList': () => import('@/app/(dashboard)/lists/actions').then(m => m.createList),
  'upsertMeal': () => import('@/app/(dashboard)/meals/actions').then(m => m.upsertMeal),
}

export interface QueuedMutation {
  id: string
  actionId: string
  payload: Record<string, string>
  timestamp: number
}

export interface Conflict {
  id: string
  actionId: string
  payload: Record<string, string>
  error: string
  timestamp: number
}

export async function queueMutation(
  actionId: string,
  payload: Record<string, string>
): Promise<void> {
  const db = await openDB()
  const tx = db.transaction(QUEUE_STORE, 'readwrite')
  const store = tx.objectStore(QUEUE_STORE)

  const item: QueuedMutation = {
    id: crypto.randomUUID(),
    actionId,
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
    actionId: mutation.actionId,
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

function reconstructFormData(payload: Record<string, string>): FormData {
  const formData = new FormData()
  for (const [key, value] of Object.entries(payload)) {
    formData.append(key, value)
  }
  return formData
}

export async function replayQueue(): Promise<{ replayed: number; conflicts: number }> {
  const queued = await getAllQueued()
  let replayed = 0
  let conflicts = 0

  for (const mutation of queued) {
    try {
      const actionLoader = ACTION_MAP[mutation.actionId]
      if (!actionLoader) {
        await addConflict(mutation, `Unknown action: ${mutation.actionId}`)
        conflicts++
        await removeFromQueue(mutation.id)
        continue
      }

      const actionFn = await actionLoader()
      const formData = reconstructFormData(mutation.payload)
      const result = await actionFn(formData)

      if (result && typeof result === 'object' && 'error' in result && result.error) {
        await addConflict(mutation, String(result.error))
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
