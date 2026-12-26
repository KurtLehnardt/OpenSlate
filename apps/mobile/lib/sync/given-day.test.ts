import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, makePair, ownerZone, syncUntilQuiet, type SimDevice } from './testing/device'
import { REPLACE_HOLD_STEP_MS, turnOffSync } from './state'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))

/**
 * Two dinners and one day, around a Replace on another device (#439): a person gives a day to a dinner, and the Replace
 * still has the one that was on it before. And changes that have nothing to do with it, which must reach iCloud while the
 * Replace is stopped, because it saves its own older rows when it goes on.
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

/** The iPad replaces the household, or merges with it, and `during` happens before its first request that writes. */
async function duringReplace(h: Household, how: 'in one run' | 'stopped', during: () => Promise<void>, merge = false): Promise<void> {
  await turnOffSync(h.ipad.db)
  expect((await h.ipad.engine.replace(zone, { merge })).kind).toBe('uploading')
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

/** All clocks at the same real time, `ms` later. */
const later = (h: Household, ms: number) => {
  const t = Math.max(...h.all.map((d) => d.clock)) + ms
  h.all.forEach((d, i) => (d.clock = t + i))
}
const events = async (d: SimDevice) => (await d.all('events')).map((e) => `${String(e.id)} ${String(e.start_time).slice(0, 10)}`).sort()

describe('a dinner on the day that another one left, which then lost its new day', () => {
  /** M moves from the 5th to the 6th, where the tablet planned W, and loses. Its deletion waits for the stopped Replace. */
  const lost = async (h: Household, during: () => Promise<void> = async () => undefined) => {
    await dinner(h.phone, 'N', '2026-12-07')
    later(h, 60_000)
    await dinner(h.phone, 'M', '2026-12-05')
    await syncUntilQuiet(h.all)
    later(h, 60_000)
    await duringReplace(h, 'stopped', async () => {
      await h.phone.update('meals', 'M', { date: '2026-12-06' })
      later(h, 60_000)
      await dinner(h.tablet, 'W', '2026-12-06')
      await h.tablet.sync()
      await h.phone.sync()
      expect(await meals(h.phone)).toEqual(['N 2026-12-07', 'W 2026-12-06'])
      later(h, 60_000)
      await during()
    })
    later(h, 60_000)
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    later(h, 60_000)
  }

  it('keeps it when the finished Replace brings the other one back before the move is sent', async () => {
    const h = await household()
    await lost(h)
    await h.phone.update('meals', 'N', { date: '2026-12-05' })
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['N 2026-12-05', 'W 2026-12-06'])
  })

  // Without: the phone had pulled the heartbeat of that run already, before N was moved.
  it.each(['with', 'without'] as const)('never loses the older one when the Replace saved only the other one again before it stopped, and the phone hears of that %s its Meta', async (meta) => {
    const h = await household()
    // One record per request, so that the Replace can stop right after it saved M.
    h.ipad.remake({ batchSize: 1 })
    await dinner(h.phone, 'N', '2026-12-07')
    later(h, 60_000)
    await dinner(h.phone, 'M', '2026-12-05')
    await syncUntilQuiet(h.all)
    later(h, 60_000)
    await duringReplace(h, 'stopped', async () => {
      await h.phone.update('meals', 'M', { date: '2026-12-06' })
      later(h, 60_000)
      await dinner(h.tablet, 'W', '2026-12-06')
      await h.tablet.sync()
      await h.phone.sync()
      later(h, 60_000)
      const move = () => h.phone.update('meals', 'N', { date: '2026-12-05' })
      if (meta === 'with') await move()
      later(h, 60_000)
      // The Replace goes on, saves M, and stops again.
      let savedM = false
      ck.onBefore(async (c) => {
        if (c.method !== 'modifyAtomic') return
        if (savedM) ck.network = false
        else if (c.saves?.includes('meals:M')) {
          savedM = true
          if (meta === 'without') {
            await h.phone.sync()
            await move()
          }
        }
      })
      expect((await h.ipad.upload()).kind).toBe('error')
      expect(savedM).toBe(true)
      ck.onBefore(null)
      ck.network = true
      later(h, 60_000)
      await h.phone.sync()
    })
    later(h, 60_000)
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['M 2026-12-05', 'N 2026-12-07', 'W 2026-12-06'])
  })

  it('never loses the older one when the Replace finished and another one is chosen before the phone syncs', async () => {
    const h = await household()
    await lost(h)
    await h.phone.update('meals', 'N', { date: '2026-12-05' })
    await duringReplace(h, 'stopped', () => h.phone.sync().then(() => undefined))
    later(h, 60_000)
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    // The iPad never had W, so the second Replace deletes it.
    for (const d of h.all) expect(await meals(d)).toEqual(['M 2026-12-05', 'N 2026-12-07'])
  })

  it('gives it back when a person edited the other one on the replacing device', async () => {
    const h = await household()
    await lost(h, () => h.ipad.update('meals', 'M', { title: 'M with rice' }))
    await h.phone.update('meals', 'N', { date: '2026-12-05' })
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['M 2026-12-05', 'W 2026-12-06'])
  })

  it.each(['before', 'between the pull and the push of'] as const)('never loses both when the move was sent during the Replace, and the tablet syncs %s the phone', async (when) => {
    const h = await household()
    await lost(h, async () => {
      await h.phone.update('meals', 'N', { date: '2026-12-05' })
      await h.phone.sync()
    })
    if (when === 'before') await h.tablet.sync()
    let once = false
    ck.onBefore(async (c) => {
      if (c.method !== 'modifyAtomic' || once) return
      once = true
      await h.tablet.sync()
    })
    await h.phone.sync()
    ck.onBefore(null)
    // The one created last has the day everywhere.
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['M 2026-12-05', 'W 2026-12-06'])
  })
})

