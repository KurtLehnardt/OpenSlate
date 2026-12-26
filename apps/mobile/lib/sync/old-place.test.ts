import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, syncUntilQuiet, type SimDevice } from './testing/device'
import { REPLACE_HOLD_STEP_MS, turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))

/**
 * The place a row had in iCloud before a move that was never sent (8.1 step 2). The row lost its new place, so it is
 * deleted here, and that deletion waits for a Replace on another device. Until it goes, iCloud has the row in its old
 * place, where it would win against an older row that takes this place, and then go itself.
 */
const zone = ownerZone('owner')
const dinner = (d: SimDevice, id: string, date: string) => d.insert('meals', { id, household_id: 'h1', date, meal_type: 'dinner', title: id })
const item = (d: SimDevice, id: string, name: string, quantity: string) =>
  d.insert('pantry_items', { id, household_id: 'h1', name, name_key: name.toLowerCase(), quantity })
const rename = (d: SimDevice, id: string, name: string) => d.update('pantry_items', id, { name, name_key: name.toLowerCase() })
const meals = async (d: SimDevice) => (await d.all('meals')).map((m) => `${String(m.id)} ${String(m.date)}`).sort()
const pantry = async (d: SimDevice) => (await d.all('pantry_items')).map((r) => `${String(r.id)} ${String(r.name)} ${String(r.quantity)}`).sort()
const inCloud = (ck: FakeCloudKit, table: string, column: string) =>
  Object.entries(ck.rows(zone))
    .filter(([n]) => n.startsWith(`${table}:`))
    .map(([n, r]) => `${n.slice(table.length + 1)} ${String((r as Record<string, unknown>)[column])}`)
    .sort()

let ck: FakeCloudKit
afterEach(() => ck.onBefore(null))

