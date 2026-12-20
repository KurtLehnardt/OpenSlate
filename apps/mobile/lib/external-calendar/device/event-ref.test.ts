import { describe, expect, it } from 'vitest'
import { encodeEventRef, isDeviceEventRef, parseEventRef } from './event-ref'

describe('event reference for the detail route (R6.1)', () => {
  it('round trips an id with characters that would break a key', () => {
    const ref = encodeEventRef({ eventId: 'ABC:12/RID=3|x~y', start: '2026-12-21T22:00:00.000Z' })
    expect(isDeviceEventRef(ref)).toBe(true)
    expect(parseEventRef(ref)).toEqual({ eventId: 'ABC:12/RID=3|x~y', start: '2026-12-21T22:00:00.000Z' })
  })

  it('survives the route encoding', () => {
    const ref = encodeEventRef({ eventId: 'E:1/2', start: '2026-12-21T22:00:00.000Z' })
    expect(parseEventRef(decodeURIComponent(encodeURIComponent(ref)))).not.toBeNull()
  })

  it('does not mistake an OpenSlate event id for a device event', () => {
    expect(isDeviceEventRef('3f2c1d9e-1111-4222-8333-444455556666')).toBe(false)
    expect(isDeviceEventRef('3f2c~20261221T220000')).toBe(false)
    expect(isDeviceEventRef(undefined)).toBe(false)
  })

  it('returns null for a damaged reference instead of throwing', () => {
    expect(parseEventRef('ek:{oops')).toBeNull()
    expect(parseEventRef('ek:{"e":1}')).toBeNull()
    expect(parseEventRef('plain')).toBeNull()
  })
})
