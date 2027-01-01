/** The rows of the table in docs/specs/smart-home.md 4.4, with the command layer on a real database and the native side in memory. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { currentBackupJob, endBackupJob, tryStartBackupJob } from '../backup/busy'
import { createDriver, type Driver } from '../db/driver'
import { runMigrations } from '../db/migrations'
import { openNodeConnection } from '../db/testing/node-driver'
import { fakeQueue, type FakeQueue } from './testing/native-queue'
import type { Command, Envelope } from './types'

const ios = vi.hoisted(() => ({ create: async (): Promise<string> => 'ek-1', created: 0, granted: true }))
vi.mock('expo-calendar', () => ({
  getCalendarPermissionsAsync: async () => ({ status: ios.granted ? 'granted' : 'denied', granted: ios.granted, canAskAgain: false }),
  getCalendarsAsync: async () => [{ id: 'ek-work', title: 'Work', color: '#336699', allowsModifications: true, source: { id: 's', name: 'iCloud', type: 'caldav' } }],
  createEventAsync: () => (ios.created++, ios.create()),
}))
vi.mock('expo-secure-store', () => ({ deleteItemAsync: async () => undefined, getItemAsync: async () => null, setItemAsync: async () => undefined }))

const { createCommandBridge } = await import('./bridge')
const { eraseAll, exportJson } = await import('../db/backup')
const { KV_KEYS, kvSet } = await import('../db/kv')
const { describeHeld } = await import('./held')
const { restoreFlow } = await import('../backup/flows')

const NOW = Date.parse('2026-12-29T15:00:00Z')
const SAVED = 'I saved that. OpenSlate will add it when it opens next.'
const BUSY = 'OpenSlate is busy. Please try again.'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const text = (n: number, command: Command | Record<string, unknown>, over: Partial<Envelope> = {}) =>
  JSON.stringify({ version: 1, id: id(n), command, createdAt: '2026-12-29T14:59:58Z', timeZone: 'America/New_York', source: 'siri', locked: true, voiceOnly: null, ...over })
const add = (n: number, items: string, over: Partial<Envelope> = {}) => text(n, { kind: 'grocery.add', items }, over)
const nineDaysAgo = { createdAt: '2026-12-20T15:00:00Z' }

let conn: ReturnType<typeof openNodeConnection>
let db: Driver
let q: FakeQueue
/** Fails the next statement that contains it. */
let failAt: string | null
/** Runs before each transaction begins. */
let beforeTx: (() => void) | null
let open: () => Promise<Driver>
let changed: ReturnType<typeof vi.fn<() => void>>
let logged: string[]
const eventAdded = vi.fn(async () => undefined)
const wrote = vi.fn()

const bridge = () => createCommandBridge({ native: q, db: () => open(), busy: () => currentBackupJob() !== null, changed, isPad: false, eventAdded, wrote, now: () => NOW })
const items = async () => (await db.all<{ text: string }>('SELECT text FROM list_items ORDER BY sort_order, id')).map((r) => r.text)
const places = () => q.files.map((f) => `${f.id.slice(-1)} ${f.place}`)
const heard = () => q.said.map((s) => s.sentence)
async function say(n: number, command: string, opts?: { saved?: boolean }) {
  await bridge().fromIntent(q.intent(id(n), command, opts), command)
  return heard().at(-1)
}

