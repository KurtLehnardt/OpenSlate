import { afterEach, describe, expect, it, vi } from 'vitest'
import { ALL_TABLES, createBus, emit, emitAll, subscribe } from './bus'

const nextTick = () => new Promise<void>((r) => setTimeout(r, 0))

afterEach(() => {
  vi.useRealTimers()
})

describe('db bus', () => {
  it('coalesces emits within one tick, each table once', async () => {
    const bus = createBus()
    const seen: string[] = []
    bus.subscribe((t) => seen.push(t))
    bus.emit('tasks')
    bus.emit('task_completions')
    bus.emit('tasks')
    expect(seen).toEqual([]) // not synchronous
    await nextTick()
    expect(seen).toEqual(['tasks', 'task_completions'])
  })

  it('delivers emits from separate ticks separately', async () => {
    const bus = createBus()
    const seen: string[] = []
    bus.subscribe((t) => seen.push(t))
    bus.emit('lists')
    await nextTick()
    bus.emit('lists')
    await nextTick()
    expect(seen).toEqual(['lists', 'lists'])
  })

  it('coalesces across awaited microtasks in the same tick', async () => {
    const bus = createBus()
    const seen: string[] = []
    bus.subscribe((t) => seen.push(t))
    bus.emit('events')
    await Promise.resolve()
    bus.emit('members')
    await nextTick()
    expect(seen).toEqual(['events', 'members'])
  })

  it('emitAll delivers only ALL_TABLES and subsumes specific tables', async () => {
    const bus = createBus()
    const seen: string[] = []
    bus.subscribe((t) => seen.push(t))
    bus.emit('tasks')
    bus.emitAll()
    bus.emit('lists')
    await nextTick()
    expect(seen).toEqual([ALL_TABLES])
  })

  it('unsubscribe stops delivery; other subscribers still run', async () => {
    const bus = createBus()
    const a: string[] = []
    const b: string[] = []
    const offA = bus.subscribe((t) => a.push(t))
    bus.subscribe((t) => b.push(t))
    offA()
    bus.emit('meals')
    await nextTick()
    expect(a).toEqual([])
    expect(b).toEqual(['meals'])
  })

  it('isolates a throwing subscriber', async () => {
    const onError = vi.fn()
    const bus = createBus({ onError })
    const seen: string[] = []
    bus.subscribe(() => {
      throw new Error('bad')
    })
    bus.subscribe((t) => seen.push(t))
    bus.emit('rewards')
    await nextTick()
    expect(seen).toEqual(['rewards'])
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('schedules exactly one flush per tick', () => {
    const schedule = vi.fn()
    const bus = createBus({ schedule })
    bus.emit('a')
    bus.emit('b')
    bus.emitAll()
    expect(schedule).toHaveBeenCalledTimes(1)
  })

  it('module-level emit/emitAll/subscribe share one bus', async () => {
    const seen: string[] = []
    const off = subscribe((t) => seen.push(t))
    emit('kv')
    await nextTick()
    emitAll()
    await nextTick()
    off()
    emit('kv')
    await nextTick()
    expect(seen).toEqual(['kv', ALL_TABLES])
  })
})
