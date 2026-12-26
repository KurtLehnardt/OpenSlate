/**
 * The twelve conflicts of issue #416, played by a simulated family (./testing/family, docs/specs/household-sync.md
 * 16.6): the wall iPad, parent A's phone with the same Apple ID, and parent B's phone, which joined by invitation. The
 * people use the app's own functions and the real sync runtime runs on every device. Each test says what every device
 * must show at the end, with the section of the spec that says so.
 *
 * A test named KNOWN FAULT tells the smallest story of a fault that is not fixed yet (KNOWN_FAULTS in family.ts). It passes
 * while exactly that fault comes up, and fails when a fix makes the household right, or something else goes wrong.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expandEventRows, occurrenceId } from '../recurrence'
import { SYNC_TABLES } from './codec'
import { STALE_UPLOAD_MS } from './engine'
import type { FamilyDevice } from './testing/family/household'
import { CANARY_SECRET, Family, KNOWN_FAULTS, PIN } from './testing/family/family'
import { CLEARED, PARENTS } from './testing/family/record'

vi.mock('expo-secure-store', () => import('./testing/family/keychain'))
vi.mock('../db/expo-driver', () => ({
  openExpoDriver: async () => {
    throw new Error('a simulated device opens its own database')
  },
}))

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const setDate = (ms: number | null) => void (ms === null ? vi.useRealTimers() : vi.setSystemTime(ms))

const families: Family[] = []
afterEach(() => {
  for (const f of families.splice(0)) f.dispose()
})

type Opts = Omit<Parameters<typeof Family.sharing>[0], 'setDate'>
async function sharing(opts: Opts = {}): Promise<Family> {
  const f = await Family.sharing({ ...opts, setDate })
  families.push(f)
  return f
}

/** What every device shows for a query; fails when two devices differ. */
function everywhere<T extends object>(f: Family, sql: string): T[] {
  const [first, ...others] = f.devices.map((d) => d.read<T>(sql))
  for (const o of others) expect(o).toEqual(first)
  return first
}

const offline = (...devices: FamilyDevice[]) => {
  for (const d of devices) d.online = false
}

/** Everybody is back online and synced, and nothing at all is wrong in the household. */
async function allWell(f: Family): Promise<void> {
  await f.everybodyBack()
  const faults = await f.faults()
  expect(faults, `${f.story()}\n`).toEqual([])
}

/** The next time this device sends a request of this kind, `fn` happens before it, or before its answer comes. */
function during(d: FamilyDevice, method: string, when: 'before' | 'after', fn: () => Promise<unknown>): void {
  d.onRequest = async (m, w) => {
    if (m !== method || w !== when) return
    d.onRequest = null
    await fn()
  }
}

/** An answer a person got; the story continues only when the app did what was asked. */
function got<T>(value: T | null | undefined): T {
  expect(value).toBeTruthy()
  return value as T
}

describe('1. two people add the same thing at the same time', () => {
  it('the same item on a list: both stay, as two lines (list items have no natural key, 8.5)', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    await f.sync()
    offline(f.phoneA, f.phoneB)
    await f.ann.addItem(list.id, 'Milk')
    await f.ben.addItem(list.id, 'Milk')
    await allWell(f)
    expect(everywhere(f, 'SELECT text FROM list_items')).toEqual([{ text: 'Milk' }, { text: 'Milk' }])
  })

  it('the same pantry item: one item with both amounts (8.5)', async () => {
    const f = await sharing()
    offline(f.phoneA, f.phoneB)
    const first = got(await f.ann.addPantry('2 eggs'))
    await f.ben.addPantry('3 eggs')
    await allWell(f)
    expect(everywhere(f, 'SELECT id, quantity FROM pantry_items')).toEqual([{ id: first.id, quantity: '5' }])
  })

  it('KNOWN FAULT, not fixed: an item is renamed to another one while somebody changes it, and the amount of the other counts twice', async () => {
    const f = await sharing()
    const milk = got(await f.wall.addPantry('1 milk'))
    await f.wall.addPantry('3 flour')
    await f.sync()
    // Cleo's rename reaches iCloud after Ben's phone has looked for changes, and before it saves its own.
    during(f.phoneB, 'modifyAtomic', 'before', async () => {
      await f.wall.editPantry(milk.id, { name: 'flour' })
      await f.ipad.sync()
    })
    await f.ben.editPantry(milk.id, { quantity: '2' })
    await f.phoneB.sync()
    expect(f.phoneB.onRequest).toBeNull()
    await f.everybodyBack()
    const known = KNOWN_FAULTS.find((k) => k.name.startsWith('an item is renamed to another one'))!
    const faults = await f.faults()
    expect(faults.filter((x) => !known.is.test(x)), `${f.story()}\n`).toEqual([])
    if (faults.length === 0) throw new Error(`"${known.name}" is fixed: write this story as an ordinary test with 4 flour, and take the fault out of KNOWN_FAULTS`)
    expect(everywhere(f, 'SELECT name, quantity FROM pantry_items')).toEqual([{ name: 'flour', quantity: '7' }])
  })

  it('a dinner for the same day: the one planned last stays, with its calendar event (8.5)', async () => {
    const f = await sharing()
    const soup = got(await f.wall.addRecipe('Soup'))
    const pasta = got(await f.wall.addRecipe('Pasta'))
    await f.sync()
    offline(f.phoneA, f.phoneB)
    await f.ann.applyPlan([{ date: '2026-12-03', recipeId: soup.id }])
    await f.ben.applyPlan([{ date: '2026-12-03', recipeId: pasta.id }])
    await allWell(f)
    expect(everywhere(f, 'SELECT m.title, m.date, e.title AS event FROM meals m JOIN events e ON e.meal_id = m.id')).toEqual([
      { title: 'Pasta', date: '2026-12-03', event: 'Pasta' },
    ])
    expect(everywhere(f, 'SELECT count(*) AS n FROM events')).toEqual([{ n: 1 }])
  })
})

