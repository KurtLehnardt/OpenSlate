import { describe, expect, it } from 'vitest'
import { icsEventRoute, parseIcsKey, routeForIcsEvent } from './key'

describe('R5.4 the route of a subscribed event', () => {
  it('round-trips a key, including a UID with colons', () => {
    const key = 'ics:sub-1:uid:with:colons@example.invalid:2026-12-01T15:00:00.000Z'
    expect(parseIcsKey(key)).toEqual({ sourceId: 'sub-1', uid: 'uid:with:colons@example.invalid', startISO: '2026-12-01T15:00:00.000Z' })
    expect(icsEventRoute(key)).toBe(`/event/external?key=${encodeURIComponent(key)}`)
  })

  it('rejects other keys', () => {
    expect(parseIcsKey('device:cal:ev:2026-12-01T15:00:00.000Z')).toBeNull()
    expect(parseIcsKey('ics:sub:uid')).toBeNull()
  })

  it('routeForIcsEvent uses the key only', () => {
    expect(routeForIcsEvent({ key: 'ics:s:u:2026-12-01T15:00:00.000Z' } as never)).toContain('key=ics')
  })
})
