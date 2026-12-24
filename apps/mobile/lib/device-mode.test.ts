/**
 * The shared family display policy (issue #366): who can complete what, on
 * which device mode, with and without a Security PIN; the wall tap and Mark
 * Done routes; the Undo toast copy and timing. Completions run against a real
 * database, through requireAdminAccess with a stand-in PIN check, so "asks for
 * the PIN" means the real gate asked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from './db/migrations'
import { openNodeDriver } from './db/testing/node-driver'

// pin.ts and kv.ts import expo-secure-store (native); the PIN check is a stand-in here.
vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null }))

const { createRepos } = await import('./db/repos/index')
const { householdDayWindow } = await import('./taskDay')
const { createUnlockWindow, requireAdminAccess } = await import('./pin-guard')
const {
  COMPLETION_UNDO_MS,
  COMPLETION_UNDO_SCREEN_READER_MS,
  completionAccess,
  completionToastText,
  completionUndoMs,
  defaultDeviceMode,
  deviceModeNoticeText,
  needsAdmin,
  parseDeviceMode,
  resolveDeviceMode,
  starChangeNeedsAdmin,
  undoCompletionAccess,
  undoneToastText,
} = await import('./device-mode')
const { AdminAccessDeniedError, completeTaskFor, markDoneRoute, skipTaskFor } = await import('./mark-done-for')
const { wallTapRoute } = await import('./task-wall')
type DeviceMode = import('./device-mode').DeviceMode
type Repos = ReturnType<typeof createRepos>

describe('the setting', () => {
  it('parses only the two modes', () => {
    expect(parseDeviceMode('shared')).toBe('shared')
    expect(parseDeviceMode('personal')).toBe('personal')
    expect(parseDeviceMode('wall')).toBeNull()
    expect(parseDeviceMode(null)).toBeNull()
    expect(parseDeviceMode(1)).toBeNull()
  })

  it('defaults an iPad to shared and anything else to personal', () => {
    expect(defaultDeviceMode(true)).toBe('shared')
    expect(defaultDeviceMode(false)).toBe('personal')
  })

  it('an existing install with nothing stored gets the default for its kind, stored, with the one-time notice', () => {
    expect(resolveDeviceMode({ stored: null, noticeStored: null, onboardingComplete: true, isPad: true })).toEqual({ mode: 'shared', notice: true, persist: true })
    expect(resolveDeviceMode({ stored: null, noticeStored: null, onboardingComplete: true, isPad: false })).toEqual({ mode: 'personal', notice: true, persist: true })
    // Junk counts as nothing stored.
    expect(resolveDeviceMode({ stored: 'wall', noticeStored: null, onboardingComplete: true, isPad: false })).toEqual({ mode: 'personal', notice: true, persist: true })
  })

  it('a new install (onboarding not finished) writes nothing and shows no notice: onboarding asks', () => {
    expect(resolveDeviceMode({ stored: null, noticeStored: null, onboardingComplete: false, isPad: true })).toEqual({ mode: 'shared', notice: false, persist: false })
    expect(resolveDeviceMode({ stored: null, noticeStored: null, onboardingComplete: false, isPad: false })).toEqual({ mode: 'personal', notice: false, persist: false })
  })

  it('a stored choice wins on any device; the notice shows only while its flag is set', () => {
    expect(resolveDeviceMode({ stored: 'personal', noticeStored: null, onboardingComplete: true, isPad: true })).toEqual({ mode: 'personal', notice: false, persist: false })
    expect(resolveDeviceMode({ stored: 'shared', noticeStored: '1', onboardingComplete: true, isPad: false })).toEqual({ mode: 'shared', notice: true, persist: false })
  })

  it('the notice names the device and what changed', () => {
    expect(deviceModeNoticeText('shared', true)).toMatch(/^This iPad is now set up as a shared family display\. Children can tick their own chores here without the PIN/)
    expect(deviceModeNoticeText('personal', false)).toMatch(/^This iPhone is set up as a personal device\./)
  })
})

describe('completionAccess (who may credit whom)', () => {
  it('on a shared display every member is free, whoever the stored profile is', () => {
    expect(completionAccess('shared', 'mom', 'ann')).toBe('free')
    expect(completionAccess('shared', null, 'ann')).toBe('free')
    expect(completionAccess('shared', 'ann', 'ann')).toBe('free')
    expect(needsAdmin('free')).toBe(false)
  })
  it('on a personal device yourself is free and anyone else needs admin access (issue #96)', () => {
    expect(completionAccess('personal', 'ann', 'ann')).toBe('self')
    expect(completionAccess('personal', 'mom', 'ann')).toBe('admin')
    expect(completionAccess('personal', null, 'ann')).toBe('admin')
    expect(needsAdmin('self')).toBe(false)
    expect(needsAdmin('admin')).toBe(true)
  })
  it('Undo from the toast is free on a shared display only while the toast is up', () => {
    expect(undoCompletionAccess('shared', true)).toBe('free')
    expect(undoCompletionAccess('shared', false)).toBe('admin')
    expect(undoCompletionAccess('personal', true)).toBe('admin')
  })
})

describe('routes on a shared display', () => {
  const active = ['mom', 'ann', 'bo']
  const anns = { assigned_member_id: 'ann', memberIds: ['ann'] }
  const tap = (over: Partial<Parameters<typeof wallTapRoute>[0]>) =>
    wallTapRoute({ task: anns, columnMemberId: 'ann', done: false, viewerId: 'mom', activeMemberIds: active, deviceMode: 'shared', ...over })

  it("a tap in a member's column completes it for that member at once, whoever the profile is", () => {
    expect(tap({})).toEqual({ kind: 'complete', memberId: 'ann' })
    expect(tap({ viewerId: null })).toEqual({ kind: 'complete', memberId: 'ann' })
    expect(tap({ viewerId: 'bo' })).toEqual({ kind: 'complete', memberId: 'ann' })
  })
  it('a shared chore completes for the column member only', () => {
    const both = { assigned_member_id: 'ann', memberIds: ['ann', 'bo'] }
    expect(tap({ task: both, columnMemberId: 'bo' })).toEqual({ kind: 'complete', memberId: 'bo' })
  })
  it('the Anyone column asks who did it; done, not due and removed members are ignored as before', () => {
    expect(tap({ task: { assigned_member_id: null, memberIds: [] }, columnMemberId: null })).toEqual({ kind: 'sheet', preselectId: null })
    expect(tap({ done: true })).toEqual({ kind: 'ignore', reason: 'done' })
    expect(tap({ dueToday: false })).toEqual({ kind: 'ignore', reason: 'not-due' })
    expect(tap({ columnMemberId: 'ex' })).toEqual({ kind: 'ignore', reason: 'unavailable' })
  })
  it('a personal device keeps the sheet for another member (the PIN rules apply there)', () => {
    expect(tap({ deviceMode: 'personal' })).toEqual({ kind: 'sheet', preselectId: 'ann' })
    expect(tap({ deviceMode: undefined })).toEqual({ kind: 'sheet', preselectId: 'ann' })
    expect(tap({ deviceMode: 'personal', viewerId: 'ann' })).toEqual({ kind: 'complete', memberId: 'ann' })
  })
  it('Mark Done in the list never credits the stored profile silently: it asks who did it', () => {
    expect(markDoneRoute(anns, 'ann', active, 'shared')).toEqual({ kind: 'sheet', preselectId: 'ann' })
    expect(markDoneRoute({ assigned_member_id: null, memberIds: [] }, 'mom', active, 'shared')).toEqual({ kind: 'sheet', preselectId: null })
    expect(markDoneRoute({ assigned_member_id: 'ann', memberIds: ['ann', 'bo'] }, 'mom', active, 'shared')).toEqual({ kind: 'sheet', preselectId: null })
    // Personal: as before.
    expect(markDoneRoute(anns, 'ann', active, 'personal')).toEqual({ kind: 'self' })
  })
})

describe('completing on each device mode, with and without a PIN', () => {
  let db: ReturnType<typeof openNodeDriver>
  let repos: Repos
  const ask = vi.fn<(reason: string) => Promise<boolean>>()

  beforeEach(async () => {
    ask.mockReset()
    db = openNodeDriver()
    await runMigrations(db)
    await db.exec(`
      INSERT INTO households (id, name, timezone) VALUES ('h1', 'Home', 'Pacific/Auckland');
      INSERT INTO members (id, household_id, name, color, sort_order, role) VALUES ('mom', 'h1', 'Mom', '#111', 0, 'admin');
      INSERT INTO members (id, household_id, name, color, sort_order, role) VALUES ('ann', 'h1', 'Ann', '#222', 1, 'child');
      INSERT INTO members (id, household_id, name, color, sort_order, role) VALUES ('bo', 'h1', 'Bo', '#333', 2, 'child');
    `)
    repos = createRepos(db)
  })
  afterEach(() => db.close())

  /** The real gate, with the PIN check and prompt stood in. */
  const gate = (pinSet: boolean, answer = false) => {
    ask.mockResolvedValue(answer)
    const window = createUnlockWindow()
    return (reason: string) => requireAdminAccess(reason, {}, { isPinSet: async () => pinSet, ask, window })
  }
  const deps = (mode: DeviceMode | undefined, actorId: string | null, requireAdmin: (r: string) => Promise<boolean>) => ({
    deviceMode: mode,
    actorId,
    actorIsStored: true,
    activeMemberIds: ['mom', 'ann', 'bo'],
    dayStartIso: householdDayWindow('Pacific/Auckland').startIso,
    requireAdmin,
    alreadyDone: async (taskId: string, memberId: string, sinceIso: string) =>
      (await repos.taskCompletions.listForMember(memberId, { sinceIso })).some((c) => c.task_id === taskId),
    complete: (taskId: string, memberId: string, opts: { onceSinceIso: string; completedBy: string | null }) => repos.tasks.complete(taskId, memberId, opts),
    skip: (taskId: string, memberId: string, opts: { onceSinceIso: string; completedBy: string | null }) =>
      repos.tasks.skip(taskId, memberId, { skippedAt: undefined, ...opts }),
    targetName: 'Ann',
  })
  const annsChore = () => repos.tasks.create({ household_id: 'h1', title: 'Feed the dog', star_value: 2, assigned_member_id: 'ann', memberIds: ['ann'] })

  it('shared display, PIN set: a child is credited with no PIN prompt, and completed_by stays empty', async () => {
    const t = await annsChore()
    const c = await completeTaskFor(t, 'ann', deps('shared', 'mom', gate(true)))
    expect(c).toMatchObject({ member_id: 'ann', stars_earned: 2, completed_by: null })
    expect(ask).not.toHaveBeenCalled()
    expect((await repos.balances.forMember('ann')).balance).toBe(2)
  })

  it('shared display, no PIN: the same, with nothing asked', async () => {
    const t = await annsChore()
    await completeTaskFor(t, 'ann', deps('shared', null, gate(false)))
    expect(ask).not.toHaveBeenCalled()
    expect((await repos.balances.forMember('ann')).balance).toBe(2)
  })

  it('shared display: the backstops still hold (once per day; a non-member of a shared chore is refused)', async () => {
    const t = await annsChore()
    await completeTaskFor(t, 'ann', deps('shared', 'mom', gate(true)))
    expect(await completeTaskFor(t, 'ann', deps('shared', 'mom', gate(true)))).toBeNull()
    const both = await repos.tasks.create({ household_id: 'h1', title: 'Bins', star_value: 1, assigned_member_id: 'ann', memberIds: ['ann', 'bo'] })
    await expect(completeTaskFor(both, 'mom', deps('shared', 'mom', gate(true)))).rejects.toThrow(/Only the members assigned/)
    expect(ask).not.toHaveBeenCalled()
  })

  it('personal device, PIN set: crediting a child asks for the PIN, and a cancelled PIN changes nothing', async () => {
    const t = await annsChore()
    await expect(completeTaskFor(t, 'ann', deps('personal', 'mom', gate(true, false)))).rejects.toBeInstanceOf(AdminAccessDeniedError)
    expect(ask).toHaveBeenCalledWith('Mark done for Ann')
    expect((await repos.balances.forMember('ann')).balance).toBe(0)
    const c = await completeTaskFor(t, 'ann', deps('personal', 'mom', gate(true, true)))
    expect(c).toMatchObject({ member_id: 'ann', completed_by: 'mom' })
  })

  it('personal device, no PIN: crediting a child is open, as before', async () => {
    const t = await annsChore()
    await completeTaskFor(t, 'ann', deps(undefined, 'mom', gate(false)))
    expect(ask).not.toHaveBeenCalled()
    expect((await repos.balances.forMember('ann')).balance).toBe(2)
  })

  it('personal device: crediting yourself never asks', async () => {
    const t = await annsChore()
    await completeTaskFor(t, 'ann', deps('personal', 'ann', gate(true)))
    expect(ask).not.toHaveBeenCalled()
  })

  it('skipping for someone else still asks for the PIN on a shared display (a skip earns nothing, and is a parent action)', async () => {
    const t = await annsChore()
    await expect(skipTaskFor(t, 'ann', deps('shared', 'mom', gate(true, false)))).rejects.toBeInstanceOf(AdminAccessDeniedError)
    expect(ask).toHaveBeenCalledWith('Skip for today for Ann')
  })

  it('Undo takes back exactly the completion, its stars and nothing else', async () => {
    const t = await annsChore()
    const c = await completeTaskFor(t, 'ann', deps('shared', 'mom', gate(true)))
    expect(await repos.tasks.undoCompletion(c!.id)).toBe('removed')
    expect((await repos.balances.forMember('ann')).balance).toBe(0)
    // A second Undo finds nothing to remove.
    expect(await repos.tasks.undoCompletion(c!.id)).toBe('gone')
  })

  it('tick, redeem, Undo: the Undo is refused and the balance stays (a pending reward counts as spent)', async () => {
    const t = await annsChore() // 2 stars
    await repos.tasks.create({ household_id: 'h1', title: 'Old chore', star_value: 3, assigned_member_id: 'ann', memberIds: ['ann'] }).then((old) =>
      repos.tasks.complete(old.id, 'ann', { completedAt: '2026-01-01T00:00:00.000Z' })
    )
    const reward = await repos.rewards.create({ household_id: 'h1', title: 'Ice cream', star_cost: 5 })
    const c = await completeTaskFor(t, 'ann', deps('shared', 'mom', gate(true)))
    expect((await repos.balances.forMember('ann')).balance).toBe(5)
    expect((await repos.rewards.redeem(reward.id, 'ann')).ok).toBe(true)
    expect((await repos.balances.forMember('ann')).balance).toBe(0)

    expect(await repos.tasks.undoCompletion(c!.id)).toBe('spent')
    expect((await repos.balances.forMember('ann')).balance).toBe(0)
    expect(await db.get<{ n: number }>('SELECT count(*) AS n FROM task_completions WHERE id = ?', [c!.id])).toEqual({ n: 1 })
  })

  it('Undo is allowed while the stars are still there after a redemption that left enough', async () => {
    const t = await annsChore() // 2 stars
    await repos.tasks.create({ household_id: 'h1', title: 'Old chore', star_value: 5, assigned_member_id: 'ann', memberIds: ['ann'] }).then((old) =>
      repos.tasks.complete(old.id, 'ann', { completedAt: '2026-01-01T00:00:00.000Z' })
    )
    const reward = await repos.rewards.create({ household_id: 'h1', title: 'Sticker', star_cost: 4 })
    const c = await completeTaskFor(t, 'ann', deps('shared', 'mom', gate(true)))
    await repos.rewards.redeem(reward.id, 'ann') // 7 - 4 = 3 left, Undo takes 2
    expect(await repos.tasks.undoCompletion(c!.id)).toBe('removed')
    expect((await repos.balances.forMember('ann')).balance).toBe(1)
  })

  it('Undo never deletes a skip, or another row of the same member', async () => {
    const t = await annsChore()
    const skip = await repos.tasks.skip(t.id, 'ann', { onceSinceIso: householdDayWindow('Pacific/Auckland').startIso, completedBy: null })
    expect(await repos.tasks.undoCompletion(skip!.id)).toBe('gone')
    expect(await db.get<{ n: number }>('SELECT count(*) AS n FROM task_completions WHERE id = ?', [skip!.id])).toEqual({ n: 1 })

    const other = await repos.tasks.create({ household_id: 'h1', title: 'Bins', star_value: 1, assigned_member_id: 'ann', memberIds: ['ann'] })
    const first = await repos.tasks.complete(other.id, 'ann', { completedAt: '2026-01-01T00:00:00.000Z' })
    const second = await repos.tasks.complete(other.id, 'ann', {})
    expect(await repos.tasks.undoCompletion(first!.id)).toBe('removed')
    // The newer row of the same task and member is kept: Undo is by id.
    expect(await db.all<{ id: string }>('SELECT id FROM task_completions WHERE task_id = ?', [other.id])).toEqual([{ id: second!.id }])
    expect(await repos.tasks.undoCompletion('no-such-row')).toBe('gone')
  })

  it('the completion and its Undo go through the synced tables (change_log rows), like any other completion', async () => {
    const t = await annsChore()
    await db.run('DELETE FROM change_log')
    const c = await completeTaskFor(t, 'ann', deps('shared', 'mom', gate(true)))
    await repos.tasks.undoCompletion(c!.id)
    const log = await db.all<{ table_name: string; op: string }>('SELECT table_name, op FROM change_log ORDER BY seq')
    expect(log.filter((r) => r.table_name === 'task_completions').map((r) => r.op)).toEqual(['I', 'D'])
  })
})

