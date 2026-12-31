/**
 * The Alexa skill: what is said to it, and what it says (docs/specs/smart-home.md, 10.5). A request gets here only after
 * verify.ts found that it is from Alexa and for this skill.
 *
 * It never waits for the app. A question is answered from the copy that the app sent, with what was said since then on
 * top. Something to change waits in a list that the app empties, and the sentence says whether the app is there now.
 *
 * Framework free, with the store, the clock and the cipher passed in. Nothing that was said is logged here.
 */
import {
  addedSentence, ALEXA_LIMITS, countToHear, joinSpoken, listSentence, readAlexaCommandBody, readAlexaSnapshot, spokenName, splitItems,
  type AlexaChore, type AlexaCommandBody, type AlexaSnapshot,
} from '@skylite/shared'
import { findChores, findPeople, readDone, readItems } from './match'
import type { AlexaLink, AlexaStore } from './store'

export const CODE_MINUTES = 10
/** The app asks every 20 seconds while it is on the screen. After this long without a request it is not. */
export const HERE_MS = 3 * 60_000
/** From this age on the answer says how old it is. */
export const OLD_MS = 2 * 3_600_000
export const COMMAND_DAYS = 30
/** A family that has not opened the app for this long is forgotten. */
export const UNUSED_DAYS = 60
const DAY_MS = 86_400_000

export interface SkillDeps {
  store: AlexaStore
  now(): number
  /** A keyed hash. `what` keeps the kinds apart. */
  hash(what: 'user' | 'code' | 'token', value: string): string
  seal(text: string): string
  open(sealed: string): string
  /** Six random digits. */
  newCode(): string
  /** The same UUID for the same request, so that one that arrives twice is one command. */
  commandId(requestId: string): string
}

/** The parts of a request that are used. */
export interface AlexaRequest {
  user: string
  requestId: string
  type: string
  intent: string | null
  slots: Readonly<Record<string, string>>
  /** Opened with this request, as in "ask family slate what's for dinner". Then it ends with the answer. */
  isNew: boolean
  state: AlexaState
}

/** What was asked, so that a name or a number alone is understood. Alexa brings it back with the next request. */
export type AlexaState = { ask?: undefined } | { ask: 'who'; chore: string } | { ask: 'which'; chores: string[]; who?: string }

export interface AlexaAnswer {
  say: string
  /** Asks something: Alexa listens again. */
  state?: AlexaState
  listen?: boolean
  /** The end, also when the skill was opened. */
  bye?: true
  /** Spoken digit by digit, twice, and shown in the Alexa app. */
  code?: string
}

const SAY = {
  hello: "Hello. You can say, add milk to the grocery list. Or ask what's for dinner, or what chores are left. What would you like?",
  help: "You can say, add milk and eggs to the grocery list. What's on the grocery list. What's for dinner tomorrow. What chores are left for Sam. Or, mark dishes as done. What would you like?",
  unclear: "Sorry, I didn't understand that. You can ask for groceries, dinner or chores.",
  bye: 'Okay.',
  empty: 'OpenSlate has not sent anything yet. Please open it on the device that you connected, and try again in a minute.',
  full: 'Too much is waiting for OpenSlate already. Please open it first.',
  noItems: 'What should I add? Say, for example, add milk.',
  tooLong: 'That was too much at once. Nothing was added.',
  noList: 'There is no grocery list yet.',
  noDay: 'I only know dinner for the next week. Please ask for one day of it.',
  oldCopy: 'OpenSlate has not been open for more than a week, so I do not know. Please open it first.',
  whichChore: 'Which chore is done? Say, for example, mark dishes as done.',
  noChores: 'There are no chores today.',
  allDone: "All of today's chores are done.",
} as const

const isoOf = (ms: number): string => new Date(ms).toISOString()