describe('2. two people edit the same chore', () => {
  it('both change its title offline: the later one stays, on every device (8.3)', async () => {
    const f = await sharing()
    const chore = got(await f.wall.addChore('Dishes', { stars: 2 }))
    await f.sync()
    offline(f.phoneA, f.phoneB)
    await f.ann.editChore(chore.id, { title: 'Dishes, please' })
    await f.ben.editChore(chore.id, { title: 'Wash up' })
    // Ben's phone, with the later edit, is the first to be online again.
    f.phoneB.online = true
    await f.house.wait(5 * MINUTE)
    await allWell(f)
    expect(everywhere(f, 'SELECT title, star_value FROM tasks')).toEqual([{ title: 'Wash up', star_value: 2 }])
  })
})

describe('3. one deletes a list while the other adds an item to it', () => {
  for (const first of ['the deletion', 'the item'] as const) {
    it(`the list and the item are gone (8.4), ${first} sent first`, async () => {
      const f = await sharing()
      const list = got(await f.wall.addList('Party'))
      await f.wall.addItem(list.id, 'Cake')
      await f.sync()
      offline(f.phoneA, f.phoneB)
      await f.ann.deleteList(list.id)
      await f.ben.addItem(list.id, 'Balloons')
      ;(first === 'the deletion' ? f.phoneA : f.phoneB).online = true
      await f.house.wait(5 * MINUTE)
      await allWell(f)
      expect(everywhere(f, 'SELECT id FROM lists')).toEqual([])
      expect(everywhere(f, 'SELECT id FROM list_items')).toEqual([])
    })
  }
})

describe('3b. the list is deleted between the pull and the push of the other phone', () => {
  it('the item reaches iCloud after the deletion, and is gone too (8.4)', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Party'))
    await f.sync()
    during(f.phoneB, 'modifyAtomic', 'before', async () => {
      await f.ann.deleteList(list.id)
      await f.phoneA.sync()
    })
    await f.ben.addItem(list.id, 'Balloons')
    await f.house.wait(5_000)
    expect(f.phoneB.onRequest).toBeNull()
    await allWell(f)
    expect(everywhere(f, 'SELECT id FROM list_items')).toEqual([])
  })
})

describe('4. one deletes an event while the other changes it', () => {
  for (const first of ['the deletion', 'the change'] as const) {
    it(`the event is gone with its people (8.4), ${first} sent first`, async () => {
      const f = await sharing()
      const id = got(await f.wall.addEvent({ title: 'Dentist', start_time: '2026-12-04T10:00:00', end_time: '2026-12-04T11:00:00', memberIds: [f.members.cleo] }))
      await f.sync()
      offline(f.phoneA, f.phoneB)
      await f.ann.deleteEvent(id)
      await f.ben.editEvent(id, { start_time: '2026-12-04T12:00:00', memberIds: [f.members.cleo, f.members.ben] })
      ;(first === 'the deletion' ? f.phoneA : f.phoneB).online = true
      await f.house.wait(5 * MINUTE)
      await allWell(f)
      expect(everywhere(f, 'SELECT id FROM events')).toEqual([])
      expect(everywhere(f, 'SELECT id FROM event_members')).toEqual([])
    })
  }
})

describe('5. one removes a family member while the other gives them a chore', () => {
  it('the member stays removed, and the chore stays (8.4)', async () => {
    const f = await sharing()
    const gran = got(await f.wall.addMember('Gran', '#0EA5E9', 'member'))
    await f.sync()
    offline(f.phoneA, f.phoneB)
    await f.ann.removeMember(gran.id)
    const chore = got(await f.ben.addChore('Water the plants', { memberIds: [gran.id] }))
    await allWell(f)
    expect(everywhere(f, 'SELECT id, title FROM tasks')).toEqual([{ id: chore.id, title: 'Water the plants' }])
    expect(everywhere(f, "SELECT name FROM members WHERE deleted_at IS NULL ORDER BY name")).toEqual([{ name: 'Ann' }, { name: 'Ben' }, { name: 'Cleo' }])
  })

  for (const first of ['the removal', 'the edit'] as const) {
    it(`a later edit of the member does not bring them back (8.4), ${first} sent first`, async () => {
      const f = await sharing()
      const gran = got(await f.wall.addMember('Gran', '#0EA5E9', 'member'))
      await f.sync()
      offline(f.phoneA, f.phoneB)
      await f.ann.removeMember(gran.id)
      await f.ben.editMember(gran.id, { name: 'Grandma' })
      ;(first === 'the removal' ? f.phoneA : f.phoneB).online = true
      await f.house.wait(5 * MINUTE)
      await allWell(f)
      const [row] = everywhere<{ name: string; removed: number }>(f, `SELECT name, deleted_at IS NOT NULL AS removed FROM members WHERE id = '${gran.id}'`)
      expect(row).toEqual({ name: 'Grandma', removed: 1 })
    })
  }
})

