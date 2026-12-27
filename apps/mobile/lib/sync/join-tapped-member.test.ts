/**
 * Joining another household forgets who was chosen and who was tapped here (issue #498); neither names anyone there.
 */
import { describe, expect, it } from 'vitest'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, seedHousehold, setupHousehold } from './testing/device'

describe('a join', () => {
  it.each([
    ['another household: both are cleared', 'old', null],
    ['the same household: both are kept', 'm1', 'm1'],
  ])('%s', async (_what, member, kept) => {
    const ck = new FakeCloudKit()
    const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
    await seedHousehold(first)
    const zone = await setupHousehold(ck, first)
    const wall = await makeDevice(ck, { name: 'wall', user: 'owner', scope: 'private' })
    await wall.db.run(`INSERT INTO kv (key, value) VALUES ('current_member_id', ?), ('tapped_member_id', ?)`, [member, member])

    expect((await wall.engine.join(zone)).kind).toBe('joined')

    expect([await wall.kv('current_member_id'), await wall.kv('tapped_member_id')]).toEqual([kept, kept])
  })
})
