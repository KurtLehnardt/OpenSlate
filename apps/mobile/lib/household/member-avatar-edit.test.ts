/**
 * Who may change a member's picture (#257): whoever may change the name and the colour (editMember), no one else.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))

const { createRepos } = await import('../db/repos')
const { MEMBER_COLORS } = await import('../member-colors')
const { editMember, MemberEditError } = await import('./edit-member')

let db: ReturnType<typeof openNodeDriver>
let repos: ReturnType<typeof createRepos>
let hid: string

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  repos = createRepos(db)
  hid = (await repos.households.create({ name: 'Home', timezone: 'America/New_York' })).id
})
afterEach(() => db.close())

const add = (name: string, role: 'admin' | 'member' | 'child' = 'child', avatar_url?: string) =>
  repos.members.create({ household_id: hid, name, color: MEMBER_COLORS[0]!, role, avatar_url })
const stored = async (id: string) => (await repos.members.get(id))!.avatar_url
const logged = async () => (await db.all(`SELECT op FROM change_log WHERE table_name = 'members' AND op = 'U'`)).length
const closed = async () => false
const open = async () => true

describe('editMember and the picture', () => {
  it('a member chooses, changes and takes away their own, with no admin access, and it is logged for sync', async () => {
    const bo = await add('Bo')
    const edit = (avatar: string | null) =>
      editMember(repos, { id: bo.id, name: 'Bo', color: bo.color, role: 'child', avatar }, { actorId: bo.id, hasAdminAccess: closed })
    expect((await edit('🦊')).avatar_url).toBe('emoji:🦊')
    expect((await edit('🐼')).avatar_url).toBe('emoji:🐼')
    expect((await edit(null)).avatar_url).toBeNull()
    expect(await logged()).toBe(3)
  })

  it("a child cannot change another member's picture while admin access is closed, with or without a PIN", async () => {
    const bo = await add('Bo')
    const mom = await add('Mom', 'admin', 'emoji:🦉')
    const input = { id: mom.id, name: 'Mom', color: mom.color, role: 'admin' as const, avatar: '👻' }
    await expect(editMember(repos, input, { actorId: bo.id, hasAdminAccess: closed })).rejects.toMatchObject({ code: 'denied' })
    // The default gate (lib/pin-guard.ts): no PIN is set, and Bo is not an admin.
    await expect(editMember(repos, input, { actorId: bo.id })).rejects.toBeInstanceOf(MemberEditError)
    await expect(editMember(repos, { ...input, avatar: null }, { actorId: null })).rejects.toMatchObject({ code: 'denied' })
    expect(await stored(mom.id)).toBe('emoji:🦉')
    expect(await logged()).toBe(0)
    await editMember(repos, input, { actorId: bo.id, hasAdminAccess: open })
    expect(await stored(mom.id)).toBe('emoji:👻')
  })

  it('an edit that does not choose a picture keeps what is stored, also a value this build does not know', async () => {
    const bo = await add('Bo', 'child', 'https://example.invalid/a.png')
    await editMember(repos, { id: bo.id, name: 'Robert', color: bo.color, role: 'child' }, { actorId: bo.id })
    expect(await repos.members.get(bo.id)).toMatchObject({ name: 'Robert', avatar_url: 'https://example.invalid/a.png' })
  })

  it('choosing the stored picture again writes nothing', async () => {
    const bo = await add('Bo', 'child', 'emoji:🦊')
    await editMember(repos, { id: bo.id, name: 'Bo', color: bo.color, role: 'child', avatar: '🦊' }, { actorId: bo.id })
    expect(await logged()).toBe(0)
  })

  it('anything that is not one emoji is refused and nothing changes', async () => {
    const bo = await add('Bo', 'child', 'emoji:🦊')
    for (const avatar of ['', 'fox', '🦊🐼', 'https://example.invalid/a.png']) {
      await expect(
        editMember(repos, { id: bo.id, name: 'Robert', color: bo.color, role: 'child', avatar }, { actorId: bo.id })
      ).rejects.toMatchObject({ code: 'invalid' })
    }
    expect(await repos.members.get(bo.id)).toMatchObject({ name: 'Bo', avatar_url: 'emoji:🦊' })
  })

  it('two members may have the same picture', async () => {
    const bo = await add('Bo', 'child', 'emoji:🦊')
    const cy = await add('Cy')
    await editMember(repos, { id: cy.id, name: 'Cy', color: cy.color, role: 'child', avatar: '🦊' }, { actorId: cy.id })
    expect([await stored(bo.id), await stored(cy.id)]).toEqual(['emoji:🦊', 'emoji:🦊'])
  })
})