describe('6. a child marks a chore done on both devices', () => {
  const stars = async (f: Family) => {
    const out: number[] = []
    for (const d of f.devices) out.push(await d.call(async () => (await d.repos.balances.forMember(f.members.cleo)).balance))
    return out
  }

  it('the stars count once (8.5)', async () => {
    const f = await sharing()
    const chore = got(await f.wall.addChore('Tidy up', { stars: 3, memberIds: [f.members.cleo], recurrence: 'daily' }))
    await f.sync()
    offline(f.ipad, f.phoneA)
    expect(await f.wall.completeChore(chore.id, f.members.cleo)).toMatchObject({ stars_earned: 3 })
    expect(await f.ann.completeChore(chore.id, f.members.cleo)).toMatchObject({ stars_earned: 3 })
    await allWell(f)
    expect(everywhere(f, 'SELECT status, stars_earned FROM task_completions')).toEqual([{ status: 'done', stars_earned: 3 }])
    expect(await stars(f)).toEqual([3, 3, 3])
  })

  it('done on one device and skipped on the other: done counts (8.5)', async () => {
    const f = await sharing()
    const chore = got(await f.wall.addChore('Tidy up', { stars: 3, memberIds: [f.members.cleo], recurrence: 'daily' }))
    await f.sync()
    offline(f.ipad, f.phoneA)
    await f.wall.completeChore(chore.id, f.members.cleo)
    await f.ann.skipChore(chore.id, f.members.cleo)
    await allWell(f)
    expect(everywhere(f, 'SELECT status, stars_earned FROM task_completions')).toEqual([{ status: 'done', stars_earned: 3 }])
    expect(await stars(f)).toEqual([3, 3, 3])
  })
})