/** The household's calendar day, and the one `add` days later. */
export function dayIn(timeZone: string, now: number, add = 0): string {
  let today: string
  try {
    today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  } catch {
    today = isoOf(now).slice(0, 10)
  }
  return isoOf(Date.parse(`${today}T00:00:00Z`) + add * DAY_MS).slice(0, 10)
}

/** The day of AMAZON.DATE. "tonight" comes with a part of the day behind it. A week or a month is not a day. */
const dayOf = (value: string): string | null => /^(\d{4}-\d\d-\d\d)(?:T[A-Z]{2})?$/.exec(value)?.[1] ?? null

const weekday = (day: string): string => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(Date.parse(`${day}T00:00:00Z`))

function ago(ms: number): string {
  const hours = Math.round(ms / 3_600_000)
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`
}

interface Household {
  link: AlexaLink
  here: boolean
  /** null before the first copy, or when it cannot be read any more. */
  snapshot: AlexaSnapshot | null
  waiting: AlexaCommandBody[]
  /** " OpenSlate was last open 5 hours ago.", or nothing. */
  age: string
}

function parsed<T>(text: string, read: (value: unknown) => T | null): T | null {
  try {
    return read(JSON.parse(text))
  } catch {
    return null
  }
}

async function load(link: AlexaLink, deps: SkillDeps): Promise<Household> {
  const now = deps.now()
  const waiting = await deps.store.commands(link.id, isoOf(now - COMMAND_DAYS * DAY_MS), ALEXA_LIMITS.commands)
  const opened = (sealed: string): string => {
    try {
      return deps.open(sealed)
    } catch {
      // Sealed with another key. It is as good as gone.
      return ''
    }
  }
  const quiet = link.seenAt ? now - Date.parse(link.seenAt) : Infinity
  return {
    link,
    here: quiet < HERE_MS,
    snapshot: link.snapshot ? parsed(opened(link.snapshot), readAlexaSnapshot) : null,
    waiting: waiting.map((c) => parsed(opened(c.body), readAlexaCommandBody)).filter((c) => c !== null),
    age: quiet >= OLD_MS && quiet < Infinity ? ` OpenSlate was last open ${ago(quiet)}.` : '',
  }
}

/** The chores of today with what was said since the copy was made. null when the copy does not reach until today. */
function choresToday({ snapshot, waiting }: { snapshot: AlexaSnapshot; waiting: readonly AlexaCommandBody[] }, today: string): AlexaChore[] | null {
  const items = snapshot.chores.find((d) => d.day === today)?.items
  if (!items) return null
  return items.map((chore) => {
    const by = waiting.filter((c) => c.kind === 'chore.done' && c.chore === chore.id).map((c) => (c as { member: string }).member)
    if (by.length === 0) return chore
    if (chore.anyone) return { ...chore, anyone: 'done' }
    return { ...chore, left: chore.left.filter((id) => !by.includes(id)), done: [...chore.done, ...by.filter((id) => chore.left.includes(id))] }
  })
}

const isLeft = (chore: AlexaChore): boolean => chore.anyone === 'left' || chore.left.length > 0

const MOST_NAMED = 6
const named = (titles: readonly string[]): string => {
  const more = titles.length - MOST_NAMED
  const names = titles.slice(0, more > 0 ? MOST_NAMED : undefined).map(spokenName)
  return joinSpoken(more > 0 ? [...names, `${more} more`] : names)
}
const count = (n: number): string => (n === 1 ? 'one chore' : `${n} chores`)
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

function groceries({ snapshot, waiting, age }: Household): AlexaAnswer {
  if (!snapshot) return { say: SAY.empty }
  const open = [...(snapshot.groceries?.open ?? [])]
  for (const command of waiting) {
    if (command.kind !== 'grocery.add') continue
    // It may be in the copy already, when the app has done it and not said so yet.
    for (const item of splitItems(command.items)) if (!open.some((o) => o.toLowerCase() === item.toLowerCase())) open.push(item)
  }
  if (!snapshot.groceries && open.length === 0) return { say: SAY.noList + age }
  return { say: listSentence(open, snapshot.groceries?.list ?? '') + age }
}

async function wait(home: Household, command: AlexaCommandBody, request: AlexaRequest, deps: SkillDeps): Promise<boolean> {
  if (home.waiting.length >= ALEXA_LIMITS.commands) return false
  await deps.store.addCommand(home.link.id, { id: deps.commandId(request.requestId), at: isoOf(deps.now()), body: deps.seal(JSON.stringify(command)) })
  return true
}

async function addGroceries(home: Household, request: AlexaRequest, deps: SkillDeps): Promise<AlexaAnswer> {
  const said = readItems(request.slots.items ?? '')
  if (said.length > ALEXA_LIMITS.items) return { say: SAY.tooLong }
  const items = splitItems(said)
  if (items.length === 0) return { say: SAY.noItems, listen: true }
  // The limits of the app: it would refuse more (apps/mobile/lib/commands/groceries.ts).
  if (items.length > 50 || items.some((i) => i.length > 200)) return { say: SAY.tooLong }
  if (!(await wait(home, { kind: 'grocery.add', items: said }, request, deps))) return { say: SAY.full }
  if (home.here) return { say: addedSentence(items, home.snapshot?.groceries?.list ?? '') }
  const names = joinSpoken(items.map(spokenName))
  const number = countToHear(items, names)
  return { say: `I saved ${number ? `${number}: ` : ''}${names}. OpenSlate adds ${items.length === 1 ? 'it' : 'them'} to the list when it is next open.` }
}

function dinner({ snapshot, age }: Household, slots: AlexaRequest['slots'], now: number): AlexaAnswer {
  if (!snapshot) return { say: SAY.empty }
  const today = dayIn(snapshot.timeZone, now)
  const day = slots.day ? dayOf(slots.day) : today
  if (!day) return { say: SAY.noDay }
  const found = snapshot.dinners.find((d) => d.day === day)
  if (!found) return { say: day === today ? SAY.oldCopy : SAY.noDay }
  if (day === today) return { say: capital(found.say) + age }
  return { say: `${day === dayIn(snapshot.timeZone, now, 1) ? 'Tomorrow' : weekday(day)}: ${found.say}${age}` }
}

const nameOf = (snapshot: AlexaSnapshot, id: string): string => snapshot.people.find((p) => p.id === id)?.name.trim() || 'someone'

function notKnown(snapshot: AlexaSnapshot, said: string): string {
  const all = snapshot.people.map((p) => p.name.trim()).filter(Boolean)
  return `I don't know ${spokenName(said) || 'that name'}.${all.length > 0 ? ` I know ${joinSpoken(all)}.` : ''}`
}

