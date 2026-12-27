import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribe } from '../db/bus'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import { contrastRatio, readableOnLoose } from '../../theme/color-math'

vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  deleteItemAsync: async () => undefined,
}))

const { createRepos } = await import('../db/repos')
const { MEMBER_COLORS } = await import('../member-colors')
const { createUnlockWindow } = await import('../pin-guard')
const {
  LAST_ADMIN_OTHER_MESSAGE,
  LAST_ADMIN_SELF_MESSAGE,
  MEMBER_NAME_MAX,
  LAST_ADMIN_REMOVE_MESSAGE,
  MemberEditError,
  editMember,
  graphemeCount,
  lastAdminViolation,
  removeMember,
  resolveMemberColor,
  validateMemberName,
} = await import('./edit-member')

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>
let hid: string
let emitted: string[]
let unsubscribe: () => void

const flush = () => new Promise<void>((r) => setTimeout(r, 0))
const open = async () => true
const closed = async () => false
const [C0, C1, C2] = MEMBER_COLORS

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  hid = (await repos.households.create({ name: 'Home' })).id
  await flush()
  emitted = []
  unsubscribe = subscribe((t) => emitted.push(t))
})
afterEach(() => {
  unsubscribe()
  db.close()
})

const add = (name: string, role: 'admin' | 'member' | 'child' = 'member', color: string = C0) =>
  repos.members.create({ household_id: hid, name, color, role })
const changeLog = () =>
  db.all<{ table_name: string; row_id: string; op: string }>(
    `SELECT table_name, row_id, op FROM change_log WHERE table_name = 'members' ORDER BY seq`
  )

