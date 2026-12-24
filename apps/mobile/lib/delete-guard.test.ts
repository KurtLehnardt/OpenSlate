/**
 * The PIN rule for deleting household content (issue #366): on every device,
 * deleting a list, a task, an event, a recipe or a photo asks for the Security PIN
 * when one is set (once per unlock window), and asks nothing when no PIN is
 * set (an event of the device's own calendars on a personal device is the
 * one exception). The PIN comes before the "Are you sure?" question. The screens that
 * delete are checked rendered in components/tasks/task-delete-pin.test.tsx,
 * components/lists/list-delete-pin.test.tsx
 * and components/events/event-delete-pin.test.tsx; this file also checks that
 * every delete site goes through this rule.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null }))

const { createUnlockWindow } = await import('./pin-guard')
const { DELETE_PIN_REASONS, confirmDelete, deletePinReason, deleteAccessNow, deleteIsGated, requireDeleteAccess } = await import('./delete-guard')
type DeleteKind = import('./delete-guard').DeleteKind

const ask = vi.fn<(reason: string) => Promise<boolean>>()
let win = createUnlockWindow()
beforeEach(() => {
  ask.mockReset()
  win = createUnlockWindow()
})
const access = (pinSet: boolean) => (kind: DeleteKind, count?: number) => requireDeleteAccess(kind, count, { isPinSet: async () => pinSet, ask, window: win })

describe('requireDeleteAccess', () => {
  it.each(['list', 'task', 'event', 'recipe', 'photo'] as const)('%s: asks for the PIN when one is set, by name', async (kind) => {
    ask.mockResolvedValue(true)
    expect(await access(true)(kind)).toBe(true)
    expect(ask).toHaveBeenCalledWith(DELETE_PIN_REASONS[kind])
  })

  it('the prompt says "photo" for one and "photos" for several', () => {
    expect(deletePinReason('photo')).toBe('Delete photo')
    expect(deletePinReason('photo', 1)).toBe('Delete photo')
    expect(deletePinReason('photo', 3)).toBe('Delete photos')
    expect(deletePinReason('list')).toBe('Delete list')
  })

  it('asks nothing when no PIN is set, and needs no admin profile (unlike restore and erase)', async () => {
    for (const kind of ['list', 'task', 'event', 'recipe', 'photo'] as const) expect(await access(false)(kind)).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it("every delete is gated on every device, except an event of the device's own calendars on a personal device", () => {
    for (const kind of ['list', 'task', 'event', 'recipe', 'photo'] as const) {
      expect(deleteIsGated(kind, { mode: 'personal' })).toBe(true)
      expect(deleteIsGated(kind, { mode: 'shared' })).toBe(true)
    }
    expect(deleteIsGated('event', { deviceCalendar: true, mode: 'personal' })).toBe(false)
    expect(deleteIsGated('event', { deviceCalendar: true, mode: 'shared' })).toBe(true)
  })

  it('a wrong or cancelled PIN refuses', async () => {
    ask.mockResolvedValue(false)
    expect(await access(true)('list')).toBe(false)
  })

  it('one PIN opens the unlock window for the next deletes', async () => {
    ask.mockResolvedValue(true)
    expect(await access(true)('task')).toBe(true)
    expect(await access(true)('event')).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('deleteAccessNow (inside a sheet) never prompts: open with no PIN or an open window, else false', async () => {
    expect(await deleteAccessNow({ isPinSet: async () => false, window: win })).toBe(true)
    expect(await deleteAccessNow({ isPinSet: async () => true, window: win })).toBe(false)
    win.grant()
    expect(await deleteAccessNow({ isPinSet: async () => true, window: win })).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })
})

describe('confirmDelete', () => {
  const alerts: { title: string; buttons: { text: string; style?: string; onPress?: () => void }[] }[] = []
  const alert = (title: string, _m: string, buttons: { text: string; style?: string; onPress?: () => void }[]) => void alerts.push({ title, buttons })
  beforeEach(() => {
    alerts.length = 0
  })

  it('PIN set: the PIN first, then the question, then the delete', async () => {
    const order: string[] = []
    ask.mockImplementation(async () => {
      order.push('pin')
      return true
    })
    const run = vi.fn(() => void order.push('delete'))
    expect(await confirmDelete('list', { title: 'Delete List', message: 'Sure?' }, run, { alert: (...a) => (order.push('question'), alert(...a)), requireAccess: access(true) })).toBe(true)
    expect(order).toEqual(['pin', 'question'])
    expect(alerts[0].buttons.map((b) => [b.text, b.style])).toEqual([['Cancel', 'cancel'], ['Delete', 'destructive']])
    alerts[0].buttons[1].onPress!()
    expect(order).toEqual(['pin', 'question', 'delete'])
  })

  it('the count of the question names the PIN prompt (photos selected in the grid)', async () => {
    ask.mockResolvedValue(false)
    await confirmDelete('photo', { title: 'Delete 3 photos?', message: 'Sure?', count: 3 }, vi.fn(), { alert, requireAccess: access(true) })
    await confirmDelete('photo', { title: 'Delete this photo?', message: 'Sure?', count: 1 }, vi.fn(), { alert, requireAccess: access(true) })
    expect(ask.mock.calls).toEqual([['Delete photos'], ['Delete photo']])
  })

  it('PIN refused: no question, nothing deleted', async () => {
    ask.mockResolvedValue(false)
    const run = vi.fn()
    expect(await confirmDelete('task', { title: 'Delete Task', message: 'Sure?' }, run, { alert, requireAccess: access(true) })).toBe(false)
    expect(alerts).toEqual([])
    expect(run).not.toHaveBeenCalled()
  })

  it('no PIN: straight to the question, as before; Cancel deletes nothing', async () => {
    const run = vi.fn()
    await confirmDelete('recipe', { title: 'Delete Recipe', message: 'Sure?' }, run, { alert, requireAccess: access(false) })
    expect(ask).not.toHaveBeenCalled()
    expect(alerts.map((a) => a.title)).toEqual(['Delete Recipe'])
    alerts[0].buttons[0].onPress?.()
    expect(run).not.toHaveBeenCalled()
  })
})

describe('every delete goes through the PIN rule (source check)', () => {
  const ROOT = resolve(import.meta.dirname, '..')
  const src = (path: string) => readFileSync(resolve(ROOT, path), 'utf8')

  it.each([
    ['components/lists/ListDetail.tsx', /confirmDelete\(\s*'list'/],
    ['components/tasks/TaskCard.tsx', /confirmDelete\(\s*'task'/],
    ['app/task/[id].tsx', /confirmDelete\(\s*'task'/],
    ['app/recipe/index.tsx', /confirmDelete\(\s*'recipe'/],
    ['app/recipe/[id].tsx', /confirmDelete\(\s*'recipe'/],
    ['app/event/[id].tsx', /requireDeleteAccess\(\s*'event'\s*\)/],
    ['components/photos/AlbumPhotosPane.tsx', /confirmDelete\(\s*'photo'/],
    ['components/photos/PhotoViewer.tsx', /requireDeleteAccess\(\s*'photo'\s*\)/],
  ])('%s', (path, call) => {
    const text = src(path)
    expect(text).toMatch(call)
    // No delete question left that skips the rule.
    expect(text).not.toMatch(/Alert\.alert\(\s*'Delete (List|Task|Recipe)'/)
  })

  it('the event sheet and the photo viewer check without a prompt first (a PIN modal cannot open over them)', () => {
    expect(src('app/event/[id].tsx')).toMatch(/await\s+deleteAccessNow\(\)/)
    expect(src('components/photos/PhotoViewer.tsx')).toMatch(/await\s+deleteAccessNow\(\)/)
  })

  it('deletes that were already gated stay gated: album, member, erase all', () => {
    expect(src('components/photos/AlbumPhotosPane.tsx')).toMatch(/requireAdminAccess\(\s*'Delete album'\s*\)/)
    expect(src('app/settings/household.tsx')).toMatch(/requireAdminAccess\(\s*reason,\s*destructive\s*\?\s*\{\s*destructive/)
    expect(src('lib/backup/flows.ts')).toMatch(/const gate: Gate = \{\s*requireAdmin: true,\s*pin: true\s*\}\s+if \(!\(await passGate\(deps,\s*gate,\s*'Erase all data'\)\)\)\s*return null/)
  })
})