describe('7. a repeating event: one changes a day, the other the series', () => {
  const TITLE = 'Piano'
  /** Every day at five, from December 2. */
  async function piano(): Promise<{ f: Family; id: string; day: (d: number) => string }> {
    const f = await sharing()
    const id = got(await f.wall.addEvent({ title: TITLE, start_time: '2026-12-02T17:00:00', end_time: '2026-12-02T18:00:00', recurrence_rule: 'FREQ=DAILY' }))
    await f.sync()
    offline(f.phoneA, f.phoneB)
    return { f, id, day: (d) => occurrenceId(id, `2026-12-${String(d).padStart(2, '0')}T17:00:00`) }
  }
  /** What every device's calendar shows from the 2nd to the 7th: day and title. */
  async function calendar(f: Family): Promise<string[]> {
    const views: string[][] = []
    for (const d of f.devices) {
      views.push(
        await d.call(async () => {
          const home = (await d.repos.households.get())!
          const [from, to] = ['2026-12-02T00:00:00', '2026-12-07T23:59:59']
          return expandEventRows(await d.repos.events.listRange(home.id, from, to), from, to).map((e) => `${e.start_time.slice(8, 16)} ${e.title}`)
        })
      )
    }
    expect(views[1]).toEqual(views[0])
    expect(views[2]).toEqual(views[0])
    return views[0]
  }

  it('one day and the whole series renamed: that day keeps its own title, the others get the new one (8.3)', async () => {
    const { f, id, day } = await piano()
    await f.ann.editEvent(day(4), { title: 'Piano recital' }, 'this')
    await f.ben.editEvent(id, { title: 'Piano with Eva' }, 'all')
    await allWell(f)
    expect(await calendar(f)).toEqual(['02T17:00 Piano with Eva', '03T17:00 Piano with Eva', '04T17:00 Piano recital', '05T17:00 Piano with Eva', '06T17:00 Piano with Eva', '07T17:00 Piano with Eva'])
  })

  it('one day changed and the series deleted: all of it is gone (8.4)', async () => {
    const { f, id, day } = await piano()
    await f.ann.editEvent(day(4), { title: 'Piano recital' }, 'this')
    await f.ben.deleteEvent(id, 'all')
    await allWell(f)
    expect(await calendar(f)).toEqual([])
  })

  it('a day edited before, then edited again while the other splits the series: the day moves with the split and shows once (8.3, #288)', async () => {
    const { f, day } = await piano()
    f.phoneA.online = f.phoneB.online = true
    const { id: edited } = got(await f.ann.editEvent(day(5), { title: 'Recital' }, 'this'))
    await f.sync()
    offline(f.phoneA, f.phoneB)
    await f.ben.editEvent(day(4), { title: 'Violin' }, 'thisAndFollowing')
    await f.ann.editEvent(edited, { title: 'Recital in town' }, 'this')
    await allWell(f)
    expect(await calendar(f)).toEqual(['02T17:00 Piano', '03T17:00 Piano', '04T17:00 Violin', '05T17:00 Recital in town', '06T17:00 Violin', '07T17:00 Violin'])
  })

  /**
   * A fault that is known and not fixed: the story, and the days the calendar should show, each once. The test passes
   * while exactly this fault comes up, on every device alike, and fails when something else is wrong, or nothing is.
   */
  function knownFault(title: string, fault: string, days: string, story: () => Promise<Family>) {
    it(`KNOWN FAULT, not fixed: ${title}`, async () => {
      const f = await story()
      await f.everybodyBack()
      const known = KNOWN_FAULTS.find((k) => k.name === fault)!
      const faults = await f.faults()
      expect(faults.filter((x) => !known.is.test(x)), `${f.story()}\n`).toEqual([])
      const shown = (await calendar(f)).map((e) => e.slice(0, 2)).join(' ')
      if (faults.length === 0 && shown === days) throw new Error(`"${known.name}" is fixed: write this story as an ordinary test, and take the fault out of KNOWN_FAULTS`)
      expect(faults).not.toEqual([])
      expect(shown).not.toBe(days)
    })
  }

  knownFault('a day is deleted on the iPad that replaces the household, somebody renames the series meanwhile, and the day is back (11.2)', 'a merge or a Replace chooses between two versions of a series: a deleted day is back', '02 03 05 06 07', async () => {
    const { f, id, day } = await piano()
    f.phoneB.online = true
    await f.turnOff(f.wall)
    await f.wall.deleteEvent(day(4), 'this')
    during(f.ipad, 'modifyAtomic', 'before', async () => {
      await f.ben.editEvent(id, { title: 'Piano with Eva' }, 'all')
      await f.phoneB.sync()
    })
    await f.turnOn(f.wall, 'replace')
    return f
  })

  knownFault('the iPad replaces the household without having seen a split, somebody renames the old series meanwhile, and the later days are gone (11.2)', 'a Replace deletes the new series of a split while somebody changes the old one: the later days are gone', '02 03 04 05 06 07', async () => {
    const { f, id, day } = await piano()
    f.phoneA.online = f.phoneB.online = true
    await f.turnOff(f.wall)
    await f.ann.editEvent(day(4), { title: 'Violin' }, 'thisAndFollowing')
    await f.phoneA.sync()
    await f.phoneB.sync()
    during(f.ipad, 'modifyAtomic', 'before', async () => {
      await f.ben.editEvent(id, { title: 'Piano with Eva' }, 'all')
      await f.phoneB.sync()
    })
    await f.turnOn(f.wall, 'replace')
    return f
  })

  knownFault('the iPad replaces the household without having seen a split, somebody changes the new series meanwhile and the old one right after, and every later day shows twice (11.2)', 'a Replace puts the old series of a split back without its end, and somebody changes that at once: every later day shows twice', '02 04 05 06 07', async () => {
    const { f, id, day } = await piano()
    f.phoneA.online = f.phoneB.online = true
    await f.turnOff(f.wall)
    await f.ben.editEvent(day(4), { title: 'Violin' }, 'thisAndFollowing')
    await f.phoneB.sync()
    await f.phoneA.sync()
    during(f.ipad, 'modifyAtomic', 'before', async () => {
      await f.ann.editEvent(`${id}.20261204`, { title: 'Cello' }, 'all')
      await f.phoneA.sync()
    })
    await f.turnOn(f.wall, 'replace')
    // The iPad has not read the household again yet.
    await f.phoneA.sync()
    await f.ann.deleteEvent(day(3), 'this')
    await f.phoneA.sync()
    return f
  })

  knownFault('both split the series on the same day, one deletes the new series before it is sent, and it is back (8.4)', 'two people split a series on the same day, and one deletes the new series before it is sent: it is back', '02 03', async () => {
    const { f, id, day } = await piano()
    await f.ann.editEvent(day(4), { title: 'Violin' }, 'thisAndFollowing')
    await f.ann.deleteEvent(`${id}.20261204`, 'all')
    await f.ben.editEvent(day(4), { title: 'Drums' }, 'thisAndFollowing')
    f.phoneA.online = true
    await f.phoneA.sync()
    return f
  })

  it('the iPad splits the series and replaces the household, and somebody renames the series meanwhile: every day shows once (8.11, 11.2)', async () => {
    const { f, id, day } = await piano()
    f.phoneB.online = true
    await f.turnOff(f.wall)
    await f.wall.editEvent(day(4), { title: 'Violin' }, 'thisAndFollowing')
    during(f.ipad, 'modifyAtomic', 'before', async () => {
      await f.ben.editEvent(id, { title: 'Piano with Eva' }, 'all')
      await f.phoneB.sync()
    })
    await f.turnOn(f.wall, 'replace')
    await allWell(f)
    // A split on the replacing device stands, with its version of the old series.
    expect(await calendar(f)).toEqual(['02T17:00 Piano', '03T17:00 Piano', '04T17:00 Violin', '05T17:00 Violin', '06T17:00 Violin', '07T17:00 Violin'])
  })

  it('both edit the same day: the later edit stays, once (8.11, #455)', async () => {
    const { f, day } = await piano()
    await f.ann.editEvent(day(4), { title: 'Recital' }, 'this')
    await f.ben.editEvent(day(4), { title: 'No piano' }, 'this')
    await allWell(f)
    expect(await calendar(f)).toEqual(['02T17:00 Piano', '03T17:00 Piano', '04T17:00 No piano', '05T17:00 Piano', '06T17:00 Piano', '07T17:00 Piano'])
  })

  it('one deletes a day and the other edits it: it is gone (8.11, #453)', async () => {
    const { f, day } = await piano()
    await f.ann.deleteEvent(day(4), 'this')
    await f.ben.editEvent(day(4), { title: 'Recital' }, 'this')
    await allWell(f)
    expect(await calendar(f)).toEqual(['02T17:00 Piano', '03T17:00 Piano', '05T17:00 Piano', '06T17:00 Piano', '07T17:00 Piano'])
  })

  it('each deletes another day: both are gone (8.11, #453)', async () => {
    const { f, day } = await piano()
    await f.ann.deleteEvent(day(4), 'this')
    await f.ben.deleteEvent(day(6), 'this')
    await allWell(f)
    expect(await calendar(f)).toEqual(['02T17:00 Piano', '03T17:00 Piano', '05T17:00 Piano', '07T17:00 Piano'])
  })

  it('both split the series: the two new ones share the days out (8.11, #454)', async () => {
    const { f, day } = await piano()
    await f.ann.editEvent(day(4), { title: 'Violin' }, 'thisAndFollowing')
    await f.ben.editEvent(day(5), { title: 'Drums' }, 'thisAndFollowing')
    await allWell(f)
    expect(await calendar(f)).toEqual(['02T17:00 Piano', '03T17:00 Piano', '04T17:00 Violin', '05T17:00 Drums', '06T17:00 Drums', '07T17:00 Drums'])
  })

  it('one splits the series and the other renames all of it: the old series keeps its end (8.11, #454)', async () => {
    const { f, id, day } = await piano()
    await f.ann.editEvent(day(4), { title: 'Violin' }, 'thisAndFollowing')
    await f.ben.editEvent(id, { title: 'Piano with Eva' }, 'all')
    await allWell(f)
    expect(await calendar(f)).toEqual(['02T17:00 Piano with Eva', '03T17:00 Piano with Eva', '04T17:00 Violin', '05T17:00 Violin', '06T17:00 Violin', '07T17:00 Violin'])
  })

  it('one edits a day for the first time while the other splits the series before it: the day goes to the new series (8.11, #454)', async () => {
    const { f, day } = await piano()
    await f.ann.editEvent(day(5), { title: 'Recital' }, 'this')
    await f.ben.editEvent(day(4), { title: 'Violin' }, 'thisAndFollowing')
    await allWell(f)
    expect(await calendar(f)).toEqual(['02T17:00 Piano', '03T17:00 Piano', '04T17:00 Violin', '05T17:00 Recital', '06T17:00 Violin', '07T17:00 Violin'])
  })

  it('a Replace undoes a split while another device splits the same series: every day shows once, the edited one too (8.11, 11.2)', async () => {
    const { f, day } = await piano()
    f.phoneA.online = f.phoneB.online = true
    await f.ann.editEvent(day(6), { title: 'Recital' }, 'this')
    await f.sync()
    await f.turnOff(f.wall)
    await f.ben.editEvent(day(5), { title: 'Violin' }, 'thisAndFollowing')
    await f.phoneB.sync()
    await f.phoneA.sync()
    offline(f.phoneA)
    await f.turnOn(f.wall, 'replace')
    await f.ann.editEvent(day(4), { title: 'Drums' }, 'thisAndFollowing')
    await allWell(f)
    // Ben's split went with the Replace: the tablet had never seen it.
    expect(await calendar(f)).toEqual(['02T17:00 Piano', '03T17:00 Piano', '04T17:00 Drums', '05T17:00 Drums', '06T17:00 Recital', '07T17:00 Drums'])
  })
})