describe('validateMemberName', () => {
  it('trims and requires something', () => {
    expect(validateMemberName('  Ann  ')).toEqual({ ok: true, name: 'Ann' })
    expect(validateMemberName('   ')).toMatchObject({ ok: false })
    expect(validateMemberName('')).toMatchObject({ ok: false })
  })
  it('caps the length at MEMBER_NAME_MAX (counting characters, not UTF-16 units)', () => {
    expect(validateMemberName('a'.repeat(MEMBER_NAME_MAX))).toMatchObject({ ok: true })
    expect(validateMemberName('a'.repeat(MEMBER_NAME_MAX + 1))).toMatchObject({ ok: false })
    expect(validateMemberName('\u{1F600}'.repeat(MEMBER_NAME_MAX))).toMatchObject({ ok: true })
  })
  it('refuses control characters, inner ones included', () => {
    for (const bad of ['A\nB', 'A\tB', 'A\u0000B', 'A\u001BB', 'A\u007FB', 'A\u0085B', 'A\u2028B']) {
      expect(validateMemberName(bad)).toMatchObject({ ok: false })
    }
  })
  it('refuses invisible characters: zero-width, bidi, word joiner, BOM, tags, filler letters, blanks', () => {
    const bad: Record<string, string> = {
      zeroWidthSpace: '\u200B',
      bidiOverride: '\u202Eevil',
      bidiIsolate: 'A\u2066B',
      leftToRightMark: 'A\u200EB',
      wordJoiner: 'A\u2060B',
      bom: 'A\uFEFFB',
      tag: 'A\u{E0041}B',
      hangulFiller: '\u3164',
      hangulFillerInside: 'A\u3164B',
      brailleBlank: '\u2800',
      graphemeJoiner: 'A\u034FB',
      privateUse: 'A\uE000B',
    }
    for (const [k, v] of Object.entries(bad)) expect(validateMemberName(v), k).toMatchObject({ ok: false })
  })
  it('needs at least one visible character', () => {
    for (const v of ['\u00A0', '\u2003 \u3000', '\u0301', ' \u0301\u0301 ', '\u200D', '\u200C']) {
      expect(validateMemberName(v), JSON.stringify(v)).toMatchObject({ ok: false })
    }
  })
  it('allows a joiner between two characters (emoji sequences, Persian) but not first, last or doubled', () => {
    expect(validateMemberName('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}')).toMatchObject({ ok: true })
    expect(validateMemberName('\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645')).toMatchObject({ ok: true })
    for (const v of ['\u200DA', 'A\u200D', 'A\u200D\u200DB', 'A \u200D B', 'A\u200C\u200DB']) {
      expect(validateMemberName(v), JSON.stringify(v)).toMatchObject({ ok: false })
    }
  })
  it('counts graphemes: combining marks, ZWJ emoji and flags are one character each', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
    expect(validateMemberName(family.repeat(MEMBER_NAME_MAX))).toMatchObject({ ok: true })
    expect(validateMemberName(family.repeat(MEMBER_NAME_MAX + 1))).toMatchObject({ ok: false })
    expect(validateMemberName('e\u0301'.repeat(MEMBER_NAME_MAX))).toMatchObject({ ok: true })
    expect(validateMemberName('e\u0301'.repeat(MEMBER_NAME_MAX + 1))).toMatchObject({ ok: false })
  })
  it('graphemeCount falls back to an approximation when Intl.Segmenter is missing (Hermes)', () => {
    const intl = Intl as unknown as { Segmenter?: unknown }
    const real = intl.Segmenter
    const samples: [string, number][] = [
      ['abc', 3],
      ['e\u0301e\u0301', 2],
      ['\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', 1],
      ['\u{1F44D}\u{1F3FD}', 1],
      ['\u2764\uFE0F', 1],
      ['\u{1F1FA}\u{1F1F8}\u{1F1E9}\u{1F1EA}', 2],
    ]
    try {
      intl.Segmenter = undefined
      for (const [text, n] of samples) expect(graphemeCount(text), JSON.stringify(text)).toBe(n)
    } finally {
      intl.Segmenter = real
    }
    for (const [text, n] of samples) expect(graphemeCount(text), JSON.stringify(text)).toBe(n)
  })
  it('skipLength lets an already stored long name through, but nothing else', () => {
    const long = 'x'.repeat(MEMBER_NAME_MAX + 10)
    expect(validateMemberName(long)).toMatchObject({ ok: false })
    expect(validateMemberName(long, { skipLength: true })).toMatchObject({ ok: true })
    expect(validateMemberName('A\u200BB', { skipLength: true })).toMatchObject({ ok: false })
  })
  it('allows a duplicate-looking or accented name (nothing else is checked)', () => {
    expect(validateMemberName("Zoë O'Neil-Smith")).toEqual({ ok: true, name: "Zoë O'Neil-Smith" })
  })
})

