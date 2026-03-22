import { describe, it, expect } from 'vitest'

/**
 * These tests verify the optimization patterns used across the app:
 * - Promise.all for concurrent DB queries
 * - Single-query + client grouping instead of N+1
 */
describe('Query parallelization pattern', () => {
  it('Promise.all runs queries concurrently, not sequentially', async () => {
    const callOrder: string[] = []
    const delay = (ms: number, label: string) =>
      new Promise<string>((resolve) => {
        callOrder.push(`start:${label}`)
        setTimeout(() => {
          callOrder.push(`end:${label}`)
          resolve(label)
        }, ms)
      })

    // Sequential pattern (old) - takes ~200ms
    const seqStart = Date.now()
    await delay(100, 'a')
    await delay(100, 'b')
    const seqTime = Date.now() - seqStart

    callOrder.length = 0

    // Parallel pattern (new) - takes ~100ms
    const parStart = Date.now()
    const [resultA, resultB] = await Promise.all([
      delay(100, 'a'),
      delay(100, 'b'),
    ])
    const parTime = Date.now() - parStart

    expect(resultA).toBe('a')
    expect(resultB).toBe('b')
    // Parallel should be significantly faster
    expect(parTime).toBeLessThan(seqTime)
    // Both should start before either finishes
    expect(callOrder[0]).toBe('start:a')
    expect(callOrder[1]).toBe('start:b')
  })

  it('Promise.all propagates the first rejection', async () => {
    const failingPromise = Promise.reject(new Error('db error'))
    const successPromise = Promise.resolve({ data: [] })

    await expect(
      Promise.all([failingPromise, successPromise])
    ).rejects.toThrow('db error')
  })
})

describe('N+1 query elimination pattern (lists)', () => {
  it('single query + client-side grouping replaces per-item queries', () => {
    // Simulate fetching all items in one query then grouping by list_id
    const allItems = [
      { id: '1', list_id: 'list-a', checked: false },
      { id: '2', list_id: 'list-a', checked: true },
      { id: '3', list_id: 'list-b', checked: false },
      { id: '4', list_id: 'list-b', checked: true },
      { id: '5', list_id: 'list-b', checked: true },
    ]

    const itemsByList = new Map<string, typeof allItems>()
    for (const item of allItems) {
      const existing = itemsByList.get(item.list_id) ?? []
      existing.push(item)
      itemsByList.set(item.list_id, existing)
    }

    const lists = ['list-a', 'list-b'].map((id) => {
      const items = itemsByList.get(id) ?? []
      return {
        id,
        item_count: items.length,
        checked_count: items.filter((i) => i.checked).length,
      }
    })

    expect(lists[0]).toEqual({ id: 'list-a', item_count: 2, checked_count: 1 })
    expect(lists[1]).toEqual({ id: 'list-b', item_count: 3, checked_count: 2 })
  })
})
