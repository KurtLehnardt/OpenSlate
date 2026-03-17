import { openDB } from '@/lib/offline-db'

export type OfflineStoreName = 'events' | 'tasks' | 'list_items'

export async function saveToOfflineStore(
  storeName: OfflineStoreName,
  data: Array<{ id: string; [key: string]: unknown }>
): Promise<void> {
  const db = await openDB()
  const tx = db.transaction(storeName, 'readwrite')
  const store = tx.objectStore(storeName)

  for (const item of data) {
    store.put(item)
  }

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function getFromOfflineStore(
  storeName: OfflineStoreName
): Promise<Array<{ id: string; [key: string]: unknown }>> {
  const db = await openDB()
  const tx = db.transaction(storeName, 'readonly')
  const store = tx.objectStore(storeName)
  const request = store.getAll()

  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function clearOfflineStore(storeName: OfflineStoreName): Promise<void> {
  const db = await openDB()
  const tx = db.transaction(storeName, 'readwrite')
  const store = tx.objectStore(storeName)
  store.clear()

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}
