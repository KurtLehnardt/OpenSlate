import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SharedKind } from './item'
import { fakeItems, itemName, TAKEN, type FakeItems } from './testing/fake-items'

const app = vi.hoisted(() => ({ module: null as unknown, warnings: [] as unknown[][] }))
vi.mock('../../modules/openslate-share', async (original) => ({ ...(await original<object>()), sharedItemsModule: () => app.module }))
vi.mock('../logger', () => ({ logWarn: (...args: unknown[]) => void app.warnings.push(args) }))

let fake: FakeItems
let inbox: typeof import('./inbox')
const text = (value: string) => ({ kind: 'text', text: value })
const take = (id: unknown, ...kinds: SharedKind[]) => inbox.takeSharedItem(id, kinds)

beforeEach(async () => {
  fake = fakeItems()
  app.module = fake.module
  app.warnings = []
  vi.resetModules()
  inbox = await import('./inbox')
})

describe('the inbox of a build without the extension', () => {
  it.each([
    ['no module', () => (app.module = null)],
    ['a module that reaches no folder', () => (fake.available = false)],
    ['a module that fails', () => (app.module = { available: () => { throw new Error('x') } })],
  ])('%s: there is none, and it is asked once', async (_, set) => {
    set()
    for (let i = 0; i < 3; i++) expect(inbox.sharedItems()).toBeNull()
    expect(await inbox.nextSharedItem()).toBeNull()
    expect(await inbox.countSharedItems()).toBe(0)
    expect(take(itemName(1), 'text')).toBeNull()
    expect(fake.calls.filter((call) => call !== 'available')).toEqual([])
    expect(fake.calls.length).toBeLessThanOrEqual(1)
  })
})

describe('the inbox', () => {
  it('offers the oldest and leaves it where it is until a screen takes it, once', async () => {
    fake.add(2, text('Second'))
    fake.add(1, text('First'))
    expect(await inbox.nextSharedItem()).toEqual({ id: itemName(1), content: text('First') })
    // The app could end here: a start offers the same one again.
    expect(fake.items.size).toBe(2)
    expect(await inbox.nextSharedItem()).toMatchObject({ id: itemName(1) })

    expect(take(itemName(1), 'text')).toEqual(text('First'))
    expect(take(itemName(1), 'text')).toBeNull()
    expect([...fake.items.keys()]).toEqual([itemName(2)])
    expect(await inbox.nextSharedItem()).toMatchObject({ id: itemName(2) })
  })

  it('gives the pictures as files of the folder that was taken', async () => {
    fake.add(1, { kind: 'file', type: 'image/jpeg' }, { kind: 'file', type: 'image/jpeg' })
    await inbox.nextSharedItem()
    expect(take(itemName(1), 'pictures')).toEqual({ kind: 'pictures', files: [`${TAKEN}/${itemName(1)}/1.jpg`, `${TAKEN}/${itemName(1)}/2.jpg`] })
  })

  it('gives a PDF and a calendar file with their address, and a calendar that came as text as it is', async () => {
    fake.add(1, { kind: 'file', type: 'application/pdf' }, text('Beside it'))
    fake.add(2, { kind: 'file', type: 'text/calendar' })
    fake.add(3, text('BEGIN:VCALENDAR'))
    const taken = []
    for (const n of [1, 2, 3]) {
      await inbox.nextSharedItem()
      expect(take(itemName(n), 'text', 'pictures')).toBeNull()
      taken.push(take(itemName(n), 'text', 'pdf', 'calendar'))
    }
    expect(taken).toEqual([
      { kind: 'pdf', file: `${TAKEN}/${itemName(1)}/1.pdf`, text: 'Beside it' },
      { kind: 'calendar', file: `${TAKEN}/${itemName(2)}/1.ics` },
      { kind: 'calendar', text: 'BEGIN:VCALENDAR' },
    ])
  })

  it('gives nothing for another id or to another screen, also when the item exists', async () => {
    fake.add(1, text('First'))
    fake.add(2, text('Second'))
    expect(take(itemName(1), 'text')).toBeNull()
    await inbox.nextSharedItem()
    for (const id of [itemName(2), '../x', undefined, [itemName(1)]]) expect(take(id, 'text')).toBeNull()
    expect(take(itemName(1), 'link')).toBeNull()
    expect(fake.calls).not.toContain('take')
    expect(take(itemName(1), 'text')).not.toBeNull()
  })

  it('says so when the item has gone meanwhile', async () => {
    fake.add(1, text('First'))
    await inbox.nextSharedItem()
    fake.items.clear()
    expect(take(itemName(1), 'text')).toBe('failed')
  })

  it.each([
    ['gives no folder', () => void (fake.full = true)],
    ['fails', () => void (fake.module.take = () => { throw new TypeError('First') })],
  ])('passes over an item that could not be taken until the next start: the native side %s', async (_, breakIt) => {
    fake.add(1, text('First'))
    fake.add(2, text('Second'))
    breakIt()
    await inbox.nextSharedItem()
    expect(take(itemName(1), 'text')).toBe('failed')
    expect(await inbox.countSharedItems()).toBe(1)
    expect(await inbox.nextSharedItem()).toMatchObject({ id: itemName(2) })
    expect(fake.items.size).toBe(2)
    expect(JSON.stringify(app.warnings)).not.toContain('First')

    vi.resetModules()
    const next = await import('./inbox')
    expect(await next.countSharedItems()).toBe(2)
    expect(await next.nextSharedItem()).toMatchObject({ id: itemName(1) })
  })

  it('deletes what cannot be used and goes on', async () => {
    fake.items.set(itemName(1), '')
    fake.items.set(itemName(2), '{"version":9,"parts":[]}')
    fake.add(3, text('Good'))
    expect(await inbox.nextSharedItem()).toMatchObject({ id: itemName(3) })
    expect([...fake.items.keys()]).toEqual([itemName(3)])
  })

  it('deletes nothing that cannot be read now', async () => {
    fake.add(1, text('First'))
    fake.locked = true
    expect(await inbox.nextSharedItem()).toBeNull()
    expect(fake.items.size).toBe(1)
    fake.locked = false
    expect(await inbox.nextSharedItem()).toMatchObject({ id: itemName(1) })
  })

  it('logs no content when the native side fails', async () => {
    fake.add(1, text('Secret soup'))
    fake.module.read = async () => {
      throw new TypeError('Secret soup')
    }
    expect(await inbox.nextSharedItem()).toBeNull()
    expect(app.warnings).toHaveLength(1)
    expect(JSON.stringify(app.warnings)).toContain('TypeError')
    expect(JSON.stringify(app.warnings)).not.toContain('Secret soup')
  })
})

describe('Erase all data', () => {
  it('deletes what waits, and what was offered is not given any more', async () => {
    fake.add(1, text('First'))
    await inbox.nextSharedItem()
    expect(inbox.eraseSharedItems()).toBe('gone')
    expect(fake.items.size).toBe(0)
    expect(take(itemName(1), 'text')).toBeNull()
  })

  it('says when something is left', () => {
    fake.clears = false
    expect(inbox.eraseSharedItems()).toBe('left')
    fake.module.clear = () => {
      throw new Error('x')
    }
    expect(inbox.eraseSharedItems()).toBe('left')
  })

  it('without the extension: nothing to say, unless an earlier build had it', () => {
    fake.available = false
    expect(inbox.eraseSharedItems()).toBe('gone')
    fake.clears = false
    expect(inbox.eraseSharedItems()).toBe('unreachable')
  })

  it('without the module: nothing to say', () => {
    app.module = null
    expect(inbox.eraseSharedItems()).toBe('gone')
  })
})