describe('8. a device that was offline for a long time comes back', () => {
  it('its older edit loses, what it added stays, and what was deleted meanwhile stays deleted (8.3, 8.4)', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    const old = got(await f.wall.addItem(list.id, 'Milk'))
    const chore = got(await f.wall.addChore('Dishes'))
    await f.sync()
    offline(f.phoneB)
    await f.ben.editChore(chore.id, { title: 'Old idea' })
    await f.ben.renameItem(old.id, 'Oat milk')
    await f.ben.addItem(list.id, 'Bread')
    await f.phoneB.leaveApp()
    await f.house.wait(2 * MINUTE)
    await f.ann.editChore(chore.id, { title: 'New idea' })
    await f.ann.deleteItem(old.id)
    await f.house.wait(60 * DAY)
    f.house.ck.expireTokens(f.zone)
    await allWell(f)
    expect(everywhere(f, 'SELECT title FROM tasks')).toEqual([{ title: 'New idea' }])
    expect(everywhere(f, 'SELECT text FROM list_items')).toEqual([{ text: 'Bread' }])
  })

  it('after the tombstones are compacted too (180 days, 8.4), nothing deleted comes back', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    const old = got(await f.wall.addItem(list.id, 'Milk'))
    await f.sync()
    offline(f.phoneB)
    await f.phoneB.leaveApp()
    await f.ann.deleteItem(old.id)
    await f.house.wait(200 * DAY)
    f.house.ck.expireTokens(f.zone)
    await allWell(f)
    expect(everywhere(f, 'SELECT text FROM list_items')).toEqual([])
  })
})

describe('9. the app is closed in the middle of a sync', () => {
  it('at any step of it, nothing is lost and nothing is there twice (8.1, 8.9)', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    const doomed = got(await f.wall.addList('Old list'))
    await f.sync()
    const want: string[] = []
    let closed = 0
    for (let step = 0; ; step++) {
      // Something to receive and something to send, so the run goes through a pull, an apply, a push and its answer.
      await f.wall.addItem(list.id, `wall ${step}`)
      await f.house.wait(5_000)
      await f.phoneA.leaveApp()
      await f.ann.addItem(list.id, `ann ${step}`)
      await f.ann.addPantry(`1 egg`)
      if (step === 5) await f.ann.deleteList(doomed.id)
      want.push(`ann ${step}`, `wall ${step}`)
      f.phoneA.closeAfter(step)
      await f.phoneA.openApp()
      if (f.phoneA.running) {
        f.phoneA.keepOpen()
        break
      }
      closed++
      await f.phoneA.openApp()
      await f.house.wait(5_000)
    }
    expect(closed).toBeGreaterThan(50)
    await allWell(f)
    expect(everywhere<{ text: string }>(f, 'SELECT text FROM list_items ORDER BY text').map((r) => r.text)).toEqual(want.sort())
    expect(everywhere(f, 'SELECT quantity FROM pantry_items')).toEqual([{ quantity: String(closed + 1) }])
    expect(everywhere(f, 'SELECT name FROM lists')).toEqual([{ name: 'Groceries' }])
  }, 60_000)
})

describe('9b. a person goes on while their phone is sending', () => {
  for (const when of ['before', 'after'] as const) {
    it(`an edit made ${when === 'before' ? 'just before the request goes out' : 'before the answer comes'} is sent too (8.1 step 4)`, async () => {
      const f = await sharing()
      const chore = got(await f.wall.addChore('Dishes'))
      await f.sync()
      during(f.phoneA, 'modifyAtomic', when, () => f.ann.editChore(chore.id, { title: 'Dishes and pans' }))
      await f.ann.editChore(chore.id, { title: 'Dishes tonight' })
      await f.house.wait(5_000)
      expect(f.phoneA.onRequest).toBeNull()
      await allWell(f)
      expect(everywhere(f, 'SELECT title FROM tasks')).toEqual([{ title: 'Dishes and pans' }])
    })
  }

  it('an edit after an answer that was lost stays, also when the clock has stepped back (8.3 rule 4)', async () => {
    const f = await sharing()
    const chore = got(await f.wall.addChore('Dishes'))
    await f.sync()
    f.phoneA.loseAnswerOf = 'modifyAtomic'
    await f.ann.editChore(chore.id, { title: 'Dishes tonight' })
    await f.house.wait(5_000)
    expect(f.phoneA.loseAnswerOf).toBeNull()
    f.phoneA.skew -= 60 * MINUTE
    await f.ann.editChore(chore.id, { title: 'Dishes tomorrow' })
    await allWell(f)
    expect(everywhere(f, 'SELECT title FROM tasks')).toEqual([{ title: 'Dishes tomorrow' }])
  })
})

