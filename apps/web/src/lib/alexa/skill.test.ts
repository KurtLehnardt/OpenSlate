/** A family that talks to Alexa, with the app that is there, away, or not connected yet. */
import { beforeEach, describe, expect, it } from 'vitest'
import { splitItems, type AlexaSnapshot } from '@skylite/shared'
import { CODE_TRIES, handleDevice, type DeviceDeps } from './device'
import { readRequest, writeAnswer } from './envelope'
import { answer, type AlexaAnswer, type AlexaState, type SkillDeps } from './skill'
import { memoryStore } from './testing/memory-store'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** Thursday, 31 December 2026, 13:00 in Phoenix. */
const NOON = Date.parse('2026-12-31T20:00:00Z')

const SNAPSHOT: AlexaSnapshot = {
  version: 1,
  timeZone: 'America/Phoenix',
  groceries: { list: 'Groceries', open: ['Milk', 'Bread'] },
  dinners: [
    { day: '2026-12-31', say: 'tacos, with rice.' },
    { day: '2027-01-01', say: 'Pizza.' },
    { day: '2027-01-02', say: 'Nothing is planned for dinner.' },
  ],
  people: [
    { id: 'm1', name: 'Zoë' },
    { id: 'm2', name: 'Toby' },
    { id: 'm3', name: 'Emma' },
  ],
  chores: [
    {
      day: '2026-12-31',
      items: [
        { id: 'c1', title: 'Wash dishes', left: ['m2'], done: [] },
        { id: 'c2', title: 'Feed the cat', left: ['m3'], done: [] },
        { id: 'c3', title: 'Feed the fish', left: ['m2'], done: [] },
        { id: 'c4', title: 'Make your bed', left: ['m2', 'm3'], done: [] },
        { id: 'c5', title: 'Take out trash', left: [], done: [], anyone: 'left' },
        { id: 'c6', title: 'Homework', left: [], done: ['m3'] },
        { id: 'c7', title: 'Pack lunch for school', left: ['m1'], done: [] },
      ],
    },
    { day: '2027-01-01', items: [] },
  ],
}

let now: number
let n: number
let db: ReturnType<typeof memoryStore>
let deps: SkillDeps & DeviceDeps
let token: string
let state: AlexaState

beforeEach(() => {
  now = NOON
  n = 0
  db = memoryStore()
  state = {}
  deps = {
    store: db.store,
    now: () => now,
    hash: (what, value) => `#${what}:${value}`,
    seal: (text) => `sealed:${text}`,
    open: (sealed) => {
      if (!sealed.startsWith('sealed:')) throw new Error('another key')
      return sealed.slice(7)
    },
    newCode: () => String(++n).padStart(6, '0'),
    newToken: () => String(++n).padStart(43, 't'),
    commandId: (id) => `00000000-0000-4000-8000-${id.padStart(12, '0')}`,
  }
})

const say = async (intent: string | null, slots: Record<string, string> = {}, over: { user?: string; type?: string; requestId?: string } = {}): Promise<AlexaAnswer> => {
  const said = (await answer(
    { user: over.user ?? 'family', requestId: over.requestId ?? String(++n), type: over.type ?? 'IntentRequest', intent, slots, isNew: true, state },
    deps
  ))!
  state = said.state ?? {}
  return said
}
const words = async (...args: Parameters<typeof say>) => (await say(...args)).say
const device = (body: object, as = token) => handleDevice(as ? `Bearer ${as}` : null, JSON.stringify(body), deps)
const sync = async (more: object = {}) => (await device({ op: 'sync', done: [], ...more })).body as { commands: { id: string; at: string; command: object }[]; needsSnapshot: boolean }

async function connect(user = 'family'): Promise<string> {
  const { code } = await say('ConnectIntent', {}, { user })
  return ((await device({ op: 'link', code }, '')).body as { token: string }).token
}
/** The app is there and has sent its copy. */
async function ready(snapshot: AlexaSnapshot = SNAPSHOT) {
  token = await connect()
  await sync({ snapshot })
}