async function household() {
  ck = new FakeCloudKit()
  const { ipad, phone } = await makePair(ck, { ipad: { engine: { batchSize: 2 } } })
  const tablet = await makeDevice(ck, { name: 'tablet', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.700Z' })
  expect((await tablet.engine.join(zone)).kind).toBe('joined')
  await syncUntilQuiet([tablet, phone, ipad])
  return { ipad, phone, tablet, all: [ipad, tablet, phone] }
}

type Household = Awaited<ReturnType<typeof household>>

/** The iPad replaces the household, and `during` happens before its first request that writes. */
async function duringReplace(h: Household, how: 'in one run' | 'stopped', during: () => Promise<void>): Promise<void> {
  await turnOffSync(h.ipad.db)
  expect((await h.ipad.engine.replace(zone)).kind).toBe('uploading')
  let once = false
  ck.onBefore(async (c) => {
    if (c.method !== 'modifyAtomic' || once) return
    once = true
    if (how === 'in one run') await during()
    else ck.network = false
  })
  const res = await h.ipad.upload()
  ck.onBefore(null)
  ck.network = true
  if (how === 'in one run') return expect(res.kind).toBe('uploaded') as unknown as void
  expect(res.kind).toBe('error')
  await during()
}

const converge = async (h: Household) => {
  await syncUntilQuiet(h.all, 20)
  for (const d of h.all) {
    expect(await d.changeLog()).toEqual([])
    expect(await d.kv('sync.followedDeletions')).toBeNull()
  }
}

describe('a dinner on the day that another one left, which then lost its new day', () => {
  /** M moves from the 5th to the 6th, where the tablet planned W; the older N takes the 5th. */
  const swap = async ({ phone, tablet }: Household, inBetween: () => Promise<void> = async () => undefined) => {
    await phone.update('meals', 'M', { date: '2026-12-06' })
    await phone.update('meals', 'N', { date: '2026-12-05' })
    await inBetween()
    tablet.tick(180_000)
    await dinner(tablet, 'W', '2026-12-06')
    await tablet.sync()
    await phone.sync()
  }
  const start = async (h: Household) => {
    await dinner(h.phone, 'N', '2026-12-07')
    h.phone.tick(60_000)
    await dinner(h.phone, 'M', '2026-12-05')
    await syncUntilQuiet(h.all)
  }

  it.each(['in one run', 'stopped'] as const)('stays, with a Replace %s', async (how) => {
    const h = await household()
    await start(h)
    await duringReplace(h, how, async () => {
      await swap(h)
      expect(await meals(h.phone)).toEqual(['N 2026-12-05', 'W 2026-12-06'])
      // N waits where it was, so iCloud never has two dinners on the 5th.
      expect(inCloud(ck, 'meals', 'date')).toEqual(['M 2026-12-05', 'N 2026-12-07', 'W 2026-12-06'])
    })
    if (how === 'stopped') expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['N 2026-12-05', 'W 2026-12-06'])
  })

  it('gives the day back when the replacing device edited the one that left: the one added later keeps it', async () => {
    const h = await household()
    await start(h)
    await turnOffSync(h.ipad.db)
    h.ipad.tick(120_000)
    await h.ipad.update('meals', 'M', { title: 'M with rice' })
    await duringReplace(h, 'stopped', () => {
      h.phone.tick(600_000)
      return swap(h)
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['M 2026-12-05', 'W 2026-12-06'])
  })

  it('is sent without the Replace once that has given no sign of life for a day', async () => {
    const h = await household()
    await start(h)
    await duringReplace(h, 'stopped', () => swap(h))
    for (let i = 0; i < 4; i++) {
      for (const d of [h.phone, h.tablet]) d.tick(REPLACE_HOLD_STEP_MS)
      await h.phone.sync()
      await h.tablet.sync()
    }
    expect(inCloud(ck, 'meals', 'date')).toEqual(['N 2026-12-05', 'W 2026-12-06'])
    expect(await meals(h.tablet)).toEqual(['N 2026-12-05', 'W 2026-12-06'])
  })

  it('does not wait when it was added later than the one that left: it wins the day everywhere', async () => {
    const h = await household()
    await dinner(h.phone, 'M', '2026-12-05')
    await syncUntilQuiet(h.all)
    await duringReplace(h, 'stopped', async () => {
      await h.phone.update('meals', 'M', { date: '2026-12-06' })
      h.phone.tick(60_000)
      await dinner(h.phone, 'N', '2026-12-05')
      h.tablet.tick(180_000)
      await dinner(h.tablet, 'W', '2026-12-06')
      await h.tablet.sync()
      await h.phone.sync()
      await h.tablet.sync()
      expect(await meals(h.tablet)).toEqual(['N 2026-12-05', 'W 2026-12-06'])
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['N 2026-12-05', 'W 2026-12-06'])
  })

  it('makes no dinner wait that was changed before the other one left its day', async () => {
    const h = await household()
    await dinner(h.phone, 'O', '2026-12-10')
    await start(h)
    await duringReplace(h, 'stopped', async () => {
      await h.phone.update('meals', 'O', { date: '2026-12-11' })
      await swap(h)
      expect(inCloud(ck, 'meals', 'date')).toEqual(['M 2026-12-05', 'N 2026-12-07', 'O 2026-12-11', 'W 2026-12-06'])
    })
  })

  it('keeps back the dinner that takes the day it leaves itself, whatever its age', async () => {
    const h = await household()
    await start(h)
    await duringReplace(h, 'stopped', async () => {
      await swap(h, async () => {
        h.phone.tick(60_000)
        await dinner(h.phone, 'P', '2026-12-07')
      })
      expect(inCloud(ck, 'meals', 'date')).toEqual(['M 2026-12-05', 'N 2026-12-07', 'W 2026-12-06'])
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['N 2026-12-05', 'P 2026-12-07', 'W 2026-12-06'])
  })
})

describe('a dinner on a day that a person gave to it while a Replace was stopped', () => {
  /** M is on the 5th in iCloud and on the iPad, with an event, when the iPad chooses Replace. */
  const start = async (h: Household) => {
    await dinner(h.phone, 'N', '2026-12-07')
    h.phone.tick(60_000)
    await dinner(h.phone, 'M', '2026-12-05')
    await h.phone.insert('events', { id: 'E', household_id: 'h1', title: 'M', start_time: '2026-12-05T18:00:00', meal_id: 'M' })
    await syncUntilQuiet(h.all)
  }
  const events = async (d: SimDevice) => (await d.all('events')).map((e) => String(e.id)).filter((id) => id === 'E')

  it('stays there when the person deleted the dinner that was on it, which the Replace has', async () => {
    const h = await household()
    await start(h)
    await duringReplace(h, 'stopped', async () => {
      h.phone.tick(600_000)
      await h.phone.remove('meals', 'M')
      await h.phone.update('meals', 'N', { date: '2026-12-05' })
      await h.phone.sync()
    })
    const saved: string[] = []
    ck.onBefore((c) => void saved.push(...(c.saves ?? [])))
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    ck.onBefore(null)
    expect(saved.filter((n) => n === 'meals:M' || n === 'events:E')).toEqual([])
    await converge(h)
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['N 2026-12-05'], []])
  })

  it('stays there when the dinner that was on it lost its new day, and the others stopped waiting', async () => {
    const h = await household()
    await start(h)
    await duringReplace(h, 'stopped', async () => {
      h.phone.tick(600_000)
      await h.phone.update('meals', 'M', { date: '2026-12-06' })
      await h.phone.update('meals', 'N', { date: '2026-12-05' })
      h.tablet.tick(900_000)
      await dinner(h.tablet, 'W', '2026-12-06')
      await h.tablet.sync()
      for (let i = 0; i < 4; i++) {
        await h.phone.sync()
        await h.tablet.sync()
        for (const d of h.all) d.tick(REPLACE_HOLD_STEP_MS)
      }
      expect(inCloud(ck, 'meals', 'date')).toEqual(['N 2026-12-05', 'W 2026-12-06'])
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['N 2026-12-05', 'W 2026-12-06'], []])
  })

  it('stays there when it was added since, with a clock that is behind', async () => {
    const h = await household()
    await start(h)
    await duringReplace(h, 'stopped', async () => {
      h.phone.tick(600_000)
      await h.phone.remove('meals', 'M')
      await h.phone.sync()
      h.tablet.tick(-3_600_000)
      await h.tablet.sync()
      await dinner(h.tablet, 'P', '2026-12-05')
      await h.tablet.sync()
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['N 2026-12-07', 'P 2026-12-05'], []])
  })

  it('the Replace brings back a deleted dinner when others only took another day', async () => {
    const h = await household()
    await start(h)
    await duringReplace(h, 'stopped', async () => {
      h.phone.tick(600_000)
      await h.phone.remove('meals', 'M')
      await h.phone.update('meals', 'N', { date: '2026-12-10' })
      await h.phone.sync()
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['M 2026-12-05', 'N 2026-12-10'], ['E']])
  })

  it('the replacing device saves its dinner when a person edited it there since', async () => {
    const h = await household()
    await start(h)
    await duringReplace(h, 'stopped', async () => {
      h.phone.tick(600_000)
      await h.phone.remove('meals', 'M')
      await h.phone.update('meals', 'N', { date: '2026-12-05' })
      await h.phone.sync()
      h.ipad.tick(900_000)
      await h.ipad.update('meals', 'M', { title: 'M with rice' })
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['M 2026-12-05'], ['E']])
  })

  it('the replacing device saves a dinner that was never in iCloud', async () => {
    const h = await household()
    await start(h)
    await turnOffSync(h.ipad.db)
    h.ipad.tick(120_000)
    await dinner(h.ipad, 'Q', '2026-12-10')
    await duringReplace(h, 'stopped', async () => {
      h.phone.tick(600_000)
      await h.phone.update('meals', 'N', { date: '2026-12-10' })
      await h.phone.sync()
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['M 2026-12-05', 'Q 2026-12-10'])
  })
})

describe('a pantry item with the name that another one had, which then merged into a third', () => {
  it.each([
    ['added since', async (d: SimDevice) => item(d, 'R', 'Rye', '5')],
    ['renamed since', async (d: SimDevice) => rename(d, 'R', 'Rye')],
  ] as const)('keeps its own amount (%s)', async (how, take) => {
    const h = await household()
    if (how === 'renamed since') await item(h.phone, 'R', 'Oats', '5')
    h.phone.tick(60_000)
    await item(h.phone, 'M', 'Rye', '1')
    await syncUntilQuiet(h.all)
    await duringReplace(h, 'stopped', async () => {
      h.tablet.tick(-3_600_000)
      await item(h.tablet, 'W', 'Flour', '10')
      await h.tablet.sync()
      await rename(h.phone, 'M', 'Flour')
      h.phone.tick(60_000)
      await take(h.phone)
      await h.phone.sync()
      expect(await pantry(h.phone)).toEqual(['R Rye 5', 'W Flour 11'])
      await h.tablet.sync()
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect(await pantry(d)).toEqual(['R Rye 5', 'W Flour 11'])
  })
})

describe('a dinner folded by a device that joins (#425)', () => {
  it('has its event and the person on it when its move arrives after the join', async () => {
    const h = await household()
    const member = String((await h.phone.all('members'))[0].id)
    await dinner(h.phone, 'M', '2026-12-01')
    await h.phone.insert('events', { id: 'E', household_id: 'h1', title: 'M', start_time: '2026-12-01T18:00:00', meal_id: 'M' })
    await h.phone.insert('event_members', { id: 'EM', event_id: 'E', member_id: member })
    await syncUntilQuiet(h.all)
    // Two moves to the 3rd reach iCloud together: the phone's of M, and the iPad's new dinner X.
    await h.phone.update('meals', 'M', { date: '2026-12-03' })
    h.ipad.tick(3_600_000)
    let once = false
    ck.onBefore(async (c) => {
      if (c.method !== 'modifyAtomic' || once) return
      once = true
      await dinner(h.ipad, 'X', '2026-12-03')
      await h.ipad.sync()
    })
    await h.phone.sync()
    ck.onBefore(null)
    h.tablet.tick(7_200_000)
    await h.tablet.update('meals', 'M', { date: '2026-12-05' })
    const fresh = await makeDevice(ck, { name: 'fresh', user: 'owner', scope: 'private', start: '2026-12-01T10:00:00.900Z' })
    expect((await fresh.engine.join(zone)).kind).toBe('joined')
    await h.tablet.sync()
    await syncUntilQuiet([fresh, ...h.all], 20)
    for (const d of [fresh, ...h.all]) {
      expect(await meals(d)).toEqual(['M 2026-12-05', 'X 2026-12-03'])
      expect((await d.all('events')).map((e) => e.id)).toEqual(['E'])
      expect((await d.all('event_members')).map((e) => e.id)).toEqual(['EM'])
    }
  })
})
