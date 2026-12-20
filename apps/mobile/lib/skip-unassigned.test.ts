/** Review finding M4 (PR #262): a skip on an unassigned chore handles it only for the skipper, and an admin can undo any skip. */
import { describe, expect, it, vi } from 'vitest'
import { AdminAccessDeniedError, undoSkipFor, undoSkipLabel, undoSkipTargets } from './mark-done-for'
import { buildBoard } from './task-board'
import { isSkippedFor, memberProgress } from './task-progress'
import { completionState } from './tasks-segment'
import { buildWallColumns } from './task-wall'
import { parseWallClock } from './wallclock'

const TZ = 'America/New_York'
const NOW = parseWallClock('2026-12-19T10:00:00', TZ)
const skip = (member: string) => ({ member_id: member, completed_at: NOW.toISOString(), status: 'skipped' as const })
const done = (member: string) => ({ member_id: member, completed_at: NOW.toISOString(), status: 'done' as const })

const anyone = (completions: Array<ReturnType<typeof skip> | ReturnType<typeof done>>) => ({
  id: 'u',
  assigned_member_id: null,
  memberIds: null,
  category: null,
  recurrence: null,
  created_at: '2026-12-01T12:00:00.000Z',
  time_block: null,
  due_date: null,
  due_time: null,
  end_date: null,
  repeat_mode: 'schedule' as const,
  repeat_every_days: null,
  completions,
  lastDoneAt: null,
})
const today = (by: string[], skipped: string[]) => ({ isCompletedToday: by.length > 0, completedTodayBy: by, skippedTodayBy: skipped })
const ACTIVE = ['ann', 'bo']

describe('a skip on an unassigned chore', () => {
  it('handles it for the skipper only', () => {
    const t = { assigned_member_id: null, memberIds: null, category: null, ...today(['ann'], ['ann']) }
    expect(completionState(t, 'ann', ACTIVE).done).toBe(true)
    expect(completionState(t, 'bo', ACTIVE).done).toBe(false)
    expect(completionState(t, null, ACTIVE).done).toBe(false)
    expect(isSkippedFor(t, 'ann', ACTIVE)).toBe(true)
    expect(isSkippedFor(t, 'bo', ACTIVE)).toBe(false)
  })

  it('a completion by anyone still handles it for everyone', () => {
    const t = { assigned_member_id: null, memberIds: null, category: null, ...today(['ann', 'bo'], ['ann']) }
    expect(completionState(t, 'bo', ACTIVE).done).toBe(true)
    expect(completionState(t, 'ann', ACTIVE).done).toBe(true)
    expect(isSkippedFor(t, 'ann', ACTIVE)).toBe(false)
  })

  it('a single-assignee chore skipped by its member is handled for everyone, as before', () => {
    const t = { assigned_member_id: 'ann', memberIds: ['ann'], category: null, ...today(['ann'], ['ann']) }
    expect(completionState(t, 'bo', ACTIVE).done).toBe(true)
  })

  it('stays on the board, the progress bars and the Anyone column for the others', () => {
    const task = anyone([skip('ann')])
    const input = { scope: 'now' as const, block: 'morning' as const, today: '2026-12-19', tz: TZ, now: NOW, activeMemberIds: ACTIVE }
    const forBo = buildBoard([task], { ...input, viewerId: 'bo' })[0].board
    const forAnn = buildBoard([task], { ...input, viewerId: 'ann' })[0].board
    expect([forBo.done, forBo.skipped]).toEqual([false, false])
    expect([forAnn.done, forAnn.skipped]).toEqual([true, true])
    const cols = buildWallColumns([task], [{ id: 'ann', name: 'Ann' }, { id: 'bo', name: 'Bo' }], TZ, NOW, undefined, { scope: 'now', block: 'morning', today: '2026-12-19' })
    const col = cols.find((c) => c.id === 'anyone')!
    expect(col.items[0]).toMatchObject({ done: false, skipped: false })
    expect(col.done).toBe(0)
    // Nobody's progress bar counts an unassigned chore.
    expect(memberProgress([task], [{ id: 'ann', name: 'Ann' }], TZ, NOW)[0].total).toBe(0)
    // A completion by Bo hands it over for everyone.
    const doneByBo = anyone([skip('ann'), done('bo')])
    expect(buildBoard([doneByBo], { ...input, viewerId: 'ann' })[0].board.done).toBe(true)
  })
})

describe('undoing a skip', () => {
  it('lists every active member with a skip, the viewer first', () => {
    const task = { skippedTodayBy: ['bo', 'ann', 'gone'] }
    expect(undoSkipTargets(task, 'ann', ['ann', 'bo'])).toEqual(['ann', 'bo'])
    expect(undoSkipTargets(task, null, ['ann', 'bo'])).toEqual(['bo', 'ann'])
    expect(undoSkipTargets({}, 'ann', ['ann'])).toEqual([])
    expect(undoSkipLabel('ann', 'ann', 'Ann')).toBe('Undo skip')
    expect(undoSkipLabel('bo', 'ann', 'Bo')).toBe('Undo skip for Bo')
  })

  it('your own skip needs no PIN', async () => {
    const requireAdmin = vi.fn(async () => false)
    const unskip = vi.fn(async () => true)
    expect(await undoSkipFor('t', 'ann', { actorId: 'ann', requireAdmin, unskip })).toBe(true)
    expect(requireAdmin).not.toHaveBeenCalled()
    expect(unskip).toHaveBeenCalledWith('t', 'ann')
  })

  it("someone else's skip asks for the PIN and changes nothing when it is refused", async () => {
    const unskip = vi.fn(async () => true)
    const requireAdmin = vi.fn(async () => false)
    await expect(undoSkipFor('t', 'bo', { actorId: 'ann', requireAdmin, unskip, targetName: 'Bo' })).rejects.toBeInstanceOf(AdminAccessDeniedError)
    expect(requireAdmin).toHaveBeenCalledWith('Undo skip for Bo')
    expect(unskip).not.toHaveBeenCalled()
  })

  it("an admin who enters the PIN undoes someone else's skip, also with nobody picked on the device", async () => {
    const unskip = vi.fn(async () => true)
    const requireAdmin = vi.fn(async () => true)
    expect(await undoSkipFor('t', 'bo', { actorId: 'ann', requireAdmin, unskip })).toBe(true)
    expect(await undoSkipFor('t', 'bo', { actorId: null, requireAdmin, unskip })).toBe(true)
    expect(requireAdmin).toHaveBeenCalledTimes(2)
    expect(unskip).toHaveBeenCalledTimes(2)
  })
})