function chores(home: Household, slots: AlexaRequest['slots'], now: number): AlexaAnswer {
  const { snapshot, age } = home
  if (!snapshot) return { say: SAY.empty }
  const today = choresToday({ snapshot, waiting: home.waiting }, dayIn(snapshot.timeZone, now))
  if (!today) return { say: SAY.oldCopy }

  if (slots.who) {
    const people = findPeople(snapshot.people, slots.who)
    if (people.length !== 1) return { say: people.length === 0 ? notKnown(snapshot, slots.who) : `There is more than one ${spokenName(slots.who)}. Please say the whole name.` }
    const [{ id }] = people
    const name = nameOf(snapshot, id)
    const left = today.filter((c) => c.left.includes(id))
    if (left.length > 0) return { say: `${name} has ${count(left.length)} left: ${named(left.map((c) => c.title))}.${age}` }
    return { say: (today.some((c) => c.done.includes(id)) ? `${name} is done for today.` : `${name} has no chores today.`) + age }
  }

  if (today.length === 0) return { say: SAY.noChores + age }
  const left = today.filter(isLeft)
  if (left.length === 0) return { say: SAY.allDone + age }
  const parts = snapshot.people.map((p) => ({ name: nameOf(snapshot, p.id), titles: left.filter((c) => c.left.includes(p.id)).map((c) => c.title) }))
  parts.push({ name: 'For anyone', titles: left.filter((c) => c.anyone).map((c) => c.title) })
  const said = parts.filter((p) => p.titles.length > 0).map((p) => `${p.name}: ${named(p.titles)}.`)
  return { say: `${capital(count(left.length))} ${left.length === 1 ? 'is' : 'are'} left. ${said.join(' ')}${age}` }
}

