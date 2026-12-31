/**
 * What the app and the server for Alexa say to each other (docs/specs/smart-home.md, 10.5). The app sends a short copy of
 * what may be asked for, and gets what was said to Alexa. Both sides read what they are sent with the functions of this
 * file and trust nothing else.
 *
 * The copy has names, titles and check marks, and no note, address, calendar, picture or star count.
 */

/** The address of the app's side on the server (apps/web/src/app/api/alexa/device). */
export const ALEXA_DEVICE_PATH = '/api/alexa/device'

/** The copy has the chores and the dinner of today and of the days after it, for a device that is off for a while. */
export const ALEXA_DAYS = 8

export const ALEXA_LIMITS = { groceries: 300, people: 40, chores: 200, text: 200, sentence: 600, commands: 100, items: 2000 } as const

export interface AlexaChore {
  id: string
  title: string
  /** The people who still have to do it that day, and those who have done or skipped it. */
  left: string[]
  done: string[]
  /** Set for a chore of nobody in particular. Then `left` and `done` are empty. */
  anyone?: 'left' | 'done'
}

export interface AlexaSnapshot {
  version: 1
  /** The time zone of the household. It decides what "today" is. */
  timeZone: string
  /** What is not checked off, in the order of the screen. null without a grocery list. */
  groceries: { list: string; open: string[] } | null
  /** The sentence about dinner for each day, made by the app. */
  dinners: { day: string; say: string }[]
  people: { id: string; name: string }[]
  chores: { day: string; items: AlexaChore[] }[]
}

/** What was said, in the form of the app's command layer (apps/mobile/lib/commands/types.ts). */
export type AlexaCommandBody = { kind: 'grocery.add'; items: string } | { kind: 'chore.done'; chore: string; member: string }

export interface AlexaCommand {
  /** A UUID. The app never applies the same one twice. */
  id: string
  /** When it was said, ISO 8601 in UTC. */
  at: string
  command: AlexaCommandBody
}

/** What the app sends. `link` has no token yet, the others carry it as a bearer token. */
export type AlexaDeviceRequest =
  | { op: 'link'; code: string }
  /** `done`: the commands that need not be sent again. `snapshot`: only when it is another one than before. */
  | { op: 'sync'; done: string[]; snapshot?: AlexaSnapshot }
  | { op: 'unlink' }

export type AlexaLinkAnswer = { token: string }
/** `needsSnapshot`: the server has no copy, so the next request has to bring one. */
export type AlexaSyncAnswer = { commands: AlexaCommand[]; needsSnapshot: boolean }

const DAY = /^\d{4}-\d\d-\d\d$/
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/
/** Ids are made by the app and are only given back to it. */
const ID = /^[A-Za-z0-9_-]{1,64}$/

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max
const id = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
const day = (v: unknown): v is string => typeof v === 'string' && DAY.test(v)

/** Every entry read by `read`, or null when there are too many or one cannot be read. */
function all<T>(v: unknown, max: number, read: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length > max) return null
  const out: T[] = []
  for (const entry of v) {
    const one = read(entry)
    if (one === null) return null
    out.push(one)
  }
  return out
}

const string = (max: number) => (v: unknown): string | null => (text(v, max) ? v : null)
const ids = (v: unknown, max: number) => all(v, max, (one) => (id(one) ? one : null))

function readChore(v: unknown): AlexaChore | null {
  if (!isObject(v) || !id(v.id) || !text(v.title, ALEXA_LIMITS.text)) return null
  const left = ids(v.left, ALEXA_LIMITS.people)
  const done = ids(v.done, ALEXA_LIMITS.people)
  if (!left || !done) return null
  if (v.anyone !== undefined && v.anyone !== 'left' && v.anyone !== 'done') return null
  return { id: v.id, title: v.title, left, done, ...(v.anyone && { anyone: v.anyone }) }
}

/** Only the known fields, or null when anything is not as it has to be. */
export function readAlexaSnapshot(v: unknown): AlexaSnapshot | null {
  if (!isObject(v) || v.version !== 1 || typeof v.timeZone !== 'string' || !/^[A-Za-z0-9_+/-]{1,64}$/.test(v.timeZone)) return null
  let groceries: AlexaSnapshot['groceries'] = null
  if (v.groceries !== null) {
    if (!isObject(v.groceries) || !text(v.groceries.list, ALEXA_LIMITS.text)) return null
    const open = all(v.groceries.open, ALEXA_LIMITS.groceries, string(ALEXA_LIMITS.text))
    if (!open) return null
    groceries = { list: v.groceries.list, open }
  }
  const dinners = all(v.dinners, ALEXA_DAYS, (d) => (isObject(d) && day(d.day) && text(d.say, ALEXA_LIMITS.sentence) ? { day: d.day, say: d.say } : null))
  const people = all(v.people, ALEXA_LIMITS.people, (p) => (isObject(p) && id(p.id) && text(p.name, ALEXA_LIMITS.text) ? { id: p.id, name: p.name } : null))
  const chores = all(v.chores, ALEXA_DAYS, (d) => {
    const items = isObject(d) && day(d.day) ? all(d.items, ALEXA_LIMITS.chores, readChore) : null
    return items ? { day: (d as { day: string }).day, items } : null
  })
  return dinners && people && chores ? { version: 1, timeZone: v.timeZone, groceries, dinners, people, chores } : null
}

export function readAlexaCommandBody(v: unknown): AlexaCommandBody | null {
  if (!isObject(v)) return null
  if (v.kind === 'grocery.add') return text(v.items, ALEXA_LIMITS.items) ? { kind: v.kind, items: v.items } : null
  if (v.kind === 'chore.done') return id(v.chore) && id(v.member) ? { kind: v.kind, chore: v.chore, member: v.member } : null
  return null
}

const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

/** The answer to `sync`, as the app reads it. A command that this version does not know is left out, and not reported as done. */
export function readAlexaSyncAnswer(v: unknown): AlexaSyncAnswer | null {
  if (!isObject(v) || !Array.isArray(v.commands) || typeof v.needsSnapshot !== 'boolean') return null
  const commands: AlexaCommand[] = []
  for (const one of v.commands.slice(0, ALEXA_LIMITS.commands)) {
    const command = isObject(one) ? readAlexaCommandBody(one.command) : null
    if (command && isObject(one) && isUuid(one.id) && typeof one.at === 'string' && INSTANT.test(one.at)) commands.push({ id: one.id, at: one.at, command })
  }
  return { commands, needsSnapshot: v.needsSnapshot }
}

export const readAlexaLinkAnswer = (v: unknown): AlexaLinkAnswer | null =>
  isObject(v) && typeof v.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v.token) ? { token: v.token } : null

/** The code that Alexa says and a parent types. */
export const ALEXA_CODE = /^\d{6}$/

/** What the server reads. null for everything that is not one of the three. */
export function readAlexaDeviceRequest(v: unknown): AlexaDeviceRequest | null {
  if (!isObject(v)) return null
  if (v.op === 'unlink') return { op: v.op }
  if (v.op === 'link') return typeof v.code === 'string' && ALEXA_CODE.test(v.code) ? { op: v.op, code: v.code } : null
  if (v.op !== 'sync') return null
  const done = all(v.done, ALEXA_LIMITS.commands, (one) => (isUuid(one) ? one.toLowerCase() : null))
  if (!done) return null
  if (v.snapshot === undefined) return { op: v.op, done }
  const snapshot = readAlexaSnapshot(v.snapshot)
  return snapshot ? { op: v.op, done, snapshot } : null
}
