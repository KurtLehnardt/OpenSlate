import { supabase } from './supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';

const QUEUE_KEY = '@skylite/offline-queue';

export interface QueuedMutation {
  id: string;
  table: string;
  operation: 'insert' | 'update' | 'delete' | 'upsert';
  data: Record<string, unknown>;
  match?: Record<string, unknown>;
  createdAt: string;
}

async function getQueue(): Promise<QueuedMutation[]> {
  const raw = await AsyncStorage.getItem(QUEUE_KEY);
  return raw ? JSON.parse(raw) : [];
}

async function saveQueue(queue: QueuedMutation[]): Promise<void> {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

export async function queueMutation(mutation: Omit<QueuedMutation, 'id' | 'createdAt'>): Promise<void> {
  const entry: QueuedMutation = {
    ...mutation,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    createdAt: new Date().toISOString(),
  };

  // Try to execute immediately
  try {
    await executeMutation(entry);
    return;
  } catch {
    // Network error — queue for later
    const queue = await getQueue();
    queue.push(entry);
    await saveQueue(queue);
  }
}

async function executeMutation(mutation: QueuedMutation): Promise<void> {
  const { table, operation, data, match } = mutation;

  let query;
  switch (operation) {
    case 'insert':
      query = supabase.from(table).insert(data as never);
      break;
    case 'update':
      query = supabase.from(table).update(data as never).match(match ?? {});
      break;
    case 'delete':
      query = supabase.from(table).delete().match(match ?? {});
      break;
    case 'upsert':
      query = supabase.from(table).upsert(data as never);
      break;
  }

  const { error } = await query;
  if (error) throw error;
}

export async function flushQueue(): Promise<{ succeeded: number; failed: number }> {
  const queue = await getQueue();
  if (queue.length === 0) return { succeeded: 0, failed: 0 };

  const remaining: QueuedMutation[] = [];
  let succeeded = 0;

  for (const mutation of queue) {
    try {
      await executeMutation(mutation);
      succeeded++;
    } catch {
      remaining.push(mutation);
    }
  }

  await saveQueue(remaining);
  return { succeeded, failed: remaining.length };
}

export async function getQueueLength(): Promise<number> {
  const queue = await getQueue();
  return queue.length;
}
