/**
 * Repeating meals on two devices (meal planner depth P6, issue #310; design
 * docs/specs/meal-planner-depth.md 5.3 and 7.6): the changes the meal sheet
 * makes, through the meal_series repository on each simulated device, synced
 * on the fake CloudKit (lib/sync/testing). Whatever order the devices sync in,
 * every device shows the same menu on every day, and never two menus of one
 * repeat on one day.
 *
 * The repository stamps updated_at with SQLite's clock; `onDevice` re-stamps
 * every row a change wrote with the device's own clock, so "a later stamp" in
 * a scenario is the device that acted later.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SimDevice } from './sync/testing/device'
import { repeatSeriesId, splitSeriesId } from './meal-series'
import { runSeriesAction, type MealSeriesAction } from './meal-series-action'

vi.mock('react-native-get-random-values', () => ({}))
const { createRepos } = await import('./db/repos/index')
const { FakeCloudKit } = await import('./sync/testing/fake-cloudkit')
const { makePair, syncUntilQuiet } = await import('./sync/testing/device')

// 2027-01-04 is a Monday.
const START = '2027-01-04'
const LAST = '2027-02-28'

type Snapshot = Map<string, string>
async function stamps(d: SimDevice, table: string): Promise<Snapshot> {
  return new Map((await d.db.all<{ id: string; updated_at: string }>(`SELECT id, updated_at FROM ${table}`)).map((r) => [r.id, r.updated_at]))
}

/** Run one sheet action on `d` and give every row it wrote the device's clock. */
async function onDevice(d: SimDevice, action: MealSeriesAction): Promise<void> {
  const tables = ['meal_series', 'meals', 'events']
  const before = await Promise.all(tables.map((t) => stamps(d, t)))
  await runSeriesAction(createRepos(d.db).mealSeries, action)
  for (const [i, table] of tables.entries()) {
    for (const [id, at] of await stamps(d, table)) {
      if (before[i].get(id) !== at) await d.db.run(`UPDATE ${table} SET updated_at = ? WHERE id = ?`, [d.tick(), id])
    }
  }
}

/** Day -> the titles the dinner slot shows from repeats, from START to LAST. */
async function menus(d: SimDevice): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const o of await createRepos(d.db).mealSeries.occurrences('h1', START, LAST)) (out[o.date] ??= []).push(o.series.title)
  return out
}

/** A daily repeat S, "Soup", from START, made on the first device before the pair is set up. */
async function pairWithSoup() {
  const ck = new FakeCloudKit()
  const pair = await makePair(ck, {
    seed: async (d) => {
      await createRepos(d.db).mealSeries.create({
        id: 'S',
        household_id: 'h1',
        meal_type: 'dinner',
        dishes: [{ title: 'Soup' }],
        recurrence: 'RRULE:FREQ=DAILY',
        start_date: START,
      })
    },
  })
  await syncUntilQuiet([pair.ipad, pair.phone])
  expect(await pair.phone.get('meal_series', 'S')).toBeTruthy()
  return { ck, ...pair }
}

async function syncBothWays(a: SimDevice, b: SimDevice) {
  await syncUntilQuiet([a, b])
  await syncUntilQuiet([b, a])
}

/** Every device shows the same menus, one per day at most. */
async function expectSame(devices: SimDevice[]): Promise<Record<string, string[]>> {
  const first = await menus(devices[0])
  for (const d of devices) {
    const m = await menus(d)
    expect(m, d.name).toEqual(first)
    for (const [day, list] of Object.entries(m)) expect(list.length, `${d.name} ${day}`).toBe(1)
    expect(await d.quarantine(), d.name).toEqual([])
  }
  return first
}

const dish = (title: string) => ({ dishes: [{ title }] })

/** The first and last day each title shows, in day order. */
function runs(m: Record<string, string[]>): [string, string, string][] {
  const out: [string, string, string][] = []
  for (const day of Object.keys(m).sort()) {
    const title = m[day][0]
    const last = out[out.length - 1]
    if (last && last[0] === title) last[2] = day
    else out.push([title, day, day])
  }
  return out
}