describe('resolveMemberColor', () => {
  it('accepts every palette colour, any case, and returns the palette spelling', () => {
    for (const c of MEMBER_COLORS) expect(resolveMemberColor(c.toLowerCase(), null)).toBe(c)
  })
  it('refuses a colour outside the palette, but keeps the member current one', () => {
    expect(resolveMemberColor('#123456', null)).toBeNull()
    expect(resolveMemberColor('red', '#abcdef')).toBeNull()
    expect(resolveMemberColor('#ABCDEF', '#abcdef')).toBe('#abcdef')
  })
  it('every palette colour carries readable text, as the avatar initial does', () => {
    for (const c of MEMBER_COLORS) expect(contrastRatio(readableOnLoose(c), c)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('lastAdminViolation', () => {
  const m = (id: string, role: 'admin' | 'member' | 'child') => ({ id, role })
  it('refuses demoting the only admin, with a self-specific message', () => {
    const members = [m('a', 'admin'), m('b', 'member')]
    expect(lastAdminViolation(members, 'a', 'member', 'a')).toBe(LAST_ADMIN_SELF_MESSAGE)
    expect(lastAdminViolation(members, 'a', 'child', 'b')).toBe(LAST_ADMIN_OTHER_MESSAGE)
  })
  it('allows it when another admin exists, when keeping admin, or for a non-admin target', () => {
    expect(lastAdminViolation([m('a', 'admin'), m('b', 'admin')], 'a', 'member', 'a')).toBeNull()
    expect(lastAdminViolation([m('a', 'admin')], 'a', 'admin', 'a')).toBeNull()
    expect(lastAdminViolation([m('a', 'admin'), m('b', 'member')], 'b', 'child', 'a')).toBeNull()
  })
})

describe('editMember', () => {
  it('an admin edits name, colour and role of another member; change_log and the bus see it', async () => {
    const admin = await add('Mom', 'admin')
    const kid = await add('Tim', 'member', C0)
    await db.run('DELETE FROM change_log')
    await flush()
    emitted.length = 0
    const updated = await editMember(repos, { id: kid.id, name: '  Timothy ', color: C1.toLowerCase(), role: 'child' }, { actorId: admin.id, hasAdminAccess: open })
    expect(updated).toMatchObject({ id: kid.id, name: 'Timothy', color: C1, role: 'child' })
    expect((await repos.members.get(kid.id))!.name).toBe('Timothy')
    expect(await changeLog()).toEqual([{ table_name: 'members', row_id: kid.id, op: 'U' }])
    await flush()
    expect(emitted).toEqual(['members'])
  })

  it('refuses a non-admin call (gate closed) and changes nothing', async () => {
    const admin = await add('Mom', 'admin')
    const kid = await add('Tim', 'child')
    await db.run('DELETE FROM change_log')
    await flush()
    emitted.length = 0
    const attempt = editMember(repos, { id: admin.id, name: 'Hacked', color: C1, role: 'child' }, { actorId: kid.id, hasAdminAccess: closed })
    await expect(attempt).rejects.toMatchObject({ code: 'denied' })
    await expect(attempt).rejects.toBeInstanceOf(MemberEditError)
    expect(await repos.members.get(admin.id)).toMatchObject({ name: 'Mom', role: 'admin', color: C0 })
    expect(await changeLog()).toEqual([])
    await flush()
    expect(emitted).toEqual([])
  })

  it('the gate failing or throwing counts as denied', async () => {
    const a = await add('Mom', 'admin')
    const b = await add('Tim')
    const input = { id: b.id, name: 'X', color: C0, role: 'member' as const }
    await expect(editMember(repos, input, { actorId: a.id, hasAdminAccess: async () => { throw new Error('keychain') } })).rejects.toMatchObject({ code: 'denied' })
    expect((await repos.members.get(b.id))!.name).toBe('Tim')
  })

  it('uses the real PIN gate by default: PIN set and the unlock window closed refuses, open allows', async () => {
    const { hasAdminAccessNow } = await import('../pin-guard')
    const win = createUnlockWindow()
    const a = await add('Mom', 'admin')
    const b = await add('Tim')
    const gate = () => hasAdminAccessNow({ isPinSet: async () => true, window: win })
    const input = { id: b.id, name: 'Timmy', color: C0, role: 'member' as const }
    await expect(editMember(repos, input, { actorId: a.id, hasAdminAccess: gate })).rejects.toMatchObject({ code: 'denied' })
    win.grant()
    await expect(editMember(repos, input, { actorId: a.id, hasAdminAccess: gate })).resolves.toMatchObject({ name: 'Timmy' })
    // No PIN set: open.
    const noPin = () => hasAdminAccessNow({ isPinSet: async () => false, window: createUnlockWindow() })
    await expect(editMember(repos, { ...input, name: 'Tim' }, { actorId: a.id, hasAdminAccess: noPin })).resolves.toMatchObject({ name: 'Tim' })
  })

  it('with no explicit gate it still asks the default one (not skipped by omission)', async () => {
    // expo-secure-store is mocked with no PIN: hasAdminAccessNow reads "no PIN" and opens.
    const a = await add('Mom', 'admin')
    const b = await add('Tim')
    await expect(editMember(repos, { id: b.id, name: 'T', color: C0, role: 'member' }, { actorId: a.id })).resolves.toMatchObject({ name: 'T' })
  })

  it('a self-edit that keeps the role works with a PIN set and the unlock window closed; role change and others still ask', async () => {
    const { hasAdminAccessNow } = await import('../pin-guard')
    const win = createUnlockWindow()
    const gate = () => hasAdminAccessNow({ isPinSet: async () => true, window: win })
    const a = await add('Mom', 'admin')
    const b = await add('Dad', 'admin')
    const own = await editMember(repos, { id: a.id, name: 'Mama', color: C2, role: 'admin' }, { actorId: a.id, hasAdminAccess: gate })
    expect(own).toMatchObject({ name: 'Mama', color: C2 })
    await expect(editMember(repos, { id: a.id, name: 'Mama', color: C2, role: 'member' }, { actorId: a.id, hasAdminAccess: gate })).rejects.toMatchObject({ code: 'denied' })
    await expect(editMember(repos, { id: b.id, name: 'Pa', color: C0, role: 'admin' }, { actorId: a.id, hasAdminAccess: gate })).rejects.toMatchObject({ code: 'denied' })
    win.grant()
    await expect(editMember(repos, { id: b.id, name: 'Pa', color: C0, role: 'admin' }, { actorId: a.id, hasAdminAccess: gate })).resolves.toMatchObject({ name: 'Pa' })
  })

  it('with no PIN set the default gate needs an admin profile to edit others or change a role', async () => {
    const admin = await add('Mom', 'admin')
    await add('Dad', 'admin')
    const kid = await add('Tim', 'child')
    // A child promoting themselves, no PIN: refused.
    await expect(editMember(repos, { id: kid.id, name: 'Tim', color: C0, role: 'admin' }, { actorId: kid.id })).rejects.toMatchObject({ code: 'denied' })
    expect((await repos.members.get(kid.id))!.role).toBe('child')
    // A child renaming and demoting an admin: refused.
    await expect(editMember(repos, { id: admin.id, name: 'Hacked', color: C0, role: 'child' }, { actorId: kid.id })).rejects.toMatchObject({ code: 'denied' })
    expect(await repos.members.get(admin.id)).toMatchObject({ name: 'Mom', role: 'admin' })
    // No stored profile (fallback only): refused. A soft-deleted actor too.
    await expect(editMember(repos, { id: kid.id, name: 'T', color: C0, role: 'child' }, { actorId: null })).rejects.toMatchObject({ code: 'denied' })
    const gone = await add('Old', 'admin')
    await repos.members.softDelete(gone.id)
    await expect(editMember(repos, { id: kid.id, name: 'T', color: C0, role: 'child' }, { actorId: gone.id })).rejects.toMatchObject({ code: 'denied' })
    // The child may still rename and recolour themselves.
    await expect(editMember(repos, { id: kid.id, name: 'Timmy', color: C1, role: 'child' }, { actorId: kid.id })).resolves.toMatchObject({ name: 'Timmy', color: C1 })
    // An admin profile may edit others.
    await expect(editMember(repos, { id: kid.id, name: 'Tim', color: C1, role: 'member' }, { actorId: admin.id })).resolves.toMatchObject({ role: 'member' })
  })

  it('editing yourself needs no gate, but a role change does', async () => {
    const a = await add('Mom', 'admin')
    const b = await add('Dad', 'admin')
    const selfEdit = await editMember(repos, { id: a.id, name: 'Mama', color: C2, role: 'admin' }, { actorId: a.id, hasAdminAccess: closed })
    expect(selfEdit).toMatchObject({ name: 'Mama', color: C2 })
    await expect(editMember(repos, { id: a.id, name: 'Mama', color: C2, role: 'member' }, { actorId: a.id, hasAdminAccess: closed })).rejects.toMatchObject({ code: 'denied' })
    // Editing someone else with the gate closed is refused even for an admin profile.
    await expect(editMember(repos, { id: b.id, name: 'D', color: C0, role: 'admin' }, { actorId: a.id, hasAdminAccess: closed })).rejects.toMatchObject({ code: 'denied' })
    // With no current member nothing is "self".
    await expect(editMember(repos, { id: b.id, name: 'D', color: C0, role: 'admin' }, { actorId: null, hasAdminAccess: closed })).rejects.toMatchObject({ code: 'denied' })
  })

  it('refuses demoting the last admin, by themselves or by someone else, and leaves the row alone', async () => {
    const a = await add('Mom', 'admin')
    const kid = await add('Tim', 'child')
    await db.run('DELETE FROM change_log')
    await expect(editMember(repos, { id: a.id, name: 'Mom', color: C0, role: 'member' }, { actorId: a.id, hasAdminAccess: open })).rejects.toMatchObject({ code: 'last_admin', message: LAST_ADMIN_SELF_MESSAGE })
    await expect(editMember(repos, { id: a.id, name: 'Mom', color: C0, role: 'child' }, { actorId: kid.id, hasAdminAccess: open })).rejects.toMatchObject({ code: 'last_admin', message: LAST_ADMIN_OTHER_MESSAGE })
    expect((await repos.members.get(a.id))!.role).toBe('admin')
    expect(await changeLog()).toEqual([])
  })

  it('a soft-deleted admin does not count: the remaining active admin cannot be demoted', async () => {
    const a = await add('Mom', 'admin')
    const gone = await add('Old', 'admin')
    await repos.members.softDelete(gone.id)
    await expect(editMember(repos, { id: a.id, name: 'Mom', color: C0, role: 'member' }, { actorId: a.id, hasAdminAccess: open })).rejects.toMatchObject({ code: 'last_admin' })
  })

  it('a colour-only edit works when the stored name is over the length cap; renaming it to another long name does not', async () => {
    const a = await add('Mom', 'admin')
    const long = 'x'.repeat(MEMBER_NAME_MAX + 10)
    const b = await add(long)
    await expect(editMember(repos, { id: b.id, name: long, color: C1, role: 'member' }, { actorId: a.id, hasAdminAccess: open })).resolves.toMatchObject({ color: C1 })
    await expect(editMember(repos, { id: b.id, name: long + 'y', color: C1, role: 'member' }, { actorId: a.id, hasAdminAccess: open })).rejects.toMatchObject({ code: 'invalid' })
  })

  it('allows demoting an admin once another admin exists, and promoting first then demoting', async () => {
    const a = await add('Mom', 'admin')
    const b = await add('Dad', 'member')
    await editMember(repos, { id: b.id, name: 'Dad', color: C0, role: 'admin' }, { actorId: a.id, hasAdminAccess: open })
    const demoted = await editMember(repos, { id: a.id, name: 'Mom', color: C0, role: 'member' }, { actorId: a.id, hasAdminAccess: open })
    expect(demoted.role).toBe('member')
    // Now Dad is the only admin.
    await expect(editMember(repos, { id: b.id, name: 'Dad', color: C0, role: 'child' }, { actorId: b.id, hasAdminAccess: open })).rejects.toMatchObject({ code: 'last_admin' })
  })

  it('a name-only edit of the last admin is fine', async () => {
    const a = await add('Mom', 'admin')
    await expect(editMember(repos, { id: a.id, name: 'Mama', color: C0, role: 'admin' }, { actorId: a.id, hasAdminAccess: open })).resolves.toMatchObject({ name: 'Mama', role: 'admin' })
  })

  it('validates in the mutation layer: name, colour, role', async () => {
    const a = await add('Mom', 'admin')
    const b = await add('Tim')
    const base = { id: b.id, name: 'Tim', color: C0, role: 'member' as const }
    const deps = { actorId: a.id, hasAdminAccess: open }
    await expect(editMember(repos, { ...base, name: '   ' }, deps)).rejects.toMatchObject({ code: 'invalid' })
    await expect(editMember(repos, { ...base, name: 'A\nB' }, deps)).rejects.toMatchObject({ code: 'invalid' })
    await expect(editMember(repos, { ...base, name: 'x'.repeat(MEMBER_NAME_MAX + 1) }, deps)).rejects.toMatchObject({ code: 'invalid' })
    await expect(editMember(repos, { ...base, color: '#010203' }, deps)).rejects.toMatchObject({ code: 'invalid' })
    await expect(editMember(repos, { ...base, role: 'owner' as 'admin' }, deps)).rejects.toMatchObject({ code: 'invalid' })
    expect(await repos.members.get(b.id)).toMatchObject({ name: 'Tim', color: C0, role: 'member' })
  })

  it('keeps a member current off-palette colour on a name-only edit', async () => {
    const a = await add('Mom', 'admin')
    const b = await add('Tim', 'member', '#123456')
    const out = await editMember(repos, { id: b.id, name: 'Timmy', color: '#123456', role: 'member' }, { actorId: a.id, hasAdminAccess: open })
    expect(out).toMatchObject({ name: 'Timmy', color: '#123456' })
  })

  it('allows a duplicate name, as the web does', async () => {
    const a = await add('Mom', 'admin')
    const b = await add('Tim')
    await expect(editMember(repos, { id: b.id, name: 'Mom', color: C0, role: 'member' }, { actorId: a.id, hasAdminAccess: open })).resolves.toMatchObject({ name: 'Mom' })
  })

  it('refuses an unknown or soft-deleted member', async () => {
    const a = await add('Mom', 'admin')
    const gone = await add('Old')
    await repos.members.softDelete(gone.id)
    const deps = { actorId: a.id, hasAdminAccess: open }
    await expect(editMember(repos, { id: gone.id, name: 'Old', color: C0, role: 'member' }, deps)).rejects.toMatchObject({ code: 'not_found' })
    await expect(editMember(repos, { id: 'nope', name: 'X', color: C0, role: 'member' }, deps)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('a no-change edit writes nothing: no change_log row, no bus event', async () => {
    const a = await add('Mom', 'admin')
    await db.run('DELETE FROM change_log')
    await flush()
    emitted.length = 0
    await editMember(repos, { id: a.id, name: 'Mom', color: C0, role: 'admin' }, { actorId: a.id, hasAdminAccess: open })
    expect(await changeLog()).toEqual([])
    await flush()
    expect(emitted).toEqual([])
  })

  it('history that references the member is untouched: completions keep member_id and completed_by', async () => {
    const a = await add('Mom', 'admin')
    const kid = await add('Tim', 'child')
    const task = await repos.tasks.create({ household_id: hid, title: 'Dishes' })
    const done = await repos.tasks.complete(task.id, kid.id, { completedBy: a.id })
    await editMember(repos, { id: kid.id, name: 'Timothy', color: C1, role: 'member' }, { actorId: a.id, hasAdminAccess: open })
    await editMember(repos, { id: a.id, name: 'Mama', color: C2, role: 'admin' }, { actorId: a.id, hasAdminAccess: open })
    const after = await repos.taskCompletions.listForMember(kid.id)
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: (done as { id: string }).id, member_id: kid.id, completed_by: a.id })
  })
})

describe('removeMember', () => {
  it('refuses removing the last active admin, with a reason, and writes nothing', async () => {
    const a = await add('Mom', 'admin')
    await add('Tim', 'child')
    await db.run('DELETE FROM change_log')
    await flush()
    emitted.length = 0
    await expect(removeMember(repos, a.id)).rejects.toMatchObject({ code: 'last_admin', message: LAST_ADMIN_REMOVE_MESSAGE })
    expect((await repos.members.get(a.id))!.deleted_at).toBeNull()
    expect(await changeLog()).toEqual([])
    await flush()
    expect(emitted).toEqual([])
  })

  it('a soft-deleted admin does not count as another admin', async () => {
    const a = await add('Mom', 'admin')
    const gone = await add('Old', 'admin')
    await repos.members.softDelete(gone.id)
    await expect(removeMember(repos, a.id)).rejects.toMatchObject({ code: 'last_admin' })
  })

  it('removes an admin when another admin exists, and removes non-admins freely', async () => {
    const a = await add('Mom', 'admin')
    const b = await add('Dad', 'admin')
    const kid = await add('Tim', 'child')
    await db.run('DELETE FROM change_log')
    await expect(removeMember(repos, kid.id)).resolves.toBe(true)
    await expect(removeMember(repos, a.id)).resolves.toBe(true)
    expect((await repos.members.list(hid)).map((m) => m.id)).toEqual([b.id])
    expect((await changeLog()).map((r) => r.op)).toEqual(['U', 'U'])
    // The last one is now protected.
    await expect(removeMember(repos, b.id)).rejects.toMatchObject({ code: 'last_admin' })
  })

  it('resolves false for an unknown or already removed member', async () => {
    const a = await add('Mom', 'admin')
    const kid = await add('Tim', 'child')
    await removeMember(repos, kid.id)
    await expect(removeMember(repos, kid.id)).resolves.toBe(false)
    await expect(removeMember(repos, 'nope')).resolves.toBe(false)
    expect((await repos.members.get(a.id))!.deleted_at).toBeNull()
  })
})

describe('editMember with only the fields a person changed (issue #497)', () => {
  it('what is left out keeps the stored value, also one changed since the form opened', async () => {
    const admin = await add('Mom', 'admin')
    const kid = await add('Tim', 'child', C0)
    const edit = (change: { name?: string; color?: string; role?: 'admin' | 'member' | 'child' }) =>
      editMember(repos, { id: kid.id, ...change }, { actorId: admin.id, hasAdminAccess: open })

    await repos.members.update(kid.id, { color: C2 })
    expect(await edit({ name: 'Timmy' })).toMatchObject({ name: 'Timmy', color: C2, role: 'child' })
    await repos.members.update(kid.id, { name: 'Timothy' })
    expect(await edit({ color: C1 })).toMatchObject({ name: 'Timothy', color: C1, role: 'child' })
    await repos.members.update(kid.id, { role: 'member' })
    expect(await edit({ name: 'T' })).toMatchObject({ name: 'T', color: C1, role: 'member' })
  })

  it('a self-edit that sends no role needs no admin access; one that sends another role does', async () => {
    const kid = await add('Tim', 'child')
    await expect(editMember(repos, { id: kid.id, color: C1 }, { actorId: kid.id, hasAdminAccess: closed })).resolves.toMatchObject({ color: C1 })
    await expect(editMember(repos, { id: kid.id, role: 'admin' }, { actorId: kid.id, hasAdminAccess: closed })).rejects.toMatchObject({ code: 'denied' })
    expect((await repos.members.get(kid.id))!.role).toBe('child')
  })

  it('another member needs admin access however little is sent', async () => {
    const kid = await add('Tim', 'child')
    const other = await add('Sam', 'child')
    await expect(editMember(repos, { id: other.id }, { actorId: kid.id, hasAdminAccess: closed })).rejects.toMatchObject({ code: 'denied' })
  })

  it('a role that was the stored one at the check but not at the write is not written without admin access', async () => {
    const kid = await add('Tim', 'member')
    // The role changes between editMember's first read and its write (sync).
    const racing = {
      ...repos,
      tx: async <T,>(fn: Parameters<typeof repos.tx<T>>[0]) => {
        await repos.members.update(kid.id, { role: 'child' })
        return repos.tx(fn)
      },
    }
    await expect(editMember(racing, { id: kid.id, role: 'member' }, { actorId: kid.id, hasAdminAccess: closed })).rejects.toMatchObject({ code: 'denied' })
    expect((await repos.members.get(kid.id))!.role).toBe('child')
  })
})
