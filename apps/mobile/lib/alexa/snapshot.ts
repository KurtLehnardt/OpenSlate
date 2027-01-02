/**
 * The copy that Alexa answers from: the open groceries, and dinner and the chores of today and the days after it. Each part
 * comes from where the Today screen has it, so both say the same. No notes, addresses, events, pictures or stars.
 */
import { ALEXA_DAYS, ALEXA_LIMITS, readAlexaSnapshot, type AlexaChore, type AlexaSnapshot } from '@skylite/shared'
import { dinnerSentence, dinnersOf } from '../commands/dinner'
import { openGroceries } from '../commands/groceries'
import type { Repos } from '../db/repos/types'
import { streakWindowStartIso } from '../streak-window'
import { ANYONE_COLUMN_ID } from '../task-wall'
import { usableZone } from '../taskDay'
import { addDays } from '../task-schedule'
import { choreColumns } from '../today/chores'
import { parseWallClock, toWallClock } from '../wallclock'

const cut = (text: string, max: number): string => Array.from(text).slice(0, max / 2).join('')
const line = (text: string): string => cut(text, ALEXA_LIMITS.text)

export interface HouseholdSnapshot {
  household: string
  /** The household's day that it begins with. */
  day: string
  snapshot: AlexaSnapshot
}

/** The household's day now, to see whether a copy is of yesterday. */
export const dayNow = (timeZone: string, now: number): string => toWallClock(new Date(now), usableZone(new Date(now), timeZone)).slice(0, 10)

type Tasks = Awaited<ReturnType<Repos['tasks']['listWithCompletions']>>
type Members = Awaited<ReturnType<Repos['members']['list']>>

/** The chores that count on this day, each once, with who still has to do it. */
function choresOf(tasks: Tasks, members: Members, tz: string, day: string, now: Date): AlexaChore[] {
  const chores = new Map<string, AlexaChore>()
  for (const column of choreColumns(tasks, members, tz, day, now)) {
    for (const { task, done, board } of column.items) {
      if (!board?.day.dueToday) continue
      const chore = chores.get(task.id) ?? { id: task.id, title: line(task.title), left: [], done: [] }
      if (column.id === ANYONE_COLUMN_ID) chore.anyone = done ? 'done' : 'left'
      else chore[done ? 'done' : 'left'].push(column.id)
      chores.set(task.id, chore)
    }
  }
  return [...chores.values()].slice(0, ALEXA_LIMITS.chores)
}

/** Lets the screen draw and answer a tap. The chores of eight days at once can take longer than a frame on an old iPad. */
const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** null without a household: before the first setup, and after Erase all data. */
export async function buildAlexaSnapshot(repos: Repos, now: number, pause: () => Promise<void> = breathe): Promise<HouseholdSnapshot | null> {
  const household = await repos.households.get()
  if (!household) return null
  const at = new Date(now)
  const timeZone = usableZone(at, household.timezone)
  const day = dayNow(timeZone, now)
  const days = Array.from({ length: ALEXA_DAYS }, (_, i) => addDays(day, i))
  const groceries = await openGroceries(repos, household)
  const dinners = await dinnersOf(repos, household, days)
  const members = await repos.members.list(household.id)
  const tasks = await repos.tasks.listWithCompletions(household.id, { completionsSinceIso: streakWindowStartIso(timeZone, at) })
  const chores: AlexaSnapshot['chores'] = []
  for (const [i, d] of days.entries()) {
    // For a day to come, noon stands for the whole day.
    chores.push({ day: d, items: choresOf(tasks, members, timeZone, d, i === 0 ? at : parseWallClock(`${d}T12:00:00`, timeZone)) })
    await pause()
  }
  const snapshot: AlexaSnapshot = {
    version: 1,
    timeZone,
    groceries: groceries && { list: line(groceries.name), open: groceries.open.slice(0, ALEXA_LIMITS.groceries).map(line) },
    dinners: days.map((d, i) => ({ day: d, say: cut(dinnerSentence(dinners[i]!), ALEXA_LIMITS.sentence) })),
    people: members.slice(0, ALEXA_LIMITS.people).map((m) => ({ id: m.id, name: line(m.name) })),
    chores,
  }
  // What the server would refuse is not sent.
  if (!readAlexaSnapshot(snapshot)) throw new Error('The copy for Alexa is not valid')
  return { household: household.id, day, snapshot }
}