describe('10. one device replaces the household in iCloud while another has changes waiting', () => {
  it('what the other added before it stays, and its edit gives way to the replacing device (11.2)', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    await f.wall.addItem(list.id, 'Milk')
    const chore = got(await f.wall.addChore('Dishes'))
    await f.sync()
    await f.turnOff(f.wall)
    // Ben has changes waiting when the iPad replaces the household.
    offline(f.phoneB)
    await f.ben.addItem(list.id, 'Bread')
    await f.ben.editChore(chore.id, { title: 'Dishes tonight' })
    await f.house.wait(MINUTE)
    await f.turnOn(f.wall, 'replace')
    await allWell(f)
    expect(everywhere(f, 'SELECT text FROM list_items ORDER BY text')).toEqual([{ text: 'Bread' }, { text: 'Milk' }])
    expect(everywhere(f, 'SELECT title FROM tasks')).toEqual([{ title: 'Dishes' }])
  })

  it('what the other adds after it stays, its later edit stays, and the rest is as on the replacing device (11.2)', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    await f.wall.addItem(list.id, 'Milk')
    const chore = got(await f.wall.addChore('Dishes'))
    const other = got(await f.wall.addChore('Vacuum'))
    await f.sync()
    // The iPad goes its own way.
    await f.turnOff(f.wall)
    await f.wall.editChore(other.id, { title: 'Vacuum upstairs' })
    // Ann's phone sends a change that the iPad never sees, so the Replace throws it away.
    const lost = got(await f.ann.addChore('Only in iCloud'))
    await f.ann.editChore(other.id, { title: 'Vacuum downstairs' })
    await f.house.wait(MINUTE)
    // Ben's phone has no network when the iPad replaces the household, and he goes on.
    offline(f.phoneB)
    await f.turnOn(f.wall, 'replace')
    await f.house.wait(MINUTE)
    await f.ben.addItem(list.id, 'Bread')
    await f.ben.editChore(chore.id, { title: 'Dishes tonight' })
    await allWell(f)
    expect(everywhere(f, 'SELECT text FROM list_items ORDER BY text')).toEqual([{ text: 'Bread' }, { text: 'Milk' }])
    expect(everywhere(f, 'SELECT title FROM tasks ORDER BY title')).toEqual([{ title: 'Dishes tonight' }, { title: 'Vacuum upstairs' }])
    expect(everywhere(f, `SELECT id FROM tasks WHERE id = '${lost.id}'`)).toEqual([])
  })

  it('KNOWN FAULT, not fixed: the Replace is cut off after it sent a new chore, somebody edits the chore, and the edit is lost when it goes on', async () => {
    const f = await sharing()
    await f.turnOff(f.wall)
    const chore = got(await f.wall.addChore('Vacuum'))
    // The chore has reached iCloud, and the app on the iPad is closed before it hears of that.
    f.ipad.onRequest = async (method, phase) => {
      if (method !== 'modifyAtomic' || phase !== 'after' || !f.record.wasSent(`tasks:${chore.id}`)) return
      f.ipad.onRequest = null
      f.ipad.close()
    }
    await f.turnOn(f.wall, 'replace')
    expect(f.ipad.running).toBe(false)
    await f.phoneB.sync()
    got(await f.ben.editChore(chore.id, { title: 'Vacuum upstairs' }))
    await f.phoneB.sync()
    await f.everybodyBack()
    const known = KNOWN_FAULTS.find((k) => k.name.startsWith('a Replace is cut off'))!
    const faults = await f.faults()
    expect(faults.filter((x) => !known.is.test(x)), `${f.story()}\n`).toEqual([])
    if (faults.length === 0) throw new Error(`"${known.name}" is fixed: write this story as an ordinary test with "Vacuum upstairs", and take the fault out of KNOWN_FAULTS`)
    expect(everywhere(f, 'SELECT title FROM tasks')).toEqual([{ title: 'Vacuum' }])
  })

  it('a chore that the replacing device lacks stays when somebody changes it meanwhile, and goes when nobody does (11.2, #436)', async () => {
    const f = await sharing()
    await f.wall.addChore('Dishes')
    await f.sync()
    await f.turnOff(f.wall)
    const changed = got(await f.ann.addChore('Vacuum'))
    await f.ann.addChore('Laundry')
    await f.phoneA.sync()
    await f.phoneB.sync()
    during(f.ipad, 'modifyAtomic', 'before', async () => {
      await f.ben.editChore(changed.id, { title: 'Vacuum upstairs' })
      await f.phoneB.sync()
    })
    await f.turnOn(f.wall, 'replace')
    expect(f.ipad.onRequest).toBeNull()
    await allWell(f)
    expect(everywhere(f, 'SELECT title FROM tasks ORDER BY title')).toEqual([{ title: 'Dishes' }, { title: 'Vacuum upstairs' }])
  })
})