describe('connecting', () => {
  it('gives a code for whatever is said first, and the app gets a token for it', async () => {
    const said = await say('DinnerIntent')
    expect(said.code).toBe('000002')
    token = ((await device({ op: 'link', code: '000002' }, '')).body as { token: string }).token
    expect(token).toHaveLength(43)
    expect(await sync()).toEqual({ commands: [], needsSnapshot: true })
    expect(await words('DinnerIntent')).toMatch(/^OpenSlate has not sent anything yet/)
    expect(await sync({ snapshot: SNAPSHOT })).toEqual({ commands: [], needsSnapshot: false })
    expect(await words('DinnerIntent')).toBe('Tacos, with rice.')
  })

  it('keeps no token, code, account or copy that could be read', async () => {
    await ready()
    await words('AddGroceriesIntent', { items: 'eggs' })
    const { hash } = deps
    expect(db.links[0]).toMatchObject({ user: hash('user', 'family'), token: hash('token', token), code: null })
    expect(db.links[0].snapshot?.startsWith('sealed:')).toBe(true)
    expect(db.commands[0].body.startsWith('sealed:')).toBe(true)
  })

  it('takes a code once, for ten minutes and for a few tries', async () => {
    const wrong = { status: 400, body: { error: 'wrong_code' } }
    const { code } = await say('ConnectIntent')
    now += 10 * MINUTE
    expect(await device({ op: 'link', code }, '')).toEqual(wrong)

    const second = await say('ConnectIntent')
    expect((await device({ op: 'link', code: second.code }, '')).status).toBe(200)
    expect(await device({ op: 'link', code: second.code }, '')).toEqual(wrong)

    const third = await say('ConnectIntent')
    for (let i = 0; i < CODE_TRIES; i++) expect(await device({ op: 'link', code: '999999' }, '')).toEqual(wrong)
    expect(await device({ op: 'link', code: third.code }, '')).toEqual(wrong)
  })

  it('many tries at the same moment are still only a few', async () => {
    await say('ConnectIntent')
    let compared = 0
    const count = db.store.countTry
    db.store.countTry = async (code) => {
      const mine = await count(code)
      if (mine) compared++
      return mine
    }
    await Promise.all(Array.from({ length: 50 }, (_, i) => device({ op: 'link', code: String(100_000 + i) }, '')))
    expect(compared).toBeLessThanOrEqual(CODE_TRIES)
  })

  it('another device takes over: the old token is dead, and what waited is gone', async () => {
    await ready()
    now += HOUR
    await words('AddGroceriesIntent', { items: 'eggs' })
    const old = token
    const { say: said, code } = await say('ConnectIntent')
    expect(said).toMatch(/another device/)
    // Until the code is used the old one goes on.
    expect((await device({ op: 'sync', done: [] }, old)).status).toBe(200)
    token = ((await device({ op: 'link', code }, '')).body as { token: string }).token
    expect(await device({ op: 'sync', done: [] }, old)).toEqual({ status: 401, body: { error: 'not_connected' } })
    expect(await sync()).toEqual({ commands: [], needsSnapshot: true })
  })

  it('two families hear only their own', async () => {
    await ready()
    const mine = token
    const other = await connect('other')
    await device({ op: 'sync', done: [], snapshot: { ...SNAPSHOT, dinners: [{ day: '2026-12-31', say: 'Soup.' }] } }, other)
    await words('AddGroceriesIntent', { items: 'eggs' }, { user: 'other' })
    expect([await words('DinnerIntent'), await words('DinnerIntent', {}, { user: 'other' })]).toEqual(['Tacos, with rice.', 'Soup.'])
    const theirs = db.commands[0].id
    expect((await sync({ done: [theirs] })).commands).toEqual([])
    expect(db.commands).toHaveLength(1)
    expect(mine).toBe(token)
  })

  it('turning it off removes everything', async () => {
    await ready()
    await words('AddGroceriesIntent', { items: 'eggs' })
    expect((await device({ op: 'unlink' })).status).toBe(200)
    expect([db.links.length, db.commands.length]).toEqual([0, 0])
    expect((await say('DinnerIntent')).code).toBeDefined()
  })

  it('a family that has not opened the app for two months is forgotten', async () => {
    await ready()
    now += 61 * DAY
    expect((await say('DinnerIntent')).code).toBeDefined()
    expect(db.links.map((l) => [l.token, l.snapshot])).toEqual([[null, null]])
  })

  it.each([[{}], [{ op: 'link', code: '12345' }], [{ op: 'link', code: 123456 }], [{ op: 'sync' }], [{ op: 'sync', done: ['x'] }], [{ op: 'sync', done: [], snapshot: { version: 1 } }], [{ op: 'other' }]])('refuses %j', async (body) => {
    await ready()
    expect(await device(body)).toEqual({ status: 400, body: { error: 'invalid_request' } })
  })

  it('refuses a request without the token', async () => {
    await ready()
    for (const as of ['', 'x'.repeat(43), `${token}x`]) expect((await device({ op: 'sync', done: [] }, as)).status).toBe(401)
  })
})