describe('repeating meals converge on two devices', () => {
  for (const order of ['ipad first', 'phone first'] as const) {
    it(`a split from D on one device and a later-stamped skip of a later day of S on the other (${order})`, async () => {
      const { ipad, phone } = await pairWithSoup()
      // A (ipad) splits S from D; B (phone) skips a day after D on S, acting later.
      await onDevice(ipad, { kind: 'editFrom', seriesId: 'S', day: '2027-01-10', change: dish('Stew') })
      phone.clock = ipad.clock + 10_000
      await onDevice(phone, { kind: 'skipDay', seriesId: 'S', day: '2027-01-15' })
      if (order === 'ipad first') await syncBothWays(ipad, phone)
      else await syncBothWays(phone, ipad)
      const m = await expectSame([ipad, phone])
      expect(runs(m)).toEqual([
        ['Soup', START, '2027-01-09'],
        ['Stew', '2027-01-10', LAST],
      ])
      expect((await ipad.get('meal_series', 'S'))!.skip_dates).toBe(JSON.stringify(['2027-01-15']))
    })
  }

  it('nested splits: A offline splits S at D1 and its new member at D3, B splits S at D2; one menu per day in start order', async () => {
    const { ipad, phone } = await pairWithSoup()
    await onDevice(ipad, { kind: 'editFrom', seriesId: 'S', day: '2027-01-08', change: dish('A1') })
    await onDevice(ipad, { kind: 'editFrom', seriesId: splitSeriesId('S', '2027-01-08'), day: '2027-01-20', change: dish('A3') })
    await onDevice(phone, { kind: 'editFrom', seriesId: 'S', day: '2027-01-14', change: dish('B2') })
    await syncBothWays(phone, ipad)
    const m = await expectSame([ipad, phone])
    expect(runs(m)).toEqual([
      ['Soup', START, '2027-01-07'],
      ['A1', '2027-01-08', '2027-01-13'],
      ['B2', '2027-01-14', '2027-01-19'],
      ['A3', '2027-01-20', LAST],
    ])
    // Every member names the root.
    for (const r of await ipad.all('meal_series')) if (r.id !== 'S') expect(r.split_from).toBe('S')
  })

  it('nested splits with D2 after D3: never two menus from the later of them on', async () => {
    const { ipad, phone } = await pairWithSoup()
    await onDevice(ipad, { kind: 'editFrom', seriesId: 'S', day: '2027-01-08', change: dish('A1') })
    await onDevice(ipad, { kind: 'editFrom', seriesId: splitSeriesId('S', '2027-01-08'), day: '2027-01-14', change: dish('A3') })
    await onDevice(phone, { kind: 'editFrom', seriesId: 'S', day: '2027-01-20', change: dish('B2') })
    await syncBothWays(ipad, phone)
    const m = await expectSame([ipad, phone])
    expect(runs(m)).toEqual([
      ['Soup', START, '2027-01-07'],
      ['A1', '2027-01-08', '2027-01-13'],
      ['A3', '2027-01-14', '2027-01-19'],
      ['B2', '2027-01-20', LAST],
    ])
  })

  it('same day: A and B split different members of one lineage on the same day, and converge to one row', async () => {
    const { ipad, phone } = await pairWithSoup()
    // A has a member from D1 that B has not seen; each splits the member covering D on its own device.
    await onDevice(ipad, { kind: 'editFrom', seriesId: 'S', day: '2027-01-08', change: dish('A1') })
    await onDevice(ipad, { kind: 'editFrom', seriesId: splitSeriesId('S', '2027-01-08'), day: '2027-01-15', change: dish('From A') })
    phone.clock = ipad.clock + 10_000
    await onDevice(phone, { kind: 'editFrom', seriesId: 'S', day: '2027-01-15', change: dish('From B') })
    await syncBothWays(ipad, phone)
    const m = await expectSame([ipad, phone])
    const sameDay = (await ipad.all('meal_series')).filter((r) => r.start_date === '2027-01-15')
    expect(sameDay.map((r) => r.id)).toEqual([splitSeriesId('S', '2027-01-15')])
    // The later write wins the row; the days before are A's.
    expect(runs(m)).toEqual([
      ['Soup', START, '2027-01-07'],
      ['A1', '2027-01-08', '2027-01-14'],
      ['From B', '2027-01-15', LAST],
    ])
  })

  it('stopping a member on its first day never brings back the earlier menu, on either device', async () => {
    const { ipad, phone } = await pairWithSoup()
    await onDevice(ipad, { kind: 'editFrom', seriesId: 'S', day: '2027-01-10', change: dish('Stew') })
    await syncBothWays(ipad, phone)
    const M = splitSeriesId('S', '2027-01-10')
    // B stops the new member on its first day; A edits S at the same time, with a later stamp.
    await onDevice(phone, { kind: 'stopFrom', seriesId: M, day: '2027-01-10' })
    ipad.clock = phone.clock + 10_000
    await onDevice(ipad, { kind: 'update', seriesId: 'S', change: dish('Soup of the day') })
    await syncBothWays(ipad, phone)
    const m = await expectSame([ipad, phone])
    expect(runs(m)).toEqual([['Soup of the day', START, '2027-01-09']])
    expect(await ipad.get('meal_series', M)).toMatchObject({ end_date: '2027-01-10' })
  })

  it('two devices making the same meal repeat converge to one series', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck, {
      seed: async (d) => {
        await createRepos(d.db).meals.upsertSlot({ id: 'meal1', household_id: 'h1', date: '2027-01-05', meal_type: 'dinner', title: 'Tacos' })
      },
    })
    await syncBothWays(ipad, phone)
    await onDevice(ipad, { kind: 'makeRepeat', mealId: 'meal1', rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU', endDate: null })
    await onDevice(phone, { kind: 'makeRepeat', mealId: 'meal1', rule: 'RRULE:FREQ=WEEKLY;BYDAY=TU', endDate: null })
    await syncBothWays(ipad, phone)
    for (const d of [ipad, phone]) {
      expect((await d.all('meal_series')).map((r) => r.id), d.name).toEqual([repeatSeriesId('meal1')])
      expect(await d.get('meals', 'meal1'), d.name).toBeTruthy()
    }
    const m = await expectSame([ipad, phone])
    // The meal's own day is the meal; the series takes the Tuesdays after it.
    expect(m['2027-01-05']).toBeUndefined()
    expect(m['2027-01-12']).toEqual(['Tacos'])
  })
})
