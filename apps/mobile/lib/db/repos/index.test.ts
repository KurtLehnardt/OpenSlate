import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Driver } from '../driver'
import type { HouseholdRecord } from '../rows'
import { runMigrations } from '../migrations'
import { openNodeDriver } from '../testing/node-driver'
import { notImplemented } from './not-implemented'
import type { HouseholdsRepo, MembersRepo } from './types'

// A minimal real households repo, so the test can see which driver
// createRepos() hands to a factory.
vi.mock('./households', () => ({
  createHouseholdsRepo: (d: Driver): HouseholdsRepo => ({
    get: async () => d.get<HouseholdRecord>('SELECT * FROM households'),
    create: async (input) => {
      await d.run('INSERT INTO households (id, name) VALUES (?, ?)', [input.id ?? 'h1', input.name])
      return (await d.get<HouseholdRecord>('SELECT * FROM households'))!
    },
    update: async () => null,
    patchSettings: async () => null,
    remove: async () => (await d.run('DELETE FROM households')).changes > 0,
  }),
}))

const { createRepos } = await import('./index')

let db: ReturnType<typeof openNodeDriver>
beforeEach(async () => {
  db = openNodeDriver()
  await runMigrations(db)
})
afterEach(() => db.close())

describe('createRepos', () => {
  it('exposes every repository and tx, but no raw driver', () => {
    const repos = createRepos(db)
    expect(Object.keys(repos).sort()).toEqual(
      [
        'balances', 'events', 'households', 'listItems', 'lists', 'meals', 'members', 'notificationPrefs',
        'recipes', 'redemptions', 'rewards', 'taskCompletions', 'tasks', 'tx',
      ].sort()
    )
    for (const key of ['run', 'all', 'get', 'exec', 'batch', 'driver', 'db']) expect(key in repos).toBe(false)
  })

  it('tx hands the callback repos bound to the transaction (commit)', async () => {
    const repos = createRepos(db)
    const name = await repos.tx(async (r) => {
      expect(r).not.toBe(repos)
      await r.households.create({ name: 'Home' })
      // Reads inside the tx see the uncommitted row through r, and do not deadlock.
      return (await r.households.get())?.name
    })
    expect(name).toBe('Home')
    expect((await repos.households.get())?.name).toBe('Home')
  })

  it('tx rolls back every write made through r, including nested r.tx savepoints', async () => {
    const repos = createRepos(db)
    await expect(
      repos.tx(async (r) => {
        await r.tx((inner) => inner.households.create({ name: 'Home' }))
        throw new Error('abort')
      })
    ).rejects.toThrow('abort')
    expect(await repos.households.get()).toBeNull()
  })

  it('stub repositories reject with a clear message until implemented', async () => {
    // Exercised on the helper directly: members (the repo this used to probe)
    // is implemented now, and any other stub may be next.
    const stub = notImplemented<MembersRepo>('members')
    await expect(stub.list('h1')).rejects.toThrow('repos.members.list is not implemented yet')
  })

  it('stubs cover the methods added to the final interfaces', async () => {
    const repos = createRepos(db)
    await expect(repos.lists.listWithItems('h1')).rejects.toThrow('repos.lists.listWithItems is not implemented yet')
    await expect(repos.recipes.getMany(['r1'])).rejects.toThrow('repos.recipes.getMany is not implemented yet')
    await expect(repos.events.listRange('h1', '2026-12-01T00:00:00', '2026-12-31T00:00:00')).rejects.toThrow(
      'repos.events.listRange is not implemented yet'
    )
  })

  it('stubs cover the T-L1c interface additions', async () => {
    const repos = createRepos(db)
    const cases: [Promise<unknown>, string][] = [
      [repos.events.listSeriesOverrides('e1'), 'events.listSeriesOverrides'],
      [repos.events.removeSeriesOverridesFrom('e1', '2026-12-01T00:00:00'), 'events.removeSeriesOverridesFrom'],
      [repos.events.addExdate('e1', '2026-12-01T00:00:00'), 'events.addExdate'],
      [repos.tasks.listWithCompletions('h1', { completionsSinceIso: '2026-12-01T00:00:00.000Z' }), 'tasks.listWithCompletions'],
      [repos.tasks.complete('t1', 'm1', { completedAt: '2026-12-01T00:00:00.000Z' }), 'tasks.complete'],
      [repos.taskCompletions.listForTask('t1', { limit: 5 }), 'taskCompletions.listForTask'],
      [repos.rewards.remove('r1'), 'rewards.remove'],
    ]
    for (const [call, name] of cases) await expect(call).rejects.toThrow(`repos.${name} is not implemented yet`)
  })

  it('tasks.complete and taskCompletions.create take no caller-supplied stars (type-level)', async () => {
    const repos = createRepos(db)
    // @ts-expect-error stars_earned always comes from tasks.star_value
    await expect(repos.tasks.complete('t1', 'm1', { stars: 99 })).rejects.toThrow(/not implemented/)
    // @ts-expect-error stars_earned always comes from tasks.star_value
    await expect(repos.taskCompletions.create({ task_id: 't1', member_id: 'm1', stars_earned: 99 })).rejects.toThrow(
      /not implemented/
    )
  })
})
