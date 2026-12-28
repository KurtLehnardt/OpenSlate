/**
 * The consent to send recipe data to an AI provider was given for the household on this device (docs/specs/recipe-ideas.md,
 * 9.4). A join that brings another household removes it. The note that a key is saved belongs to the device and stays.
 */
import { describe, expect, it } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, seedHousehold, setupHousehold } from './testing/device'

const CONSENT = '{"provider":"anthropic","version":1,"at":"2026-12-01T10:00:00.000Z"}'

describe('a join', () => {
  it('of another household removes the consent, and a join of the same one keeps it', async () => {
    const ck = new FakeCloudKit()
    const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
    await seedHousehold(first)
    await first.db.run(`INSERT INTO kv (key, value) VALUES ('ai.consent', ?), ('ai.keySaved.anthropic', '1')`, [CONSENT])
    const zone = await setupHousehold(ck, first)
    const wall = await makeDevice(ck, { name: 'wall', user: 'owner', scope: 'private' })
    await wall.db.run(`INSERT INTO kv (key, value) VALUES ('ai.consent', ?), ('labs.ai', '1'), ('ai.keySaved.anthropic', '1')`, [CONSENT])

    expect((await wall.engine.join(zone)).kind).toBe('joined')
    expect([await wall.kv('ai.consent'), await wall.kv('labs.ai'), await wall.kv('ai.keySaved.anthropic')]).toEqual([null, '1', '1'])

    // A parent agrees for the household that is here now. Joining it again asks nobody a second time.
    await wall.db.run(`INSERT INTO kv (key, value) VALUES ('ai.consent', ?)`, [CONSENT])
    expect((await wall.engine.join(zone)).kind).toBe('joined')
    expect(await wall.kv('ai.consent')).toBe(CONSENT)
  })

  it('brings neither the consent nor the note of a key to a new device', async () => {
    const ck = new FakeCloudKit()
    const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
    await seedHousehold(first)
    await first.db.run(`INSERT INTO kv (key, value) VALUES ('ai.consent', ?), ('ai.keySaved.anthropic', '1')`, [CONSENT])
    const zone = await setupHousehold(ck, first)
    const wall = await makeDevice(ck, { name: 'wall', user: 'owner', scope: 'private' })
    expect((await wall.engine.join(zone)).kind).toBe('joined')
    expect([await wall.kv('ai.consent'), await wall.kv('ai.keySaved.anthropic')]).toEqual([null, null])
    expect(await first.kv('ai.consent')).toBe(CONSENT)
  })
})
