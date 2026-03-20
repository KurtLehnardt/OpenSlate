import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from './supabase'

const QUEUE_KEY = '@skylite/mutation_queue'

export interface QueuedMutation {
  id: string
  table: string
  operation: 'insert' | 'update' | 'upsert' | 'delete'
  payload: Record<string, unknown>
  filter?: Record<string, unknown>
  timestamp: number
}

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

async function getQueue(): Promise<QueuedMutation[]> {
  const raw = await AsyncStorage.getItem(QUEUE_KEY)
  return raw ? JSON.parse(raw) : []
}

async function saveQueue(queue: QueuedMutation[]): Promise<void> {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue))
}

export async function queueMutation(
  table: string,
  operation: 'insert' | 'update' | 'upsert' | 'delete',
  payload: Record<string, unknown>,
  filter?: Record<string, unknown>
): Promise<void> {
  const queue = await getQueue()
  queue.push({
    id: generateId(),
    table,
    operation,
    payload,
    filter,
    timestamp: Date.now(),
  })
  await saveQueue(queue)
}

export async function getQueueLength(): Promise<number> {
  const queue = await getQueue()
  return queue.length
}

export async function replayQueue(): Promise<{ replayed: number; failed: number }> {
  const queue = await getQueue()
  let replayed = 0
  let failed = 0
  const remaining: QueuedMutation[] = []

  for (const mutation of queue) {
    try {
      let query = supabase.from(mutation.table) as any

      if (mutation.operation === 'insert') {
        query = query.insert(mutation.payload)
      } else if (mutation.operation === 'upsert') {
        query = query.upsert(mutation.payload)
      } else if (mutation.operation === 'update') {
        query = query.update(mutation.payload)
        if (mutation.filter) {
          for (const [key, value] of Object.entries(mutation.filter)) {
            query = query.eq(key, value)
          }
        }
      } else if (mutation.operation === 'delete') {
        query = query.delete()
        if (mutation.filter) {
          for (const [key, value] of Object.entries(mutation.filter)) {
            query = query.eq(key, value)
          }
        }
      }

      const { error } = await query
      if (error) throw error
      replayed++
    } catch {
      failed++
      remaining.push(mutation)
    }
  }

  await saveQueue(remaining)
  return { replayed, failed }
}