describe('11. turn sharing off and on, leave, join again', () => {
  it('off and on, "Use the household in iCloud": what was not sent is gone, as the screen says, and the rest is back (11.2)', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    const milk = got(await f.wall.addItem(list.id, 'Milk'))
    await f.sync()
    await f.turnOff(f.ann)
    await f.ann.addItem(list.id, 'Only here')
    await f.ann.deleteItem(milk.id)
    await f.wall.addItem(list.id, 'Bread')
    await f.house.wait(MINUTE)
    const impact = await f.phoneA.call(() => f.phoneA.rt.joinPreview(f.phoneA.read<{ id: string }>('SELECT id FROM households')[0].id))
    expect(impact).toMatchObject({ pending: 2, sameHousehold: true })
    expect(await f.turnOn(f.ann, 'use')).toBe('joined')
    await allWell(f)
    expect(everywhere(f, 'SELECT text FROM list_items ORDER BY text')).toEqual([{ text: 'Bread' }, { text: 'Milk' }])
  })

  it('parent B leaves, keeps a copy, and joins again with a new invitation (11.1, 7.4)', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    await f.sync()
    expect(await f.leave()).toBe('left')
    await f.wall.addItem(list.id, 'Bread')
    await f.ben.addItem(list.id, 'Ben alone')
    await f.house.wait(5 * MINUTE)
    expect(f.phoneB.read('SELECT text FROM list_items')).toEqual([{ text: 'Ben alone' }])
    expect(f.ipad.read('SELECT text FROM list_items')).toEqual([{ text: 'Bread' }])
    expect(await f.joinByInvitation()).toBe('joined')
    await allWell(f)
    expect(everywhere(f, 'SELECT text FROM list_items')).toEqual([{ text: 'Bread' }])
  })

  it('OPEN QUESTION: if iCloud told a phone that joined again about the old deletion of the zone, sharing would go off at the first sync', async () => {
    // The fake lists every event of its database feed to a fetch without a token. Whether CloudKit still reports a zone
    // as deleted that the user has again is not documented; FamilyDevice.latestOnly takes it that it does not. If it
    // does, `pull` in engine.ts turns sharing off for good, because it does not look whether the zone is there.
    const f = await sharing()
    await f.leave()
    f.house.oldDeletionsReported = true
    expect(await f.joinByInvitation()).toBe('joined')
    await f.house.wait(5 * MINUTE)
    expect(f.phoneB.syncOn).toBe(false)
    expect(JSON.parse(f.phoneB.kv('sync.status') ?? '{}')).toMatchObject({ notice: 'zone_gone' })
  })

  it("the first upload stops, parent A's phone merges its household with it, and nothing is lost (7.2 step 4)", async () => {
    const f = await Family.atHome({ setDate })
    families.push(f)
    // The household was shared before, so both devices have it.
    await f.turnOn(f.wall, 'use')
    await f.house.wait(MINUTE)
    const list = got(await f.wall.addList('Groceries'))
    await f.setUpPhoneA()
    await f.setUpPhoneB()
    await f.sync()
    await f.turnOff(f.ann)
    await f.ann.addItem(list.id, 'From Ann')
    await f.turnOff(f.wall)
    await f.wall.addItem(list.id, 'From the wall')
    // The iPad replaces the household and is closed on the way; then it is turned off.
    f.ipad.onRequest = (method) => {
      if (method === 'modifyAtomic') f.ipad.close()
    }
    await f.turnOn(f.wall, 'replace')
    expect(f.ipad.running).toBe(false)
    expect(await f.turnOn(f.ann, 'merge')).toBe('busy')
    await f.house.wait(STALE_UPLOAD_MS + MINUTE)
    expect(await f.turnOn(f.ann, 'merge')).toBe('uploading')
    await f.house.wait(MINUTE)
    await allWell(f)
    expect(everywhere<{ text: string }>(f, 'SELECT text FROM list_items').map((r) => r.text)).toContain('From Ann')
  })
})

describe('12. the clocks of the devices disagree', () => {
  it('an edit made after seeing the other one always wins, however far behind the clock is (8.3)', async () => {
    const f = await sharing({ skews: [0, -20 * MINUTE, 20 * MINUTE] })
    const chore = got(await f.wall.addChore('Dishes'))
    await f.sync()
    await f.ben.editChore(chore.id, { title: 'Ben, 20 minutes ahead' })
    await f.house.wait(MINUTE + 5_000)
    await f.ann.editChore(chore.id, { title: 'Ann, 20 minutes behind' })
    await allWell(f)
    expect(everywhere(f, 'SELECT title FROM tasks')).toEqual([{ title: 'Ann, 20 minutes behind' }])
  })

  it('an edit made on another one is later than it for everybody, also for a third phone that saw neither (8.3)', async () => {
    const f = await sharing({ skews: [20 * MINUTE, 0, 10 * MINUTE] })
    const chore = got(await f.wall.addChore('Dishes'))
    await f.sync()
    offline(f.phoneB)
    await f.wall.editChore(chore.id, { title: 'Cleo, 20 minutes ahead' })
    await f.ben.editChore(chore.id, { title: 'Ben, 10 minutes ahead' })
    await f.house.wait(2 * MINUTE)
    await f.ann.editChore(chore.id, { title: 'Ann, after Cleo' })
    await f.house.wait(2 * MINUTE)
    await allWell(f)
    expect(everywhere(f, 'SELECT title FROM tasks')).toEqual([{ title: 'Ann, after Cleo' }])
  })

  it('of two edits made without seeing each other, the clocks decide, and every device agrees (8.3)', async () => {
    const f = await sharing({ skews: [0, 0, 20 * MINUTE] })
    const chore = got(await f.wall.addChore('Dishes'))
    await f.sync()
    offline(f.phoneA, f.phoneB)
    await f.ben.editChore(chore.id, { title: 'Ben, first, clock ahead' })
    await f.house.wait(5 * MINUTE)
    await f.ann.editChore(chore.id, { title: 'Ann, five minutes later' })
    await allWell(f)
    expect(everywhere(f, 'SELECT title FROM tasks')).toEqual([{ title: 'Ben, first, clock ahead' }])
  })
})