beforeEach(async () => {
  vi.stubGlobal('__DEV__', true)
  logged = []
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...args) => void logged.push(JSON.stringify(args)))
  conn = openNodeConnection()
  failAt = null
  beforeTx = null
  const real = createDriver(
    {
      ...conn,
      exec: async (sql) => {
        if (failAt && sql.includes(failAt)) {
          failAt = null
          throw new Error('disk I/O error near milk')
        }
        return conn.exec(sql)
      },
    },
    { watchdogMs: false }
  )
  db = { ...real, tx: (fn) => (beforeTx?.(), real.tx(fn)) }
  open = async () => db
  await runMigrations(db)
  await db.exec("INSERT INTO households (id, name) VALUES ('h1', 'Home')")
  q = fakeQueue()
  changed = vi.fn()
  eventAdded.mockReset().mockResolvedValue(undefined)
  wrote.mockReset()
  Object.assign(ios, { create: async () => 'ek-1', created: 0, granted: true })
})
afterEach(() => {
  const job = currentBackupJob()
  if (job) endBackupJob(job)
  conn.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('after a write by voice', () => {
  it('says so once, after the answer and before the time from iOS ends, and an error there changes nothing', async () => {
    wrote.mockImplementation(() => {
      expect(heard()).toEqual(['Added milk to Groceries.'])
      expect(q.working.size).toBe(1)
      throw new Error('no sync')
    })
    await say(1, add(1, 'milk'))
    expect(wrote).toHaveBeenCalledTimes(1)
    expect(q.working.size).toBe(0)
  })

  it('after the reminders of an event', async () => {
    const event = { kind: 'event.add', title: 'Piano', start: '2026-12-30T15:00' }
    await say(1, text(1, event), { saved: false })
    expect(wrote).not.toHaveBeenCalled()
    const { runCommand } = await import('./run')
    const asked = await runCommand(JSON.parse(text(1, event)), { db: open, claim: () => true, isPad: false, now: () => NOW })
    eventAdded.mockImplementation(async () => {
      await Promise.resolve()
      expect(wrote).not.toHaveBeenCalled()
      return undefined
    })
    await say(1, text(1, { ...event, confirmed: asked.outcome.kind === 'confirm' ? asked.outcome.token : '' }))
    expect(eventAdded).toHaveBeenCalledTimes(1)
    expect(wrote).toHaveBeenCalledTimes(1)
  })

  it('also for one that waited in the queue, and not for a question, one that was done before, or one added on the card', async () => {
    q.put(id(1), add(1, 'milk'))
    await bridge().drain()
    expect(wrote).toHaveBeenCalledTimes(1)
    await say(1, add(1, 'milk'))
    await say(2, text(2, { kind: 'grocery.read' }), { saved: false })
    q.put(id(3), add(3, 'eggs', nineDaysAgo), 'ask')
    expect(await bridge().addHeld(id(3))).toMatchObject({ done: true })
    expect(await items()).toEqual(['Milk', 'Eggs'])
    expect(wrote).toHaveBeenCalledTimes(1)
  })
})

describe('a command from an intent', () => {
  it('is applied, its file is deleted, and Siri says what was done', async () => {
    expect(await say(1, add(1, 'milk'))).toBe('Added milk to Groceries.')
    expect(await items()).toEqual(['Milk'])
    expect(q.files).toEqual([])
    expect(q.working.size).toBe(0)
  })

  it('is not written after Swift has given up, and waits', async () => {
    const run = q.intent(id(1), add(1, 'milk'))
    q.giveUp(run)
    await bridge().fromIntent(run, add(1, 'milk'))
    expect(await items()).toEqual([])
    expect(places()).toEqual(['1 waiting'])
    await bridge().drain()
    await bridge().drain()
    expect(await items()).toEqual(['Milk'])
    expect(q.files).toEqual([])
  })

  it('that was given up after the claim is written once', async () => {
    const run = q.intent(id(1), add(1, 'milk'))
    const claim = q.claim
    q.claim = (r) => {
      const ok = claim(r)
      q.giveUp(r)
      return ok
    }
    await bridge().fromIntent(run, add(1, 'milk'))
    await bridge().drain()
    expect(await items()).toEqual(['Milk'])
    expect(q.files).toEqual([])
    expect(heard()).toEqual([null])
  })

  it('that asks something is answered, and has no file', async () => {
    await say(1, add(1, 'milk'))
    expect(await say(2, text(2, { kind: 'grocery.read' }), { saved: false })).toBe('There is one thing on Groceries: milk.')
    expect(q.files).toEqual([])
  })

  it('is not said to be saved when it was not', async () => {
    open = () => Promise.reject(new Error('locked'))
    expect(await say(1, add(1, 'milk'), { saved: false })).toBe("That didn't work. Nothing was changed.")
  })

  it('that cannot be understood, or waits for a person, stays where a person sees it', async () => {
    await say(1, add(1, 'milk '.repeat(500)))
    await say(2, add(2, 'milk', nineDaysAgo))
    expect(places()).toEqual(['1 aside', '2 ask'])
  })
})

describe('the commit fails after the claim', () => {
  it('Siri says that it was saved, and the next run adds it once', async () => {
    failAt = 'COMMIT'
    expect(await say(1, add(1, 'milk'))).toBe(SAVED)
    expect(failAt).toBeNull()
    expect(await items()).toEqual([])
    expect(places()).toEqual(['1 waiting'])
    await bridge().drain()
    await bridge().drain()
    expect(await items()).toEqual(['Milk'])
    expect(q.files).toEqual([])
  })
})

describe('an intent that gives back what it added (the trial for Siri AI, section 5.8)', () => {
  it('hears "done" only for what is on the list, now or from an earlier run', async () => {
    const done = async (n: number, command: string) => (await say(n, command), q.done.at(-1))
    expect(await done(1, add(1, 'milk'))).toBe(true)
    expect([heard().at(-1), await done(1, add(1, 'milk')), heard().at(-1)]).toEqual(['Added milk to Groceries.', true, 'That was already done.'])
    expect(await done(2, add(2, ' '))).toBe(false)
    expect(await done(3, text(3, { kind: 'grocery.read' }))).toBe(false)
    expect(tryStartBackupJob('backup')).toBe(true)
    expect([await done(4, add(4, 'eggs')), places()]).toEqual([false, ['4 waiting']])
    endBackupJob('backup')
    failAt = 'INSERT INTO list_items'
    expect(await done(5, add(5, 'tea'))).toBe(false)
    expect(await items()).toEqual(['Milk'])
  })
})

describe('the app ends after the commit, before the file is deleted', () => {
  it.each(['', "DELETE FROM list_items"])('the next start only deletes the file, also when the item is gone since (%j)', async (since) => {
    const finish = q.finish
    q.finish = () => {
      throw new Error('ended')
    }
    await say(1, add(1, 'milk'))
    expect(places()).toEqual(['1 waiting'])
    if (since) await db.exec(since)
    q.finish = finish
    q.endApp()
    await bridge().drain()
    expect(await items()).toEqual(since ? [] : ['Milk'])
    expect(q.files).toEqual([])
  })
})

describe('the queue', () => {
  it('is done once and in order, also when it is asked for several times at once and a command arrives meanwhile', async () => {
    for (const [n, what] of ['one tea', 'two tea', 'three tea'].entries()) q.put(id(n + 1), add(n + 1, what))
    const b = bridge()
    const live = q.intent(id(9), add(9, 'milk'))
    await Promise.all([b.drain(), b.drain(), b.fromIntent(live, add(9, 'milk')), b.drain()])
    expect((await items()).filter((t) => t !== 'Milk')).toEqual(['One tea', 'Two tea', 'Three tea'])
    expect((await items()).filter((t) => t === 'Milk')).toHaveLength(1)
    expect(q.files).toEqual([])
  })

  it('takes what is saved while it is being emptied', async () => {
    q.put(id(1), add(1, 'milk'))
    const take = q.take
    q.take = (i) => {
      if (i === id(1)) q.put(id(2), add(2, 'eggs'))
      return take(i)
    }
    await bridge().drain()
    expect(await items()).toEqual(['Milk', 'Eggs'])
  })

  it('goes on after files that are broken, unknown, or hold another command than their name says', async () => {
    q.put(id(1), '{"version":1,')
    q.put(id(2), undefined)
    q.put(id(3), text(3, { kind: 'house.explode' }))
    q.put(id(4), add(5, 'poison'))
    q.put(id(6), '[]')
    q.put(id(7), add(7, 'milk'))
    await bridge().drain()
    expect(await items()).toEqual(['Milk'])
    expect(places()).toEqual(['1 aside', '2 aside', '3 aside', '4 aside', '6 aside'])
  })

  it('tries each command once per pass, also when the writes fail', async () => {
    q.put(id(1), add(1, 'milk'))
    q.put(id(2), add(2, 'eggs'))
    failAt = 'COMMIT'
    await bridge().drain()
    expect(await items()).toEqual(['Eggs'])
    expect(places()).toEqual(['1 waiting'])
  })

  it('ends the pass when the database does not open, and keeps all of them', async () => {
    q.put(id(1), add(1, 'milk'))
    q.put(id(2), add(2, 'eggs'))
    open = vi.fn(() => Promise.reject(new Error('unable to open database file')))
    await bridge().drain()
    expect(open).toHaveBeenCalledTimes(1)
    expect(places()).toEqual(['1 waiting', '2 waiting'])
    open = async () => db
    await bridge().drain()
    expect(await items()).toEqual(['Milk', 'Eggs'])
  })

  it('waits until there is a household', async () => {
    await db.exec('DELETE FROM households')
    q.put(id(1), add(1, 'milk'))
    await bridge().drain()
    expect(places()).toEqual(['1 waiting'])
  })

  it('never rejects when the native side is gone', async () => {
    q.waiting = () => {
      throw new Error('module destroyed')
    }
    await expect(bridge().drain()).resolves.toBeUndefined()
  })
})

describe('while the data of the device is replaced or copied', () => {
  it.each(['backup', 'restore', 'erase', 'join'] as const)('nothing runs (%s)', async (job) => {
    tryStartBackupJob(job)
    expect(await say(1, add(1, 'milk'))).toBe(SAVED)
    expect(await say(2, text(2, { kind: 'grocery.read' }), { saved: false })).toBe(BUSY)
    await bridge().drain()
    expect(await items()).toEqual([])
    expect(places()).toEqual(['1 waiting'])
    endBackupJob(job)
    await bridge().drain()
    expect(await items()).toEqual(['Milk'])
  })

  it('a join that begins between the call and the transaction is seen', async () => {
    beforeTx = () => void tryStartBackupJob('join')
    expect(await say(1, add(1, 'milk'))).toBe(SAVED)
    expect(await items()).toEqual([])
    beforeTx = null
    endBackupJob('join')
    await bridge().drain()
    expect(await items()).toEqual(['Milk'])
  })

  it('a key that an app left behind when it ended during a join holds up nothing', async () => {
    await db.run("INSERT INTO kv (key, value) VALUES ('sync.join', 'old')")
    expect(await say(1, add(1, 'milk'))).toBe('Added milk to Groceries.')
  })

  it('a queue that was emptied for it is not said to be saved, and nothing comes back afterwards', async () => {
    const command = add(1, 'milk')
    const run = q.intent(id(1), command)
    tryStartBackupJob('erase')
    q.clear([id(1)])
    await bridge().fromIntent(run, command)
    expect(heard()).toEqual(["That didn't work. Nothing was changed."])
    await eraseAll(db)
    endBackupJob('erase')
    await db.exec("INSERT INTO households (id, name) VALUES ('h2', 'New')")
    await bridge().drain()
    expect(await items()).toEqual([])
  })
})

describe('a command that is said while the question before a restore is on the screen', () => {
  it('stays, is called saved, and is added to the household that came; the one of the question goes', async () => {
    await db.exec("INSERT INTO members (id, household_id, name, role, color) VALUES ('m1', 'h1', 'Alex', 'admin', '#f00')")
    const backup = JSON.stringify(await exportJson(db))
    q.put(id(1), add(1, 'old tea'))
    const asked: string[] = []
    const waiting = { ids: () => q.undone(), clear: (ids: readonly string[]) => q.clear(ids) }
    const restored = await restoreFlow(
      {
        waiting,
        currentMember: () => ({ role: 'admin' }),
        isPinSet: async () => false,
        requestPin: async () => true,
        hasAdminAccessNow: async () => true,
        confirm: async (_title: string, message?: string) => {
          asked.push(message ?? '')
          await say(2, add(2, 'milk'))
          return true
        },
        alert: async () => undefined,
        getDb: async () => db,
        pickFile: async () => ({ uri: 'file:///x.json', size: backup.length }),
        readText: async () => backup,
        deleteFile: () => undefined,
      },
      { requireAdmin: true, pin: true }
    )
    expect(restored).not.toBeNull()
    expect(asked[0]).toContain('One thing you told Siri')
    expect(heard()).toEqual([SAVED])
    expect(places()).toEqual(['2 waiting'])
    await bridge().drain()
    expect(await items()).toEqual(['Milk'])
  })
})

describe('what a person decides', () => {
  const nine = add(1, 'milk', nineDaysAgo)

  it('an old command is asked about, not added, and Add adds it once', async () => {
    q.put(id(1), nine)
    await bridge().drain()
    expect(places()).toEqual(['1 ask'])
    await bridge().drain()
    expect(await items()).toEqual([])
    const b = bridge()
    const [first, second] = await Promise.all([b.addHeld(id(1)), b.addHeld(id(1))])
    expect(first).toEqual({ done: true, sentence: 'Added milk to Groceries.' })
    expect(second.done).toBe(false)
    expect(await items()).toEqual(['Milk'])
    expect(q.files).toEqual([])
    expect(changed).toHaveBeenCalled()
  })

  it('it stays when Add does not work, and does not promise to be added later', async () => {
    q.put(id(1), nine, 'ask')
    failAt = 'COMMIT'
    expect(await bridge().addHeld(id(1))).toEqual({ done: false, sentence: "That didn't work. Nothing was changed." })
    expect(places()).toEqual(['1 ask'])
    expect((await bridge().addHeld(id(1))).done).toBe(true)
  })

  it('nothing heard is said so, and leaves no file and no card', async () => {
    for (const [n, said] of ['', '   ', ', and'].entries()) expect(await say(n + 1, add(n + 1, said)), said).toBe("I didn't hear what to add.")
    expect(q.files).toEqual([])
    expect(q.held()).toEqual([])
  })

  it.each<[object, string]>([
    [{ text: '' }, "I didn't hear what to add."],
    [{ text: ' , . ' }, "I didn't hear what to add."],
    [{ text: 'and the' }, "What day is it?"],
    [{ title: ' ', start: '2026-12-30T15:00' }, "I didn't hear what the event is called. What is it?"],
  ])('an event without any words leaves no card either: %j', async (values, sentence) => {
    expect(await say(1, text(1, { kind: 'event.add', ...values }))).toBe(sentence)
    expect([q.files, q.held()]).toEqual([[], []])
  })

  it('an event with some words is still there for a person', async () => {
    await say(1, text(1, { kind: 'event.add', text: 'tomorrow at three' }))
    await say(2, text(2, { kind: 'event.add', text: 'Dentist' }))
    expect(places()).toEqual(['1 ask', '2 ask'])
  })

  it('a file that was changed into something else is set aside', async () => {
    q.put(id(1), 'null', 'ask')
    expect((await bridge().addHeld(id(1))).done).toBe(false)
    expect(places()).toEqual(['1 aside'])
  })
})

describe('an event that Siri adds (section 5.6)', () => {
  const WORDS = 'Dentist tomorrow at three'
  const said = (words: string, confirmed?: string) => text(1, { kind: 'event.add', text: words, ...(confirmed && { confirmed }) })
  const events = async () => (await db.all<{ title: string }>('SELECT title FROM events')).map((e) => e.title)
  beforeEach(() => db.exec("UPDATE households SET timezone = 'America/New_York'"))
  /** The first step: the event is read back. Gives the token of the yes. */
  const readBack = async () => {
    expect(await say(1, said(WORDS))).toBe('Dentist, tomorrow, Wednesday, December 30, at 3 PM. Shall I add it?')
    const question = q.asked.at(-1)!
    if (question.kind !== 'confirm') throw new Error('No question')
    return question.token
  }
  const answer = async (command: string, yes: boolean) => {
    await bridge().fromIntent(q.again(id(1), command, { yes }), command)
    return heard().at(-1)
  }

  it('Swift gets the question with the event for the form, and nothing is written before the yes', async () => {
    const token = await readBack()
    expect(q.asked).toEqual([{ kind: 'confirm', token, event: JSON.stringify({ title: 'Dentist', start: '2026-12-30T15:00:00', end: '2026-12-30T16:00:00', allDay: false }) }])
    expect([places(), await events()]).toEqual([['1 ask'], []])
    expect(await answer(said(WORDS, token), true)).toBe('Added.')
    expect([q.files, await events(), q.asked.at(-1)]).toEqual([[], ['Dentist'], null])
  })

  it('what is missing is asked for, and what is no question has none', async () => {
    expect(await say(1, said('Dentist'))).toContain('What day is it?')
    expect(q.asked).toEqual([{ kind: 'missing', what: 'day' }])
    expect(await answer(said('Dentist, tomorrow evening'), false)).toMatch(/\?$/)
    expect(q.asked.at(-1)).toEqual({ kind: 'missing', what: 'time' })
    expect(await answer(said('Dentist, tomorrow evening, at seven'), false)).toContain('Shall I add it?')
    expect([places(), await events()]).toEqual([['1 ask'], []])
    await say(2, add(2, 'milk'))
    expect(q.asked.at(-1)).toBeNull()
  })

  it('time first, then the day, the name and the yes: one event', async () => {
    // Half past four: three o'clock is over, so the day is asked for.
    const later = (words: string, confirmed?: string) => text(1, { kind: 'event.add', text: words, ...(confirmed && { confirmed }) }, { createdAt: '2026-12-29T21:30:00Z' })
    expect(await say(1, later('At three'))).toContain('What day is it?')
    // Nothing yet that a card could show.
    expect(q.files).toEqual([])
    expect(await answer(later('At three, tomorrow'), false)).toContain('What is it?')
    expect([places(), q.asked.at(-1)]).toEqual([['1 ask'], { kind: 'missing', what: 'title' }])
    expect(await answer(later('At three, tomorrow, Dentist'), false)).toBe('Dentist, tomorrow, Wednesday, December 30, at 3 PM. Shall I add it?')
    const question = q.asked.at(-1)!
    expect(await answer(later('At three, tomorrow, Dentist', question.kind === 'confirm' ? question.token : ''), true)).toBe('Added.')
    await bridge().drain()
    expect([q.files, await events()]).toEqual([[], ['Dentist']])
  })

  it('a no leaves nothing', async () => {
    await readBack()
    q.clear([id(1)])
    await bridge().drain()
    expect([q.files, q.held(), await events()]).toEqual([[], [], []])
  })

  it('an app that ends before the yes adds nothing by itself, and one that ends after it adds the event once', async () => {
    const token = await readBack()
    q.endApp()
    await bridge().drain()
    expect([places(), await events()]).toEqual([['1 ask'], []])
    q.again(id(1), said(WORDS, token), { yes: true })
    q.endApp()
    await bridge().drain()
    await bridge().drain()
    expect([q.files, await events()]).toEqual([[], ['Dentist']])
  })

  it('a yes that Siri sends again after it was done says so', async () => {
    const token = await readBack()
    await answer(said(WORDS, token), true)
    expect(await say(1, said(WORDS, token))).toBe('That was already done.')
    expect([q.files, await events()]).toEqual([[], ['Dentist']])
  })

  it('a yes after the time of Swift is over is done by the next pass, once', async () => {
    const token = await readBack()
    const run = q.again(id(1), said(WORDS, token), { yes: true })
    q.giveUp(run)
    await Promise.all([bridge().fromIntent(run, said(WORDS, token)), bridge().drain()])
    await bridge().drain()
    expect([q.files, await events()]).toEqual([[], ['Dentist']])
  })

  it('Add on the card and the yes at the same time add it once', async () => {
    const token = await readBack()
    const card = describeHeld(q.held()[0]!, NOW, { zone: 'America/New_York', format: '12h' }).event
    const b = bridge()
    const run = q.again(id(1), said(WORDS, token), { yes: true })
    await Promise.all([b.addHeld(id(1), undefined, card), b.fromIntent(run, said(WORDS, token))])
    await b.drain()
    expect([q.files, await events()]).toEqual([[], ['Dentist']])
  })

  it('after Add on the card, or a delete of all data, the yes writes nothing', async () => {
    const token = await readBack()
    const card = describeHeld(q.held()[0]!, NOW, { zone: 'America/New_York', format: '12h' }).event
    expect((await bridge().addHeld(id(1), undefined, card)).done).toBe(true)
    expect(await answer(said(WORDS, token), true)).toBe('That was already done.')
    expect(await events()).toEqual(['Dentist'])
    q.said = []
    await db.exec("DELETE FROM events; DELETE FROM kv WHERE key LIKE 'commands.%'")
    expect(await answer(said(WORDS, token), true)).toBe("That didn't work. Nothing was changed.")
    expect([q.files, await events()]).toEqual([[], []])
  })

  it('an event that changed between the question and the yes is read back again', async () => {
    const call = (confirmed?: string) => text(1, { kind: 'event.add', title: 'Call', start: '2026-12-30T20:00:00Z', ...(confirmed && { confirmed }) })
    await say(1, call())
    const question = q.asked[0]!
    await db.exec("UPDATE households SET timezone = 'America/Denver'")
    expect(await answer(call(question.kind === 'confirm' ? question.token : ''), true)).toContain('at 1 PM, Mountain Time. Shall I add it?')
    expect([places(), await events()]).toEqual([['1 ask'], []])
  })
})

describe('an event, which needs a yes', () => {
  const DENTIST = { kind: 'event.add', text: 'Dentist tomorrow at three' }
  const events = () => db.all('SELECT title, start_time FROM events')
  const ADDED = [{ title: 'Dentist', start_time: '2026-12-30T15:00:00' }]
  const CLOCK = { zone: 'America/New_York', format: '12h' as const }
  /** The event that the card names. */
  const shown = (n = 1, clock = CLOCK) => describeHeld(q.held().find((h) => h.id === id(n))!, NOW, clock).event
  beforeEach(() => db.exec("UPDATE households SET timezone = 'America/New_York'"))
  const useIos = async () => {
    await kvSet(db, KV_KEYS.deviceCalendarSelected, JSON.stringify(['ek-work']))
    await kvSet(db, KV_KEYS.deviceCalendarTarget, 'ek-work')
  }

  it('one that waited is asked about and not added, and Add on the card that names it is the yes', async () => {
    q.put(id(1), text(1, DENTIST))
    await bridge().drain()
    expect([places(), await events()]).toEqual([['1 ask'], []])
    expect(await bridge().addHeld(id(1), undefined, shown())).toEqual({ done: true, sentence: 'Added.' })
    expect([q.files, await events()]).toEqual([[], ADDED])
  })

  it('when the card names another event than the one that would be added, the event is read out first', async () => {
    q.put(id(1), text(1, { kind: 'event.add', title: 'Call', start: '2026-12-30T20:00:00Z' }), 'ask')
    const b = bridge()
    const first = await b.addHeld(id(1), undefined, shown(1, { ...CLOCK, zone: 'America/Denver' }))
    expect(first).toEqual({ done: false, sentence: 'Call, tomorrow, Wednesday, December 30, at 3 PM. Shall I add it?', next: { confirmed: expect.any(String) } })
    expect([places(), await events()]).toEqual([['1 ask'], []])
    expect((await b.addHeld(id(1), first.next)).done).toBe(true)
    expect(await events()).toHaveLength(1)
  })

  it('so it is when the card names none, and when there is more to say', async () => {
    q.put(id(1), text(1, DENTIST), 'ask')
    q.put(id(2), text(2, DENTIST, nineDaysAgo), 'ask')
    expect(await bridge().addHeld(id(1))).toMatchObject({ done: false, next: {} })
    const old = await bridge().addHeld(id(2), undefined, shown(2))
    expect(old).toMatchObject({ done: false, sentence: 'Dentist, Monday, December 21, at 3 PM. That has already passed. Shall I add it?' })
    expect(await events()).toEqual([])
    expect((await bridge().addHeld(id(2), old.next, shown(2))).done).toBe(true)
  })

  it('a yes is only for the event that was read out', async () => {
    q.put(id(1), text(1, { kind: 'event.add', title: 'Call', start: '2026-12-30T20:00:00Z' }), 'ask')
    await db.exec("UPDATE households SET timezone = 'America/Denver'")
    const first = await bridge().addHeld(id(1))
    expect(first.sentence).toBe('Call, tomorrow, Wednesday, December 30, at 1 PM, Mountain Time. Shall I add it?')
    await db.exec("UPDATE households SET timezone = 'America/New_York'")
    // Also when the card has changed with it, and there is nothing more to say.
    expect(await bridge().addHeld(id(1), first.next, shown())).toMatchObject({ done: false, sentence: 'Call, tomorrow, Wednesday, December 30, at 3 PM. Shall I add it?' })
    expect(await events()).toEqual([])
  })

  it.each([{ title: 'Dentists' }, { start: '2026-12-30T14:00:00' }, { end: '2026-12-30T17:00:00' }, { allDay: true }])('the card has to name exactly the event: not %j', async (other) => {
    q.put(id(1), text(1, DENTIST), 'ask')
    expect((await bridge().addHeld(id(1), undefined, { ...shown()!, ...other })).done).toBe(false)
    expect(await events()).toEqual([])
  })

  it('that goes into OpenSlate, because the calendar of iOS cannot be reached, says so first', async () => {
    await useIos()
    ios.granted = false
    q.put(id(1), text(1, DENTIST), 'ask')
    expect(await bridge().addHeld(id(1), undefined, shown())).toMatchObject({ done: false, sentence: expect.stringContaining('It goes into OpenSlate') })
    expect(await events()).toEqual([])
  })

  it('one that may be there already is only added after the person was told to look', async () => {
    await useIos()
    q.put(id(1), text(1, DENTIST), 'ask')
    ios.create = async () => { throw new Error('no') }
    const first = await bridge().addHeld(id(1), undefined, shown())
    expect(first).toEqual({ done: false, sentence: 'This may already be in your calendar. Please look there first. Add it again?', next: { confirmed: expect.any(String), allowStarted: true } })
    ios.create = async () => 'ek-1'
    // Without that step, as after a new start of the app, it is told again.
    expect(await bridge().addHeld(id(1), undefined, shown())).toMatchObject({ done: false, next: { allowStarted: true } })
    expect(ios.created).toBe(1)
    expect(await bridge().addHeld(id(1), first.next, shown())).toEqual({ done: true, sentence: 'Added.' })
    expect([ios.created, q.files]).toEqual([2, []])
  })

  it('that went into a calendar of iOS is not called busy when a backup begins before the note', async () => {
    await useIos()
    q.put(id(1), text(1, DENTIST), 'ask')
    ios.create = async () => {
      tryStartBackupJob('backup')
      return 'ek-1'
    }
    expect(await bridge().addHeld(id(1), undefined, shown())).toEqual({ done: true, sentence: 'Added.' })
    expect(ios.created).toBe(1)
  })

  it('plans the reminders after the answer and before the time from iOS ends, and nothing else does', async () => {
    const order: string[] = []
    q.put(id(1), text(1, DENTIST), 'ask')
    const [finish, endWork] = [q.finish, q.endWork]
    q.finish = (...args) => (order.push('answer'), finish(...args))
    q.endWork = (n) => (order.push('end'), endWork(n))
    eventAdded.mockImplementation(async () => void order.push('reminders'))
    await bridge().addHeld(id(1))
    expect(order).toEqual(['answer', 'end'])
    order.length = 0
    await bridge().addHeld(id(1), undefined, shown())
    expect(order).toEqual(['answer', 'end', 'answer', 'reminders', 'end'])
    await say(2, add(2, 'milk'))
    expect(eventAdded).toHaveBeenCalledTimes(1)
  })

  it('reminders that fail, or never end, change nothing', async () => {
    q.put(id(1), text(1, DENTIST), 'ask')
    eventAdded.mockRejectedValue(new Error('no'))
    expect((await bridge().addHeld(id(1), undefined, shown())).done).toBe(true)
    expect(q.working.size).toBe(0)
  })
})

it('nothing that was said reaches the log', async () => {
  failAt = 'COMMIT'
  await say(1, add(1, 'milk'))
  await say(2, add(2, 'milk'))
  q.put(id(3), '{"milk')
  q.put(id(4), add(5, 'milk'))
  await bridge().drain()
  expect(logged.length).toBeGreaterThan(0)
  expect(logged.join('\n')).not.toMatch(/milk/i)
})