interface Done {
  /** The chores that can be meant. */
  found: AlexaChore[]
  who: string | null
}

/** Goes on until one chore and one person are left, or asks for what is missing. */
async function finish({ found, who }: Done, home: Household & { snapshot: AlexaSnapshot }, request: AlexaRequest, deps: SkillDeps): Promise<AlexaAnswer> {
  const { snapshot } = home
  if (found.length > 1) {
    // The same title for two people, and only one of them is meant or left.
    const people = who ? findPeople(snapshot.people, who) : []
    const theirs = people.length === 1 ? found.filter((c) => c.left.includes(people[0].id)) : []
    const left = found.filter(isLeft)
    if (theirs.length === 1) found = theirs
    else if (left.length === 1) found = left
  }
  if (found.length > 1) {
    const some = found.slice(0, 5)
    const list = some.map((c, i) => `${i + 1}, ${spokenName(c.title)}${c.left.length > 0 ? ` for ${joinSpoken(c.left.map((id) => nameOf(snapshot, id)))}` : ''}`).join('. ')
    return { say: `Which one? ${list}. Say the number.`, state: { ask: 'which', chores: some.map((c) => c.id), ...(who && { who }) } }
  }
  const [chore] = found
  const title = spokenName(chore.title)
  if (!isLeft(chore)) return { say: `${capital(title)} is already done.` }

  const choices = chore.anyone ? snapshot.people.map((p) => p.id) : chore.left
  let member: string | null = !chore.anyone && choices.length === 1 ? choices[0] : null
  if (who) {
    const people = findPeople(snapshot.people, who)
    const one = people.length === 1 ? people[0].id : null
    if (!one) return askWho(people.length === 0 ? `${notKnown(snapshot, who)} ` : '')
    if (chore.done.includes(one)) return { say: `${nameOf(snapshot, one)} has already done that.` }
    if (!choices.includes(one)) return { say: `${capital(title)} is not a chore of ${nameOf(snapshot, one)}. It is for ${joinSpoken(choices.map((id) => nameOf(snapshot, id)))}.` }
    member = one
  }
  if (!member) return askWho('')
  if (!(await wait(home, { kind: 'chore.done', chore: chore.id, member }, request, deps))) return { say: SAY.full }
  const name = nameOf(snapshot, member)
  return { say: home.here ? `Done. ${capital(title)} is checked off for ${name}.` : `I saved that. OpenSlate checks off ${title} for ${name} when it is next open.` }

  function askWho(before: string): AlexaAnswer {
    const names = choices.map((id) => nameOf(snapshot, id))
    const either = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0]
    return { say: `${before}Who did it${either ? `, ${either}` : ''}?`, state: { ask: 'who', chore: chore.id } }
  }
}