describe('the checks themselves', () => {
  it('know every reference between the shared tables, and what a deletion does with it', async () => {
    const f = await sharing()
    const known = (of: typeof PARENTS, rule: string) => Object.entries(of).flatMap(([table, refs]) => refs.map(([column, parent]) => `${table}.${column} ${parent} ${rule}`))
    const real = SYNC_TABLES.flatMap((table) =>
      f.ipad
        .read<{ from: string; table: string; on_delete: string }>(`PRAGMA foreign_key_list("${table}")`)
        .filter((fk) => fk.table !== 'households')
        .map((fk) => `${table}.${fk.from} ${fk.table} ${fk.on_delete}`)
    )
    expect([...known(PARENTS, 'CASCADE'), ...known(CLEARED, 'SET NULL')].sort()).toEqual(real.sort())
  })

  it('find a secret of the tablet in iCloud and on another device, a lost row, and a row that is back', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    const item = got(await f.wall.addItem(list.id, 'Milk'))
    await f.wall.addItem(list.id, `the PIN is ${PIN} and ${CANARY_SECRET}`)
    await f.everybodyBack()
    const said = (await f.faults()).join('\n')
    expect(said).toContain('the PIN of the tablet is in iCloud')
    expect(said).toMatch(/a secret of the tablet is in iCloud: canary-krog/)
    expect(said).toMatch(/a secret of the tablet is on Ben's phone: canary-krog/)

    const rows = f.ipad.rows()
    const name = `list_items:${item.id}`
    const { [name]: _, ...rest } = Object.fromEntries(rows)
    expect(f.record.faults(new Map(Object.entries(rest))).join()).toMatch(/"Milk" is missing: the wall tablet entered it and nobody deleted it/)
    await f.wall.deleteItem(item.id)
    expect(f.record.faults(rows).join()).toMatch(/"Milk" is back: the wall tablet deleted it/)
  })

  it('find a member who vanished, and what is lost without a reason', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    await f.sync()
    await f.turnOff(f.ann)
    await f.ann.deleteList(list.id)
    await f.turnOn(f.ann, 'use')
    const soup = got(await f.wall.planMeal('2026-12-03', 'Soup'))
    await f.sync()
    await f.wall.moveMeal(soup.id, '2026-12-05')
    await f.sync()
    const pasta = got(await f.ben.planMeal('2026-12-03', 'Pasta'))
    const milk = got(await f.wall.addItem(list.id, 'Milk'))
    const piano = got(await f.wall.addEvent({ title: 'Piano', start_time: '2026-12-02T17:00:00', recurrence_rule: 'FREQ=DAILY' }))
    await f.wall.editEvent(occurrenceId(piano, '2026-12-04T17:00:00'), { title: 'Recital' }, 'this')
    offline(f.phoneA, f.phoneB)
    const eggs = got(await f.ann.addPantry('2 eggs'))
    await f.ben.addPantry('3 eggs')
    await allWell(f)

    const rows = f.ipad.rows()
    const said = (...changes: [name: string, change: object | null][]) => {
      const wrong = new Map(rows)
      for (const [name, change] of changes) {
        if (change) wrong.set(name, { ...rows.get(name)!, ...change })
        else wrong.delete(name)
      }
      return f.checkRows(wrong).join('\n')
    }
    expect(said()).toBe('')
    expect(said([`members:${f.members.ben}`, { deleted_at: '2026-12-02T00:00:00.000Z' }])).toMatch(/"Ben" is not a member any more, though nobody removed them/)
    // Ann had deleted the list while her phone was not sharing, and took the household back before anybody heard of it.
    expect(said([`list_items:${milk.id}`, null])).toMatch(/"Milk" is missing/)
    expect(said([`list_items:${milk.id}`, null], [`lists:${list.id}`, null])).toMatch(/"Groceries" is missing/)
    // Another dinner had that day before, and had left it.
    expect(said([`meals:${pasta.id}`, null])).toMatch(/"Pasta" is missing/)
    const [recital] = [...rows].find(([, row]) => row.recurrence_parent_id)!
    expect(said([recital, { recurrence_parent_id: null }])).toMatch(/an edited day has no series any more: "Recital"/)
    expect(said([`pantry_items:${eggs.id}`, { quantity: '3' }])).toMatch(/the pantry has 3 "eggs", less than the 5 it must have/)
  })

  it('find an item that waited on a phone and was lost when another device replaced the household', async () => {
    const f = await sharing()
    const list = got(await f.wall.addList('Groceries'))
    await f.sync()
    await f.turnOff(f.wall)
    offline(f.phoneB)
    const bread = got(await f.ben.addItem(list.id, 'Bread'))
    await f.turnOn(f.wall, 'replace')
    await allWell(f)
    const rows = f.ipad.rows()
    rows.delete(`list_items:${bread.id}`)
    expect(f.checkRows(rows).join()).toMatch(/"Bread" is missing: Ben's phone entered it and nobody deleted it/)
  })

  it('know a photo that nobody has only when the person who added it deleted it before it was sent', async () => {
    const f = await sharing()
    f.house.ck.inject({ method: 'saveFile', code: 'networkFailure', times: 100 })
    const add = async (content: string) => {
      const before = new Set(f.phoneA.rows().keys())
      await f.ann.addPhoto(null, content)
      return got([...f.phoneA.rows().keys()].find((name) => name.startsWith('media:') && !before.has(name)))
    }
    const [beach, garden] = [await add('beach'), await add('garden')]
    await f.sync()
    expect(f.record.wasSent(beach) && f.record.wasSent(garden)).toBe(true)
    await f.turnOff(f.ann)
    await f.ann.deletePhoto(beach.slice('media:'.length))
    f.house.ck.clearInjections()
    await f.turnOn(f.ann, 'use')
    // The garden is on every device now; the beach is an empty place ("Not shared yet", section 9).
    await allWell(f)
    expect(f.ipad.rows().has(beach)).toBe(true)
    expect([f.record.photoNeverSent(beach), f.record.photoNeverSent(garden)]).toEqual([true, false])

    for (const d of f.devices) d.disk.remove(d.filePath('photo', String(d.rows().get(garden)!.file_name)))
    expect((await f.faults()).join()).toMatch(/photo .* differs: \[null,null,null\]/)
  })
})
