import { describe, expect, it, vi } from 'vitest'
import { candidateDays, deviceEventToExisting, loadExistingKeys } from './existing'
import { duplicateKey } from './review'

describe('candidateDays', () => {
  it('lists each start day once, in order', () => {
    expect(candidateDays([{ date: '2026-03-05' }, { date: '2026-03-03' }, { date: '2026-03-05' }])).toEqual(['2026-03-03', '2026-03-05'])
  })
})

describe('loadExistingKeys', () => {
  it('asks for one day at a time, so a schedule spread over a year does not read the whole year', async () => {
    const local = vi.fn(async () => [])
    await loadExistingKeys(['2026-03-03', '2026-11-20'], { local })
    expect(local.mock.calls).toEqual([
      ['2026-03-03T00:00:00', '2026-03-04T00:00:00'],
      ['2026-11-20T00:00:00', '2026-11-21T00:00:00'],
    ])
  })

  it('reads the chosen device calendar as well as OpenSlate', async () => {
    const keys = await loadExistingKeys(['2026-03-05'], {
      local: async () => [{ title: 'A', start_time: '2026-03-05T10:00:00' }],
      device: async (day, next) => {
        expect([day, next]).toEqual(['2026-03-05', '2026-03-06'])
        return [{ title: 'PTA Meeting', start_time: '2026-03-05T18:30:00' }]
      },
    })
    expect(keys.has(duplicateKey('a', '2026-03-05T10:00:00'))).toBe(true)
    expect(keys.has(duplicateKey('pta meeting', '2026-03-05T18:30:00'))).toBe(true)
  })

  it('does not call a device reader when none is given (OpenSlate is the target)', async () => {
    const keys = await loadExistingKeys(['2026-03-05'], { local: async () => [] })
    expect(keys.size).toBe(0)
  })

  it('skips a reader that fails and keeps what the other found', async () => {
    const keys = await loadExistingKeys(['2026-03-05'], {
      local: async () => {
        throw new Error('db')
      },
      device: async () => [{ title: 'B', start_time: '2026-03-05T09:00:00' }],
    })
    expect(keys.has(duplicateKey('b', '2026-03-05T09:00:00'))).toBe(true)
  })
})

describe('deviceEventToExisting', () => {
  it('writes a timed event on the household wall clock', () => {
    expect(deviceEventToExisting({ title: 'Game', startDate: '2026-03-05T18:30:00Z' }, 'America/Denver')).toEqual({
      title: 'Game', start_time: '2026-03-05T11:30:00',
    })
  })
  it('writes an all-day event at midnight of its day', () => {
    const d = new Date(2026, 2, 5, 0, 0, 0)
    expect(deviceEventToExisting({ title: 'Picture Day', startDate: d, allDay: true }, 'America/Denver')).toEqual({
      title: 'Picture Day', start_time: '2026-03-05T00:00:00',
    })
  })
  it('ignores an event with no readable start', () => {
    expect(deviceEventToExisting({ title: 'x', startDate: 'nope' }, 'America/Denver')).toBeNull()
  })
})