/** "mark dishes as done", and the name or the number that answers what was asked then. */
async function choreDone(home: Household, request: AlexaRequest, deps: SkillDeps): Promise<AlexaAnswer> {
  const { snapshot } = home
  if (!snapshot) return { say: SAY.empty }
  const today = choresToday({ snapshot, waiting: home.waiting }, dayIn(snapshot.timeZone, deps.now()))
  if (!today) return { say: SAY.oldCopy }
  const go = (done: Done) => finish(done, { ...home, snapshot }, request, deps)
  const { state, intent, slots } = request

  if (intent === 'NumberIntent' || intent === 'WhoIntent') {
    if (state.ask === 'which' && intent === 'NumberIntent') {
      const id = state.chores[Number(slots.number) - 1]
      const chore = today.find((c) => c.id === id)
      return chore ? go({ found: [chore], who: state.who ?? null }) : { say: `Please say a number from one to ${state.chores.length}.`, state }
    }
    if (state.ask === 'which' && slots.who) return go({ found: today.filter((c) => state.chores.includes(c.id)), who: slots.who })
    const chore = state.ask === 'who' ? today.find((c) => c.id === state.chore) : undefined
    if (chore && slots.who) return go({ found: [chore], who: slots.who })
    // "Toby", when nothing was asked: what is left for Toby.
    return slots.who ? chores(home, slots, deps.now()) : { say: SAY.unclear, listen: true }
  }

  const said = slots.chore ?? ''
  const { chore, who } = readDone(said)
  if (!chore) return { say: SAY.whichChore, listen: true }
  if (today.length === 0) return { say: SAY.noChores }
  const isPerson = who !== null && findPeople(snapshot.people, who).length > 0
  // "lunch for school" has no person in it.
  const whole = isPerson || !who ? [] : findChores(today, `${chore} ${who}`)
  const found = whole.length > 0 ? whole : findChores(today, chore)
  if (found.length === 0) {
    const left = today.filter(isLeft).map((c) => c.title)
    return { say: `I can't find ${spokenName(chore)} in today's chores. ${left.length > 0 ? `Left are ${named(left)}.` : SAY.allDone}` }
  }
  return go({ found, who: whole.length > 0 ? null : who })
}

async function giveCode(userHash: string, deps: SkillDeps, connected: boolean): Promise<AlexaAnswer> {
  const code = deps.newCode()
  await deps.store.offerCode(userHash, deps.hash('code', code), isoOf(deps.now() + CODE_MINUTES * 60_000))
  return {
    say: connected ? 'To connect another device instead, open OpenSlate on it.' : 'To connect OpenSlate, open it on the device that is always on, such as the one on the wall.',
    code,
  }
}

export async function answer(request: AlexaRequest, deps: SkillDeps): Promise<AlexaAnswer | null> {
  if (request.type === 'SessionEndedRequest') return null
  const { intent } = request
  if (intent === 'AMAZON.StopIntent' || intent === 'AMAZON.CancelIntent' || intent === 'AMAZON.NavigateHomeIntent') return { say: SAY.bye, bye: true }

  const userHash = deps.hash('user', request.user)
  let link = await deps.store.linkOfUser(userHash)
  if (link?.seenAt && deps.now() - Date.parse(link.seenAt) > UNUSED_DAYS * DAY_MS) {
    await deps.store.removeLink(link.id)
    link = null
  }
  if (!link?.connected || intent === 'ConnectIntent') {
    await deps.store.removeUnused(isoOf(deps.now() - UNUSED_DAYS * DAY_MS))
    return giveCode(userHash, deps, link?.connected === true)
  }
  if (request.type === 'LaunchRequest') return { say: SAY.hello, listen: true }
  if (request.type !== 'IntentRequest') return { say: SAY.unclear }
  switch (intent) {
    case 'AddGroceriesIntent':
      return addGroceries(await load(link, deps), request, deps)
    case 'GroceriesIntent':
      return groceries(await load(link, deps))
    case 'DinnerIntent':
      return dinner(await load(link, deps), request.slots, deps.now())
    case 'ChoresIntent':
      return chores(await load(link, deps), request.slots, deps.now())
    case 'ChoreDoneIntent':
    case 'WhoIntent':
    case 'NumberIntent':
      return choreDone(await load(link, deps), request, deps)
    case 'AMAZON.HelpIntent':
      return { say: SAY.help, listen: true }
    default:
      return { say: SAY.unclear, listen: true }
  }
}
