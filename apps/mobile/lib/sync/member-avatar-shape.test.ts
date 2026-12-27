/**
 * Emoji avatars (#257) need no change to the data: members.avatar_url has been in
 * the schema, the backup format and the synced row since shape 1. These tests use
 * only what builds without avatars already had (raw column writes), so they are
 * what such a build does with a value it does not know: it keeps it, byte for byte.
 */
import { describe, expect, it, vi } from 'vitest'
import { exportJson, importBackup, validateBackup } from '../db/backup'
import { runMigrations } from '../db/migrations'
import { openNodeDriver } from '../db/testing/node-driver'
import { createRepos } from '../db/repos'
import { SYNC_SHAPE_VERSION } from './codec'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makePair, sentNames, syncUntilQuiet, type SimDevice } from './testing/device'

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => undefined }))

/** An emoji, a joined emoji with skin tones, and two values no build understands. */
const VALUES = ['emoji:🦊', 'emoji:👩🏽‍🚀', 'https://example.invalid/a.png', 'later-kind:anything'] as const

const avatar = async (d: SimDevice, id = 'm2') => (await d.get('members', id))?.avatar_url

describe('members.avatar_url already syncs as it is (no new shape)', () => {
  it.each(VALUES)('%s reaches the other device unchanged, is not held back and is not pushed back', async (value) => {
    const ck = new FakeCloudKit()
    const { ipad, phone, zone } = await makePair(ck)
    await ipad.update('members', 'm2', { avatar_url: value })
    expect((await ipad.sync()).kind).toBe('ok')
    const from = ck.calls.length
    expect((await phone.sync()).kind).toBe('ok')

    expect(await avatar(phone)).toBe(value)
    expect(await phone.quarantine()).toEqual([])
    expect(await phone.changeLog()).toEqual([])
    expect(sentNames(ck, 'parent2', from)).toEqual([])
    const fields = ck.record(zone, 'members:m2')!.fields
    expect(fields.shape).toBe(SYNC_SHAPE_VERSION)
    expect(JSON.parse(String(fields.data))).toMatchObject({ avatar_url: value })
  })

  it('a rename on the other device (which writes only the name) keeps it, on both devices', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.update('members', 'm2', { avatar_url: 'emoji:🦊' })
    await syncUntilQuiet([ipad, phone])
    await phone.update('members', 'm2', { name: 'Robert' })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) expect(await d.get('members', 'm2')).toMatchObject({ name: 'Robert', avatar_url: 'emoji:🦊' })
  })

  it('changing it and taking it away reach the other device', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.update('members', 'm2', { avatar_url: 'emoji:🦊' })
    await syncUntilQuiet([ipad, phone])
    await phone.update('members', 'm2', { avatar_url: 'emoji:🐼' })
    await syncUntilQuiet([ipad, phone])
    expect(await avatar(ipad)).toBe('emoji:🐼')
    await ipad.update('members', 'm2', { avatar_url: null })
    await syncUntilQuiet([ipad, phone])
    expect(await avatar(phone)).toBeNull()
  })

  it('both devices change the member apart: the later row wins whole, as for name and colour, and both end the same', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.update('members', 'm2', { avatar_url: 'emoji:🦊' })
    phone.tick(60_000)
    await phone.update('members', 'm2', { avatar_url: 'emoji:🐼' })
    await syncUntilQuiet([ipad, phone])
    expect(await avatar(ipad)).toBe('emoji:🐼')
    expect(await ipad.get('members', 'm2')).toEqual(await phone.get('members', 'm2'))
  })

  it('a removed member stays removed although the other device chose a picture afterwards', async () => {
    const ck = new FakeCloudKit()
    const { ipad, phone } = await makePair(ck)
    await ipad.update('members', 'm2', { deleted_at: '2026-12-01T11:00:00.000Z' })
    phone.tick(60_000)
    await phone.update('members', 'm2', { avatar_url: 'emoji:🐼' })
    await syncUntilQuiet([ipad, phone])
    for (const d of [ipad, phone]) expect((await d.get('members', 'm2'))?.deleted_at).toBeTruthy()
    expect(await ipad.get('members', 'm2')).toEqual(await phone.get('members', 'm2'))
  })
})

describe('members.avatar_url is already in the backup', () => {
  async function fresh() {
    const db = openNodeDriver()
    await runMigrations(db)
    return db
  }

  it.each([...VALUES, `emoji:${'x'.repeat(10_000)}`])('%.30s is exported, accepted and restored unchanged', async (value) => {
    const from = await fresh()
    const repos = createRepos(from)
    const home = await repos.households.create({ name: 'Home', timezone: 'America/New_York' })
    const bo = await repos.members.create({ household_id: home.id, name: 'Bo', color: '#4F46E5', avatar_url: value })
    const file = await exportJson(from)

    const to = await fresh()
    await importBackup(to, await validateBackup(to, JSON.parse(JSON.stringify(file))))
    expect((await createRepos(to).members.get(bo.id))?.avatar_url).toBe(value)
    from.close()
    to.close()
  })
})
