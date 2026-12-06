import { describe, expect, it } from 'vitest'
import { createTapRouter, notificationTapTarget } from './tap-route'

const response = (id: string, data: unknown, date = 1) => ({
  actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
  notification: { date, request: { identifier: id, content: { data } } },
})

describe('notificationTapTarget', () => {
  it('prefers data.url, then the event id', () => {
    expect(notificationTapTarget({ url: '/(tabs)/tasks' })).toBe('/(tabs)/tasks')
    expect(notificationTapTarget({ eventId: 'e1', url: '/event/e1' })).toBe('/event/e1')
    expect(notificationTapTarget({ eventId: 'e 1' })).toBe('/event/e%201')
  })

  it('ignores missing, non-object or non-route data', () => {
    expect(notificationTapTarget(undefined)).toBeNull()
    expect(notificationTapTarget('x')).toBeNull()
    expect(notificationTapTarget({})).toBeNull()
    expect(notificationTapTarget({ url: 'https://evil.example' })).toBeNull()
  })
})

describe('createTapRouter', () => {
  it('routes a response once and ignores replays (cold start + listener)', () => {
    const route = createTapRouter()
    const r = response('n1', { url: '/event/e1' })
    expect(route(r)).toBe('/event/e1')
    expect(route(r)).toBeNull()
    expect(route({ ...r })).toBeNull()
  })

  it('routes a later delivery of the same identifier', () => {
    const route = createTapRouter()
    expect(route(response('n1', { url: '/a' }, 1))).toBe('/a')
    expect(route(response('n1', { url: '/a' }, 2))).toBe('/a')
  })

  it('returns null for no response', () => {
    expect(createTapRouter()(null)).toBeNull()
  })
})