describe('changes that have nothing to do with a row that lost its place, made while a Replace is stopped', () => {
  /** M loses the 6th to W, and right after that `during` happens on the phone, which syncs. Then the Replace goes on. */
  const afterLoss = async (h: Household, during: () => Promise<void>) => {
    await dinner(h.phone, 'M', '2026-12-05')
    later(h, 60_000)
    await syncUntilQuiet(h.all)
    later(h, 60_000)
    await duringReplace(h, 'stopped', async () => {
      await h.phone.update('meals', 'M', { date: '2026-12-06' })
      later(h, 60_000)
      await dinner(h.tablet, 'W', '2026-12-06')
      await h.tablet.sync()
      await h.phone.sync()
      later(h, 600_000)
      await during()
      await h.phone.sync()
    })
    later(h, 3_600_000)
    expect((await h.ipad.upload()).kind).toBe('uploaded')
  }
  const others = async (d: SimDevice) => (await meals(d)).filter((m) => !/^[MW] /.test(m))

  it('two older dinners that swapped their days both stay, and a new title after the Replace too', async () => {
    const h = await household()
    await dinner(h.phone, 'A', '2026-12-08')
    later(h, 60_000)
    await dinner(h.phone, 'B', '2026-12-11')
    later(h, 60_000)
    await afterLoss(h, async () => {
      await h.phone.update('meals', 'A', { date: '2027-06-01' })
      await h.phone.update('meals', 'B', { date: '2026-12-08' })
      await h.phone.update('meals', 'A', { date: '2026-12-11' })
    })
    later(h, 60_000)
    await h.phone.update('meals', 'B', { title: 'B with rice' })
    await converge(h)
    for (const d of h.all) {
      expect(await others(d)).toEqual(['A 2026-12-11', 'B 2026-12-08'])
      expect((await d.get('meals', 'B'))?.title).toBe('B with rice')
    }
  })

  it('the new title of an older dinner stays', async () => {
    const h = await household()
    await dinner(h.phone, 'O', '2026-12-10')
    later(h, 60_000)
    await afterLoss(h, () => h.phone.update('meals', 'O', { title: 'O with rice' }))
    await converge(h)
    for (const d of h.all) expect((await d.get('meals', 'O'))?.title).toBe('O with rice')
  })

  it('an older dinner and its event move to the same day', async () => {
    const h = await household()
    await dinner(h.phone, 'O', '2026-12-10')
    await h.phone.insert('events', { id: 'EO', household_id: 'h1', title: 'O', start_time: '2026-12-10T18:00:00', meal_id: 'O' })
    later(h, 60_000)
    await afterLoss(h, async () => {
      await h.phone.update('meals', 'O', { date: '2026-12-12' })
      await h.phone.update('events', 'EO', { start_time: '2026-12-12T18:00:00' })
    })
    await converge(h)
    for (const d of h.all) expect([await others(d), await events(d)]).toEqual([['O 2026-12-12'], ['EO 2026-12-12']])
  })

  it('the new amounts of pantry items stay after a third one merged into another', async () => {
    const h = await household()
    await item(h.tablet, 'W', 'Flour', '10')
    later(h, 60_000)
    await item(h.phone, 'M', 'Rye', '1')
    await item(h.phone, 'X', 'Rice', '1')
    await item(h.phone, 'Y', 'Eggs', '12')
    later(h, 60_000)
    await syncUntilQuiet([h.ipad, h.phone])
    later(h, 60_000)
    await duringReplace(h, 'stopped', async () => {
      await rename(h.phone, 'M', 'Flour')
      later(h, 60_000)
      await h.tablet.sync()
      await h.phone.sync()
      later(h, 600_000)
      await h.phone.update('pantry_items', 'X', { quantity: '7' })
      await h.phone.update('pantry_items', 'Y', { quantity: '3' })
      await h.phone.sync()
    })
    later(h, 3_600_000)
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect((await pantry(d)).filter((p) => !p.startsWith('M '))).toEqual(['W Flour 11', 'X Rice 7', 'Y Eggs 3'])
  })
})