describe('groceries', () => {
  beforeEach(() => ready())

  it('are added, and the app gets what was said, once it is said that it was done', async () => {
    expect(await words('AddGroceriesIntent', { items: 'eggs and oat milk to the grocery list' })).toBe('Added 2 things to Groceries: eggs and oat milk.')
    const { commands } = await sync()
    expect(commands).toEqual([{ id: expect.any(String), at: '2026-12-31T20:00:00.000Z', command: { kind: 'grocery.add', items: 'eggs and oat milk' } }])
    // The app ends before it answers: it comes again, with the same id.
    expect((await sync()).commands).toEqual(commands)
    expect((await sync({ done: [commands[0].id] })).commands).toEqual([])
  })

  it('a request that arrives twice is added once', async () => {
    await words('AddGroceriesIntent', { items: 'eggs' }, { requestId: '7' })
    await words('AddGroceriesIntent', { items: 'eggs' }, { requestId: '7' })
    expect(db.commands).toHaveLength(1)
  })

  it('says that it was only saved while the app is not open', async () => {
    now += 4 * MINUTE
    expect(await words('AddGroceriesIntent', { items: 'eggs' })).toBe('I saved eggs. OpenSlate adds it to the list when it is next open.')
    expect(await words('AddGroceriesIntent', { items: 'butter and jam' })).toBe('I saved 2 things: butter and jam. OpenSlate adds them to the list when it is next open.')
  })

  it('are read with what was said since the copy, and nothing twice', async () => {
    expect(await words('GroceriesIntent')).toBe('There are 2 things on Groceries: milk and bread.')
    await words('AddGroceriesIntent', { items: 'eggs' })
    expect(await words('GroceriesIntent')).toBe('There are 3 things on Groceries: milk, bread and eggs.')
    await sync({ snapshot: { ...SNAPSHOT, groceries: { list: 'Groceries', open: ['Milk', 'Bread', 'Eggs'] } } })
    expect(await words('GroceriesIntent')).toBe('There are 3 things on Groceries: milk, bread and eggs.')
  })

  it('say how old the list is when the app was not open for hours', async () => {
    now += 5 * HOUR
    expect(await words('GroceriesIntent')).toBe('There are 2 things on Groceries: milk and bread. OpenSlate was last open 5 hours ago.')
    now += 3 * DAY
    expect(await words('GroceriesIntent')).toMatch(/OpenSlate was last open 3 days ago\.$/)
  })

  it('nothing heard, too much, and too many waiting', async () => {
    expect(await say('AddGroceriesIntent')).toMatchObject({ listen: true })
    expect(await words('AddGroceriesIntent', { items: 'to the list' })).toMatch(/^What should I add/)
    expect(await words('AddGroceriesIntent', { items: 'x'.repeat(2001) })).toMatch(/too much at once/)
    for (let i = 0; i < 100; i++) await words('AddGroceriesIntent', { items: `thing ${i}` })
    expect(await words('AddGroceriesIntent', { items: 'eggs' })).toMatch(/^Too much is waiting/)
  })

  it('without a list', async () => {
    await sync({ snapshot: { ...SNAPSHOT, groceries: null } })
    expect(await words('GroceriesIntent')).toBe('There is no grocery list yet.')
    expect(await words('AddGroceriesIntent', { items: 'eggs' })).toBe('Added eggs to Groceries.')
    expect(await words('GroceriesIntent')).toBe('There is one thing on Groceries: eggs.')
  })
})

