import { describe, expect, it } from 'vitest'
import { createCollapsedStore } from './collapsed-store'

function setup(stored: string[], opts: { loadFails?: boolean } = {}) {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const saves: string[][] = []
  const errors: string[] = []
  const store = createCollapsedStore({
    load: async () => {
      await gate
      if (opts.loadFails) throw new Error('read failed')
      return new Set(stored)
    },
    save: async (keys) => {
      saves.push([...keys])
    },
    onError: (op) => errors.push(op),
  })
  return { store, release, saves, errors }
}

describe('collapsed store: the load race', () => {
  it('does not save before the read, then saves the merged set once', async () => {
    const { store, release, saves } = setup(['h1:c:school', 'h1:c:home'])
    const started = store.start()
    // Before the read the screen shows every section open, so a tap collapses.
    store.toggle('h1:c:pets')
    store.toggle('h1:c:home')
    store.toggle('h1:c:home') // and a second tap opens it again: it wins over the stored "collapsed"
    expect(saves).toEqual([])
    expect([...store.get()]).toEqual(['h1:c:pets'])
    release()
    await started
    await store.flush()
    expect(saves).toEqual([['h1:c:school', 'h1:c:pets']])
    expect([...store.get()]).toEqual(['h1:c:school', 'h1:c:pets'])
  })

  it('does not write at all when nothing was toggled', async () => {
    const { store, release, saves } = setup(['h1:c:school'])
    const started = store.start()
    release()
    await started
    await store.flush()
    expect(saves).toEqual([])
    expect([...store.get()]).toEqual(['h1:c:school'])
  })

  it('saves each later toggle in order', async () => {
    const { store, release, saves } = setup([])
    const started = store.start()
    release()
    await started
    store.toggle('h1:a')
    store.toggle('h1:b')
    store.toggle('h1:a')
    await store.flush()
    expect(saves).toEqual([['h1:a'], ['h1:a', 'h1:b'], ['h1:b']])
  })

  it('never overwrites an unreadable stored value', async () => {
    const { store, release, saves, errors } = setup(['h1:c:school'], { loadFails: true })
    const started = store.start()
    store.toggle('h1:c:pets')
    release()
    await started
    store.toggle('h1:c:home')
    await store.flush()
    expect(saves).toEqual([])
    expect(errors).toEqual(['load'])
    expect([...store.get()].sort()).toEqual(['h1:c:home', 'h1:c:pets'])
  })

  it('reports a failed save and keeps going', async () => {
    const errors: string[] = []
    let n = 0
    const store = createCollapsedStore({
      load: async () => new Set<string>(),
      save: async () => {
        if (n++ === 0) throw new Error('disk')
      },
      onError: (op) => errors.push(op),
    })
    await store.start()
    store.toggle('a')
    store.toggle('b')
    await store.flush()
    expect(errors).toEqual(['save'])
    expect(n).toBe(2)
  })
})

describe('collapsed store: pruning', () => {
  it('prunes after the read, saves only when something went, and notifies', async () => {
    const { store, release, saves } = setup(['h1:c:school', 'h1:c:gone', 'h2:c:gone'])
    let notified = 0
    store.subscribe(() => notified++)
    const started = store.start()
    store.prune((k) => k !== 'h1:c:gone') // asked before the read: applied after it
    release()
    await started
    await store.flush()
    expect([...store.get()]).toEqual(['h1:c:school', 'h2:c:gone'])
    expect(saves).toEqual([['h1:c:school', 'h2:c:gone']])
    expect(notified).toBeGreaterThan(0)
    store.prune((k) => k !== 'h1:c:gone') // nothing left to drop
    await store.flush()
    expect(saves).toHaveLength(1)
  })

  it('a key collapsed just now at the cap survives the save', async () => {
    const full = Array.from({ length: 200 }, (_, i) => `h1:k${i}`)
    const { store, release } = setup(full)
    const started = store.start()
    release()
    await started
    store.toggle('h1:c:zoo')
    expect(store.get().has('h1:c:zoo')).toBe(true)
  })
})