describe('star values on a shared display', () => {
  it('a new task worth stars, or a changed star value, needs admin access on a shared display only', () => {
    expect(starChangeNeedsAdmin('shared', null, 1)).toBe(true)
    expect(starChangeNeedsAdmin('shared', null, 0)).toBe(false)
    expect(starChangeNeedsAdmin('shared', 2, 50)).toBe(true)
    expect(starChangeNeedsAdmin('shared', 2, 1)).toBe(true)
    expect(starChangeNeedsAdmin('shared', 2, 2)).toBe(false) // a title or schedule edit is everyday
    expect(starChangeNeedsAdmin('personal', null, 5)).toBe(false)
    expect(starChangeNeedsAdmin('personal', 2, 50)).toBe(false)
  })
})

describe('the Undo toast', () => {
  it("says whose chore it was", () => {
    expect(completionToastText('Ann', 'Feed the dog')).toBe('Ann: Feed the dog done')
    expect(completionToastText(undefined, ' ')).toBe('Someone: Task done')
    expect(undoneToastText('Ann', 'Feed the dog', 'removed')).toBe('Feed the dog is not done for Ann')
    expect(undoneToastText('Ann', 'Feed the dog', 'gone')).toMatch(/Nothing to undo/)
    expect(undoneToastText('Ann', 'Feed the dog', 'spent')).toBe('Ann already spent these stars.')
  })
  it('stays 8 seconds, and longer with VoiceOver on', () => {
    expect(COMPLETION_UNDO_MS).toBe(8_000)
    expect(completionUndoMs(false)).toBe(COMPLETION_UNDO_MS)
    expect(completionUndoMs(true)).toBe(COMPLETION_UNDO_SCREEN_READER_MS)
    expect(COMPLETION_UNDO_SCREEN_READER_MS).toBeGreaterThan(COMPLETION_UNDO_MS)
  })
})
