/**
 * A reward approved on a shared display with nobody chosen records no approver (issue #498). approved_by has been
 * nullable since schema v1; here a second device receives such an approval.
 */
import { describe, expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { FakeCloudKit } from './testing/fake-cloudkit'
import { makeDevice, seedHousehold, setupHousehold, syncUntilQuiet } from './testing/device'

describe('an approval with no approver', () => {
  it('reaches the other device', async () => {
    const ck = new FakeCloudKit()
    const first = await makeDevice(ck, { name: 'first', user: 'owner', scope: 'private' })
    const second = await makeDevice(ck, { name: 'second', user: 'owner', scope: 'private' })
    await seedHousehold(first)
    await first.insert('rewards', { id: 'r1', household_id: 'h1', title: 'Ice cream', star_cost: 1 })
    await first.insert('reward_redemptions', { id: 'rr1', reward_id: 'r1', member_id: 'm2', stars_spent: 1 })
    await setupHousehold(ck, first, [second])

    expect(await createRepos(first.db).redemptions.approve('rr1', null)).toMatchObject({ status: 'approved', approved_by: null })
    await syncUntilQuiet([first, second])
    expect(await second.get('reward_redemptions', 'rr1')).toMatchObject({ status: 'approved', approved_by: null })
  })
})
