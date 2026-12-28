/** "Written by AI" is recipes.source, so sync carries it to the other devices and an edit there keeps it. */
import { expect, it } from 'vitest'
import { createRepos } from '../db/repos'
import { FakeCloudKit } from '../sync/testing/fake-cloudkit'
import { makePair, syncUntilQuiet } from '../sync/testing/device'

it('the mark reaches a second device, and survives an edit there', async () => {
  const { ipad, phone } = await makePair(new FakeCloudKit(), {})
  await phone.insert('recipes', { id: 'r-ai', household_id: 'h1', title: 'Spinach omelette', ingredients: '[]', instructions: '[]', tags: '[]', source: 'ai_generated' })
  await syncUntilQuiet([ipad, phone])
  expect(await createRepos(ipad.db).recipes.get('r-ai')).toMatchObject({ title: 'Spinach omelette', source: 'ai_generated' })

  ipad.tick(60_000)
  await ipad.update('recipes', 'r-ai', { title: 'Green omelette' })
  await syncUntilQuiet([ipad, phone])
  expect(await createRepos(phone.db).recipes.get('r-ai')).toMatchObject({ title: 'Green omelette', source: 'ai_generated' })
})
