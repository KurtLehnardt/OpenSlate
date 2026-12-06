import { describe, expect, it, vi } from 'vitest'
import type { PlannedNotification } from './planner'
import { createScheduler, type NotificationsModule } from './scheduler'

const DATE = 'date'
function fakeModule(over: Partial<NotificationsModule> = {}) {
  const calls: string[] = []
  const mod: NotificationsModule = {
    SchedulableTriggerInputTypes: { DATE },
    getPermissionsAsync: vi.fn(async () => ({ granted: true, status: 'granted' })),
    requestPermissionsAsync: vi.fn(async () => ({ granted: true, status: 'granted' })),
    setNotificationHandler: vi.fn(),
    cancelAllScheduledNotificationsAsync: vi.fn(async () => void calls.push('cancel')),
    scheduleNotificationAsync: vi.fn(async (r) => (calls.push(`schedule:${r.identifier}`), r.identifier ?? '')),
    ...over,
  }
  return { mod, calls }
}
const n = (id: string, at: string): PlannedNotification => ({
  id,
  fireAt: new Date(at),
  title: id,
  body: 'b',
  data: { kind: 'event', eventId: id, url: `/event/${id}` },
})

describe('scheduler', () => {
  it('cancels everything then schedules date triggers in order', async () => {
    const { mod, calls } = fakeModule()
    const s = createScheduler(() => mod)
    const res = await s.schedulePlan([n('a', '2026-01-16T10:00:00Z'), n('b', '2026-01-16T11:00:00Z')])
    expect(res).toEqual({ permission: 'granted', scheduled: 2, failed: 0 })
    expect(calls).toEqual(['cancel', 'schedule:a', 'schedule:b'])
    expect(mod.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: { type: DATE, date: new Date('2026-01-16T10:00:00Z') } })
    )
  })

  it('never asks for permission while scheduling, and touches nothing when not granted', async () => {
    const { mod } = fakeModule({ getPermissionsAsync: vi.fn(async () => ({ granted: false, canAskAgain: true, status: 'undetermined' })) })
    const s = createScheduler(() => mod)
    const res = await s.schedulePlan([n('a', '2026-01-16T10:00:00Z')])
    expect(res).toEqual({ permission: 'undetermined', scheduled: 0, failed: 0 })
    expect(mod.requestPermissionsAsync).not.toHaveBeenCalled()
    expect(mod.cancelAllScheduledNotificationsAsync).not.toHaveBeenCalled()
  })

  it('reports denied and does not re-prompt after a denial', async () => {
    const { mod } = fakeModule({ getPermissionsAsync: vi.fn(async () => ({ granted: false, canAskAgain: false, status: 'denied' })) })
    const s = createScheduler(() => mod)
    expect(await s.getPermission()).toBe('denied')
    expect(await s.requestPermission()).toBe('denied')
    expect(mod.requestPermissionsAsync).not.toHaveBeenCalled()
  })

  it('requestPermission prompts when undetermined', async () => {
    const { mod } = fakeModule({ getPermissionsAsync: vi.fn(async () => ({ granted: false, canAskAgain: true, status: 'undetermined' })) })
    const s = createScheduler(() => mod)
    expect(await s.requestPermission()).toBe('granted')
    expect(mod.requestPermissionsAsync).toHaveBeenCalledTimes(1)
  })

  it('counts a failed schedule and carries on', async () => {
    const { mod } = fakeModule({
      scheduleNotificationAsync: vi.fn(async (r) => {
        if (r.identifier === 'a') throw new Error('boom')
        return 'x'
      }),
    })
    const s = createScheduler(() => mod)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const res = await s.schedulePlan([n('a', '2026-01-16T10:00:00Z'), n('b', '2026-01-16T11:00:00Z')])
    spy.mockRestore()
    expect(res).toMatchObject({ scheduled: 1, failed: 1 })
  })

  it('is unavailable (not a crash) without the native module', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const s = createScheduler(() => {
      throw new Error('no native module')
    })
    expect(await s.getPermission()).toBe('unavailable')
    expect(await s.schedulePlan([])).toEqual({ permission: 'unavailable', scheduled: 0, failed: 0 })
    s.installForegroundHandler()
    warn.mockRestore()
  })

  it('installs the foreground handler once, showing banners', async () => {
    const { mod } = fakeModule()
    const s = createScheduler(() => mod)
    s.installForegroundHandler()
    s.installForegroundHandler()
    expect(mod.setNotificationHandler).toHaveBeenCalledTimes(1)
    const behavior = await (mod.setNotificationHandler as ReturnType<typeof vi.fn>).mock.calls[0][0].handleNotification()
    expect(behavior).toMatchObject({ shouldShowBanner: true, shouldPlaySound: true })
  })

  it('serialises overlapping plans', async () => {
    const order: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { mod } = fakeModule({
      cancelAllScheduledNotificationsAsync: vi.fn(async () => {
        order.push('cancel')
        if (order.length === 1) await gate
      }),
      scheduleNotificationAsync: vi.fn(async (r) => (order.push(`s:${r.identifier}`), '')),
    })
    const s = createScheduler(() => mod)
    const p1 = s.schedulePlan([n('a', '2026-01-16T10:00:00Z')])
    const p2 = s.schedulePlan([n('b', '2026-01-16T10:00:00Z')])
    await Promise.resolve()
    release()
    await Promise.all([p1, p2])
    expect(order).toEqual(['cancel', 's:a', 'cancel', 's:b'])
  })
})
