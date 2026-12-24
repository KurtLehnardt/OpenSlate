/**
 * What the push's series wait costs (docs/specs/household-sync.md 8.1 step 3, #317,
 * #342): the latest time a series can have an occurrence (`seriesEndBound`) is read
 * only while some series master that is not in the cloud is held back or waits. A
 * COUNT rule that never produces an occurrence (`FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30;
 * COUNT=5`) takes seconds to expand, so reading it for every pending series save on
 * every plan would stall the push for nothing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair } from './testing/device'

const bound = vi.hoisted(() => ({ calls: [] as string[] }))

vi.mock('../recurrence', async (importOriginal) => {
  const real = await importOriginal<typeof import('../recurrence')>()
  return {
    ...real,
    seriesEndBound: (rule: string, start: string) => {
      bound.calls.push(rule)
      return real.seriesEndBound(rule, start)
    },
  }
})

afterEach(() => {
  bound.calls = []
})

/** A COUNT rule that never produces an occurrence: 30 February. */
const NEVER = 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30;COUNT=5'

describe('the series bound is read only while a new series master is held back or waits (#342)', () => {
  it('edits of series that end, one of them a COUNT rule that never produces an occurrence, with nothing held back: no bound is read, and every edit goes', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'P', household_id: 'h1', title: 'Never', start_time: '2026-12-02T17:00:00', recurrence_rule: NEVER })
        await d.insert('events', { id: 'E', household_id: 'h1', title: 'Swim', start_time: '2026-12-03T17:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=10' })
      },
    })
    phone.tick(60_000)
    await phone.update('events', 'P', { title: 'Never (renamed)' })
    await phone.update('events', 'E', { title: 'Swim (pool B)' })
    await phone.insert('events', { id: 'Y', household_id: 'h1', title: 'Piano', start_time: '2026-12-05T10:00:00', recurrence_rule: NEVER })
    bound.calls = []
    expect((await phone.sync()).kind).toBe('ok')
    expect(bound.calls).toEqual([])
    const cloud = ck.rows(zone) as Record<string, { title?: string }>
    expect([cloud['events:P'].title, cloud['events:E'].title, cloud['events:Y'].title]).toEqual(['Never (renamed)', 'Swim (pool B)', 'Piano'])
    expect(await phone.changeLog()).toEqual([])
  })

  it('a new series master held back: the bound of each pending series that ends is read, at most once per plan, and a series that ends before it starts waits', async () => {
    const ck = new FakeCloudKit()
    const { phone, zone } = await makePair(ck, {
      seed: async (d) => {
        await d.insert('events', { id: 'E', household_id: 'h1', title: 'Swim', start_time: '2026-12-03T17:00:00', recurrence_rule: 'FREQ=WEEKLY;COUNT=10' })
        await d.insert('events', { id: 'F', household_id: 'h1', title: 'Choir', start_time: '2026-12-04T17:00:00', recurrence_rule: 'FREQ=WEEKLY' })
      },
    })
    phone.tick(60_000)
    await phone.insert('events', { id: 'X', household_id: 'h1', title: 'Huge', description: 'x'.repeat(1_050_000), start_time: '2027-03-01T09:00:00', recurrence_rule: 'FREQ=MONTHLY' })
    await phone.update('events', 'E', { title: 'Swim (pool B)' })
    await phone.update('events', 'F', { title: 'Choir (hall)' })
    bound.calls = []
    expect((await phone.sync()).kind).toBe('ok')
    // Only E ends; one plan in this push (nothing failed, so nothing was planned again).
    expect(bound.calls).toEqual(['FREQ=WEEKLY;COUNT=10'])
    const cloud = ck.rows(zone) as Record<string, { title?: string }>
    expect(cloud['events:E'].title, 'E ends before X starts: it waits').toBe('Swim')
    expect(cloud['events:F'].title, 'F does not end: it goes').toBe('Choir (hall)')
  })
})
