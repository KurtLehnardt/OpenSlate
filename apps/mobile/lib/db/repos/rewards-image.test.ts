import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { runMigrations } from '../migrations'
import { createRepos } from './index'
import { openNodeDriver } from '../testing/node-driver'
import type { Repos } from './types'

let db: ReturnType<typeof openNodeDriver>
let repos: Repos
let released: string[]

beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
  released = []
  repos = createRepos(db, { releaseRewardImage: (v) => void released.push(v) })
  await db.exec(`INSERT INTO households (id, name) VALUES ('h1', 'Home');`)
})
afterEach(() => db.close())

const make = (image_url: string | null) =>
  repos.rewards.create({ household_id: 'h1', title: 'R', star_cost: 5, image_url })

describe('rewards.image_url lifecycle hook', () => {
  it('releases the picture of a removed reward, after the delete', async () => {
    const r = await make('file:a.png')
    expect(await repos.rewards.remove(r.id)).toBe(true)
    expect(released).toEqual(['file:a.png'])
    expect(await repos.rewards.get(r.id)).toBeNull()
  })

  it('releases the old picture when it is replaced or cleared', async () => {
    const r = await make('file:a.png')
    await repos.rewards.update(r.id, { image_url: 'file:b.png' })
    await repos.rewards.update(r.id, { image_url: 'icon:toy' })
    await repos.rewards.update(r.id, { image_url: null })
    expect(released).toEqual(['file:a.png', 'file:b.png', 'icon:toy'])
  })

  it('does not release when the picture is unchanged or not in the patch', async () => {
    const r = await make('file:a.png')
    await repos.rewards.update(r.id, { image_url: 'file:a.png' })
    await repos.rewards.update(r.id, { title: 'Other' })
    expect(released).toEqual([])
  })

  it('releases nothing for a missing reward, none, or when the delete fails', async () => {
    expect(await repos.rewards.remove('nope')).toBe(false)
    const r = await make(null)
    await repos.rewards.remove(r.id)
    expect(released).toEqual([])
  })

  it('inside repos.tx the release waits for the outermost commit', async () => {
    const r = await make('file:a.png')
    await repos.tx(async (t) => {
      await t.rewards.remove(r.id)
      expect(released).toEqual([])
    })
    expect(released).toEqual(['file:a.png'])
  })

  it('an outer rollback restores the row and releases nothing', async () => {
    const r = await make('file:a.png')
    const other = await make('file:b.png')
    await expect(
      repos.tx(async (t) => {
        await t.rewards.remove(r.id)
        await t.rewards.update(other.id, { image_url: null })
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    expect(released).toEqual([])
    expect((await repos.rewards.get(r.id))?.image_url).toBe('file:a.png')
  })

  it('a nested savepoint that rolls back drops only its own releases', async () => {
    const a = await make('file:a.png')
    const b = await make('file:b.png')
    await repos.tx(async (t) => {
      await t.rewards.remove(a.id)
      await expect(
        t.tx(async (n) => {
          await n.rewards.remove(b.id)
          throw new Error('inner')
        })
      ).rejects.toThrow('inner')
      await t.tx(async (n) => {
        await n.rewards.update(b.id, { image_url: 'icon:toy' })
      })
      expect(released).toEqual([])
    })
    expect(released).toEqual(['file:a.png', 'file:b.png'])
  })

  it('a throwing hook never fails the write', async () => {
    const throwing = createRepos(db, {
      releaseRewardImage: () => {
        throw new Error('disk')
      },
    })
    const r = await throwing.rewards.create({ household_id: 'h1', title: 'R', star_cost: 5, image_url: 'file:a.png' })
    expect(await throwing.rewards.remove(r.id)).toBe(true)
  })
})