describe('dinner', () => {
  beforeEach(() => ready())

  it.each([
    [undefined, 'Tacos, with rice.'],
    ['2026-12-31', 'Tacos, with rice.'],
    ['2026-12-31TNI', 'Tacos, with rice.'],
    ['2027-01-01', 'Tomorrow: Pizza.'],
    ['2027-01-02', 'Saturday: Nothing is planned for dinner.'],
    ['2027-02-01', 'I only know dinner for the next week. Please ask for one day of it.'],
    ['2027-W01', 'I only know dinner for the next week. Please ask for one day of it.'],
  ])('for %s', async (day, said) => {
    expect(await words('DinnerIntent', day ? { day } : {})).toBe(said)
  })

  it('today is the day of the household', async () => {
    // 23:30 in Phoenix is the next day in UTC.
    now = Date.parse('2027-01-01T06:30:00Z')
    expect(await words('DinnerIntent')).toMatch(/^Tacos/)
    now += HOUR
    expect(await words('DinnerIntent')).toMatch(/^Pizza/)
  })

  it('does not make up a dinner from an old copy', async () => {
    now += 5 * DAY
    expect(await words('DinnerIntent')).toMatch(/^OpenSlate has not been open for more than a week/)
  })
})

describe('chores', () => {
  beforeEach(() => ready())
  const waiting = async () => (await sync()).commands.map((c) => c.command)

  it('everything that is left, by person', async () => {
    expect(await words('ChoresIntent')).toBe(
      '6 chores are left. Zoë: pack lunch for school. Toby: wash dishes, feed the fish and make your bed. Emma: feed the cat and make your bed. For anyone: take out trash.'
    )
  })

  it.each([
    ['Toby', 'Toby has 3 chores left: wash dishes, feed the fish and make your bed.'],
    ["tobi's", 'Toby has 3 chores left: wash dishes, feed the fish and make your bed.'],
    ['zoe', 'Zoë has one chore left: pack lunch for school.'],
    ['Hanna', "I don't know hanna. I know Zoë, Toby and Emma."],
  ])('for %s', async (who, said) => {
    expect((await words('ChoresIntent', { who })).toLowerCase()).toBe(said.toLowerCase())
  })

  it('checks one off for the only person who has it', async () => {
    expect(await words('ChoreDoneIntent', { chore: 'the dishes as done' })).toBe('Done. Wash dishes is checked off for Toby.')
    expect(await waiting()).toEqual([{ kind: 'chore.done', chore: 'c1', member: 'm2' }])
    // Before the app has sent a new copy.
    expect(await words('ChoresIntent', { who: 'Toby' })).toBe('Toby has 2 chores left: feed the fish and make your bed.')
    expect(await words('ChoreDoneIntent', { chore: 'dishes' })).toBe('Wash dishes is already done.')
  })

  it('for the person who was named', async () => {
    expect(await words('ChoreDoneIntent', { chore: 'bed as done for Emma' })).toBe('Done. Make your bed is checked off for Emma.')
    expect(await words('ChoreDoneIntent', { chore: 'bed done for Emma' })).toBe('Emma has already done that.')
    expect(await words('ChoreDoneIntent', { chore: 'trash for zoe' })).toBe('Done. Take out trash is checked off for Zoë.')
    expect(await words('ChoreDoneIntent', { chore: 'dishes for Emma' })).toBe('Wash dishes is not a chore of Emma. It is for Toby.')
    expect(await waiting()).toEqual([
      { kind: 'chore.done', chore: 'c4', member: 'm3' },
      { kind: 'chore.done', chore: 'c5', member: 'm1' },
    ])
  })

  it('asks who, when it can be several people', async () => {
    expect(await words('ChoreDoneIntent', { chore: 'make bed' })).toBe('Who did it, Toby or Emma?')
    expect(await words('WhoIntent', { who: 'Emma' })).toBe('Done. Make your bed is checked off for Emma.')
    expect(await words('ChoreDoneIntent', { chore: 'trash' })).toBe('Who did it, Zoë, Toby or Emma?')
    expect(await words('WhoIntent', { who: 'Santa' })).toMatch(/^I don't know santa\. .* Who did it/i)
    expect(await words('WhoIntent', { who: 'Toby' })).toBe('Done. Take out trash is checked off for Toby.')
  })

  it('asks which, when several fit', async () => {
    expect(await words('ChoreDoneIntent', { chore: 'feed as done' })).toBe('Which one? 1, feed the cat for Emma. 2, feed the fish for Toby. Say the number.')
    expect(await words('NumberIntent', { number: '3' })).toBe('Please say a number from one to 2.')
    expect(await words('NumberIntent', { number: '2' })).toBe('Done. Feed the fish is checked off for Toby.')
    // Only one of the two is left.
    expect(await words('ChoreDoneIntent', { chore: 'feed' })).toBe('Done. Feed the cat is checked off for Emma.')
  })

  it('"for" can belong to the chore', async () => {
    expect(await words('ChoreDoneIntent', { chore: 'pack lunch for school done' })).toBe('Done. Pack lunch for school is checked off for Zoë.')
  })

  it('what is not there, and what was done before', async () => {
    expect(await words('ChoreDoneIntent', { chore: 'homework' })).toBe('Homework is already done.')
    expect(await words('ChoreDoneIntent', { chore: 'mow the lawn' })).toMatch(/^I can't find mow the lawn in today's chores\. Left are /)
    expect(await waiting()).toEqual([])
  })

  it('a name or a number alone, when nothing was asked', async () => {
    expect(await words('WhoIntent', { who: 'Toby' })).toMatch(/^Toby has 3 chores left/)
    expect(await words('NumberIntent', { number: '2' })).toMatch(/^Sorry/)
  })

  it('says that it was only saved while the app is not open', async () => {
    now += 4 * MINUTE
    expect(await words('ChoreDoneIntent', { chore: 'dishes' })).toBe('I saved that. OpenSlate checks off wash dishes for Toby when it is next open.')
  })

  it('another day, all done, and an old copy', async () => {
    const items = SNAPSHOT.chores[0].items.filter((c) => c.id === 'c6')
    await sync({ snapshot: { ...SNAPSHOT, chores: [{ day: '2026-12-31', items }, { day: '2027-01-01', items: [] }] } })
    expect(await words('ChoresIntent')).toBe("All of today's chores are done.")
    expect([await words('ChoresIntent', { who: 'Emma' }), await words('ChoresIntent', { who: 'Toby' })]).toEqual(['Emma is done for today.', 'Toby has no chores today.'])
    now += 12 * HOUR
    expect(await words('ChoresIntent')).toBe('There are no chores today. OpenSlate was last open 12 hours ago.')
    now += DAY
    expect(await words('ChoresIntent')).toMatch(/^OpenSlate has not been open/)
    expect(await words('ChoreDoneIntent', { chore: 'homework' })).toMatch(/^OpenSlate has not been open/)
  })
})

describe('around it', () => {
  it('a copy that was sealed with another key is as good as none', async () => {
    await ready()
    db.links[0].snapshot = 'other'
    expect(await words('GroceriesIntent')).toMatch(/^OpenSlate has not sent anything yet/)
  })

  it('opened, help, not understood, and the end', async () => {
    await ready()
    expect(await say(null, {}, { type: 'LaunchRequest' })).toMatchObject({ listen: true })
    expect(await say('AMAZON.HelpIntent')).toMatchObject({ listen: true })
    expect(await say('AMAZON.FallbackIntent')).toMatchObject({ listen: true })
    expect(await say('AMAZON.StopIntent')).toEqual({ say: 'Okay.', bye: true })
    expect(await answer({ user: 'family', requestId: 'r', type: 'SessionEndedRequest', intent: null, slots: {}, isNew: false, state: {} }, deps)).toBeNull()
  })

  it('every answer has words, whatever is in the copy', async () => {
    await ready({ version: 1, timeZone: 'Mars/Base', groceries: { list: '', open: [''] }, dinners: [], people: [{ id: 'm1', name: '' }], chores: [{ day: '2026-12-31', items: [{ id: 'c', title: '', left: ['gone'], done: [] }] }] })
    for (const intent of ['GroceriesIntent', 'DinnerIntent', 'ChoresIntent', 'ChoreDoneIntent', 'WhoIntent', 'NumberIntent'])
      expect((await words(intent, { who: 'x', chore: 'x', number: '1' })).length).toBeGreaterThan(5)
  })
})

describe('the JSON of Alexa', () => {
  const session = (more: object) => JSON.stringify({ session: { new: false, attributes: { ask: 'who', chore: 'c1' } }, context: { System: { user: { userId: 'u' }, application: { applicationId: 'a' } } }, request: { type: 'IntentRequest', requestId: 'r', timestamp: 't', intent: { name: 'WhoIntent', slots: { who: { name: 'who', value: 'Toby' }, number: { value: '?' }, empty: {} } } }, ...more })

  it('is read', () => {
    expect(readRequest(session({}))).toEqual({
      skillId: 'a', timestamp: 't',
      request: { user: 'u', requestId: 'r', type: 'IntentRequest', intent: 'WhoIntent', slots: { who: 'Toby' }, isNew: false, state: { ask: 'who', chore: 'c1' } },
    })
    expect(readRequest(session({ session: { new: false, attributes: { ask: 'which', chores: [1] } } }))?.request.state).toEqual({})
    expect([readRequest('{'), readRequest('[]'), readRequest(session({ context: {} })), readRequest(session({ request: {} }))]).toEqual([null, null, null, null])
  })

  it('ends after an answer to a question in one breath, and goes on after a question or when it was opened', () => {
    const ends = (a: AlexaAnswer | null, isNew: boolean) => (writeAnswer(a, isNew) as { response: { shouldEndSession?: boolean } }).response.shouldEndSession
    expect([ends({ say: 'x' }, true), ends({ say: 'x' }, false), ends({ say: 'x', listen: true }, true), ends({ say: 'x', state: { ask: 'who', chore: 'c' } }, true), ends({ say: 'x', bye: true }, false), ends(null, false)]).toEqual([true, false, false, false, true, undefined])
  })

  it('says the code digit by digit, and shows it', () => {
    const text = JSON.stringify(writeAnswer({ say: 'Hi.', code: '123456' }, true))
    expect(text.match(/interpret-as=\\"digits\\">123456</g)).toHaveLength(2)
    expect(text).toContain('"type":"Simple"')
  })
})

it('the names on both sides are split in the same way', () => {
  expect(splitItems('macaroni and cheese and milk')).toEqual(['Macaroni and cheese', 'Milk'])
})