describe('a dinner on a day that a person gave to it while a Replace was stopped', () => {
  /** M is on the 5th in iCloud and on the iPad, with an event, when the iPad chooses Replace. */
  const start = async (h: Household, event = true) => {
    await dinner(h.phone, 'N', '2026-12-07')
    h.phone.tick(60_000)
    await dinner(h.phone, 'M', '2026-12-05')
    if (event) await h.phone.insert('events', { id: 'E', household_id: 'h1', title: 'M', start_time: '2026-12-05T18:00:00', meal_id: 'M' })
    await syncUntilQuiet(h.all)
  }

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
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['M 2026-12-05', 'N 2026-12-10'], ['E 2026-12-05']])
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
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['M 2026-12-05'], ['E 2026-12-05']])
  })

  it.each(['a new event', 'a person on its event'] as const)('the replacing device saves its dinner when a person added %s there since', async (what) => {
    const h = await household()
    await start(h, what !== 'a new event')
    const member = String((await h.phone.all('members'))[0].id)
    await duringReplace(h, 'stopped', async () => {
      h.phone.tick(600_000)
      await h.phone.remove('meals', 'M')
      await h.phone.update('meals', 'N', { date: '2026-12-05' })
      await h.phone.sync()
      h.ipad.tick(900_000)
      if (what === 'a new event') await h.ipad.insert('events', { id: 'E2', household_id: 'h1', title: 'M', start_time: '2026-12-05T18:00:00', meal_id: 'M' })
      else await h.ipad.insert('event_members', { id: 'EM', event_id: 'E', member_id: member })
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) {
      expect(await meals(d)).toEqual(['M 2026-12-05'])
      expect((await d.all(what === 'a new event' ? 'events' : 'event_members')).map((r) => r.id)).toContain(what === 'a new event' ? 'E2' : 'EM')
    }
  })

  it('stays there when a person edited the deleted dinner on the replacing device before the Replace was chosen', async () => {
    const h = await household()
    await start(h)
    await turnOffSync(h.ipad.db)
    h.ipad.tick(120_000)
    await h.ipad.update('meals', 'M', { title: 'M with rice' })
    await duringReplace(h, 'stopped', async () => {
      h.phone.tick(600_000)
      await h.phone.remove('meals', 'M')
      await h.phone.update('meals', 'N', { date: '2026-12-05' })
      await h.phone.sync()
    })
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    await converge(h)
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['N 2026-12-05'], []])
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

describe('a merge that stopped and goes on (#432)', () => {
  /** N is on the 7th, and M, created later, on the 5th with an event. The iPad is off when `before` happens there. */
  const merged = async (h: Household, during: () => Promise<void>, before: () => Promise<void> = async () => undefined) => {
    await dinner(h.phone, 'N', '2026-12-07')
    later(h, 60_000)
    await dinner(h.phone, 'M', '2026-12-05')
    await h.phone.insert('events', { id: 'E', household_id: 'h1', title: 'M', start_time: '2026-12-05T18:00:00', meal_id: 'M' })
    await syncUntilQuiet(h.all)
    later(h, 60_000)
    await turnOffSync(h.ipad.db)
    // Something to send, so that the merge has a request to stop at.
    await item(h.ipad, 'I', 'Rice', '1')
    await before()
    later(h, 60_000)
    await duringReplace(h, 'stopped', during, true)
    later(h, 60_000)
    expect((await h.ipad.upload()).kind).toBe('uploaded')
    later(h, 60_000)
  }
  /** The phone moves M to the 6th, where the tablet planned W, and M loses. Its deletion waits. */
  const loses = async (h: Household) => {
    await h.phone.update('meals', 'M', { date: '2026-12-06' })
    later(h, 60_000)
    await dinner(h.tablet, 'W', '2026-12-06')
    await h.tablet.sync()
    await h.phone.sync()
    expect(await meals(h.phone)).toEqual(['N 2026-12-07', 'W 2026-12-06'])
    later(h, 60_000)
  }

  it.each([false, true])('does not bring back a deleted dinner whose day a person gave to another one (edited on the merging device before: %s)', async (edited) => {
    const h = await household()
    await merged(h, async () => {
      await h.phone.remove('meals', 'M')
      await h.phone.update('meals', 'N', { date: '2026-12-05' })
      await h.phone.sync()
    }, () => (edited ? h.ipad.update('meals', 'M', { title: 'M with rice' }) : Promise.resolve()))
    await converge(h)
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['N 2026-12-05'], []])
  })

  it.each([false, true])('leaves a dinner where another device moved it, when that gave its day to another one (edited on the merging device before: %s)', async (edited) => {
    const h = await household()
    await merged(h, async () => {
      await h.phone.update('meals', 'M', { date: '2026-12-09' })
      await h.phone.update('events', 'E', { start_time: '2026-12-09T18:00:00' })
      await h.phone.update('meals', 'N', { date: '2026-12-05' })
      await h.phone.sync()
    }, () => (edited ? h.ipad.update('meals', 'M', { title: 'M with rice' }) : Promise.resolve()))
    await converge(h)
    for (const d of h.all) expect([await meals(d), await events(d)]).toEqual([['M 2026-12-09', 'N 2026-12-05'], ['E 2026-12-09']])
  })

  it('leaves a dinner where a person moved it on this device before, when others gave its old day to another one', async () => {
    const h = await household()
    await merged(
      h,
      async () => {
        await h.phone.update('meals', 'N', { date: '2026-12-10' })
        await dinner(h.phone, 'P', '2026-12-07')
        await h.phone.sync()
      },
      () => h.ipad.update('meals', 'M', { date: '2026-12-09' })
    )
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['M 2026-12-09', 'N 2026-12-10', 'P 2026-12-07'])
  })

  it.each(['another device', 'the merging device'] as const)('a dinner that %s moved is not taken for the one that lost, and the one that took its day keeps it', async (who) => {
    const h = await household()
    await merged(
      h,
      async () => {
        await loses(h)
        if (who === 'the merging device') return
        await h.tablet.update('meals', 'M', { date: '2026-12-09' })
        await h.tablet.sync()
      },
      async () => {
        if (who === 'the merging device') await h.ipad.update('meals', 'M', { date: '2026-12-09' })
      }
    )
    await h.phone.update('meals', 'N', { date: '2026-12-05' })
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['M 2026-12-09', 'N 2026-12-05', 'W 2026-12-06'])
  })

  it('a dinner that another device moved to the day a person here gave to a third one is not deleted for that one', async () => {
    const h = await household()
    await merged(h, async () => {
      await loses(h)
      await h.tablet.update('meals', 'M', { date: '2026-12-09' })
      await h.tablet.sync()
    })
    await h.phone.update('meals', 'N', { date: '2026-12-09' })
    await converge(h)
    // Of two dinners on a day the one created last stays, as always.
    for (const d of h.all) expect(await meals(d)).toEqual(['M 2026-12-09', 'W 2026-12-06'])
  })

  it('the dinner that took the day keeps it when nobody moved the one that lost', async () => {
    const h = await household()
    await merged(h, () => loses(h))
    await h.phone.update('meals', 'N', { date: '2026-12-05' })
    await converge(h)
    for (const d of h.all) expect(await meals(d)).toEqual(['N 2026-12-05', 'W 2026-12-06'])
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
