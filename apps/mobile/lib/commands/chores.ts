/**
 * "Mark dishes as done": one chore, for one person, on the household's day when it was said. Alexa has found both by name in
 * the copy that this app made (lib/alexa/snapshot.ts), and that can be some minutes or days ago. So everything is checked
 * here again, by the rules of the chore wall on a shared display (issue #366): the person earns the stars, nobody is noted
 * as the one who marked it, and it can be undone in the app.
 */
import { memberDueToday } from '../mark-done-for'
import { activeAssignees } from '../task-progress'
import { householdDayWindow, usableZone } from '../taskDay'
import { toWallClock } from '../wallclock'
import type { Handler } from './handler'
import { cutText, spokenName } from './sentences'

interface Wanted {
  chore: string
  member: string
}

interface Found {
  /** null when it is not there any more. */
  title: string | null
  /** null when the person is not in the household any more. */
  name: string | null
  mayDoIt: boolean
  done: boolean
  due: boolean
  completedAt: string
  dayStart: string
}

const isId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)

export const choreDone: Handler<Wanted, Found> = {
  action: 'chore.done',
  adds: true,

  understand: ({ chore, member }) => (isId(chore) && isId(member) ? { ok: true, wanted: { chore, member } } : { ok: false, sentence: "I couldn't read that. Nothing was changed." }),

  async find(repos, household, { chore, member }, { createdAt }) {
    const at = new Date(createdAt)
    const tz = usableZone(at, household.timezone)
    const { startIso, endIso } = householdDayWindow(tz, at)
    const members = (await repos.members.list(household.id)).filter((m) => !m.deleted_at)
    const ids = members.map((m) => m.id)
    const task = await repos.tasks.get(chore)
    const assigned = task ? activeAssignees(task, new Set(ids)) : []
    const done = (await repos.taskCompletions.listForMember(member, { sinceIso: startIso })).some((c) => c.task_id === chore && c.completed_at < endIso)
    return {
      title: task && task.household_id === household.id ? task.title : null,
      name: members.find((m) => m.id === member)?.name ?? null,
      mayDoIt: assigned.length === 0 || assigned.includes(member),
      done,
      due: await memberDueToday(repos, chore, member, ids, { today: toWallClock(at, tz).slice(0, 10), tz }),
      completedAt: at.toISOString(),
      dayStart: startIso,
    }
  },

  decide({ chore, member }, { title, name, mayDoIt, done, due, completedAt, dayStart }) {
    const refuse = (sentence: string) => ({ outcome: { kind: 'failed' as const, sentence } })
    if (title === null) return refuse('That chore is not there any more.')
    if (name === null) return refuse('That person is not there any more.')
    if (!mayDoIt) return refuse('That is a chore of somebody else.')
    const what = spokenName(title) || 'that chore'
    if (done) return { outcome: { kind: 'answer', sentence: `${what} was already done.` } }
    if (!due) return refuse('That chore is not due.')
    return {
      async write({ repos }) {
        const row = await repos.tasks.complete(chore, member, { completedAt, onceSinceIso: dayStart, completedBy: null })
        return { kind: 'done', sentence: row ? `${what} is done for ${cutText(name) || 'someone'}.` : `${what} was already done.` }
      },
    }
  },
}
