/**
 * Celebrations for finished chores (issue #525): a small one for each chore, a larger one when somebody's last chore of
 * the day is done. The rules only; components/tasks/CelebrationScope.tsx decides when and draws.
 *
 * "The last chore of the day" is the count of the chore wall and of the Today screen's chore tile
 * (lib/today/chores.ts choreColumns): every chore of the person that counts today in the household zone, shared ones
 * included, skipped ones counted as handled. A chore for anyone is in nobody's count.
 *
 * Pure: no react-native import.
 */
import { householdDateKey } from './dates'
import { choreColumns } from './today/chores'
import type { ProgressMember, ProgressTask } from './task-progress'
import { householdDayWindow, usableZone } from './taskDay'

export type CelebrationLevel = 'off' | 'small' | 'all'

/** The celebration is for the children, who do not look for a setting: everything is on until a family says otherwise. */
export const DEFAULT_CELEBRATION_LEVEL: CelebrationLevel = 'all'

export const CELEBRATION_CHOICES: readonly { value: CelebrationLevel; label: string; detail: string }[] = [
  { value: 'off', label: 'Off', detail: 'No celebration' },
  { value: 'small', label: 'Small', detail: 'For each finished chore' },
  { value: 'all', label: 'All', detail: 'A big one too, after the last chore of the day' },
]

/** The level as stored; anything else is the default. */
export const parseCelebrationLevel = (stored: unknown): CelebrationLevel =>
  stored === 'off' || stored === 'small' || stored === 'all' ? stored : DEFAULT_CELEBRATION_LEVEL

/** The household day of each member's last large celebration: { memberId: 'YYYY-MM-DD' }. */
export type ShownDays = Readonly<Record<string, string>>

export function parseShownDays(stored: string | null): ShownDays {
  if (!stored) return {}
  try {
    const value: unknown = JSON.parse(stored)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter(([, day]) => typeof day === 'string')) as ShownDays
  } catch {
    return {}
  }
}

/** The completion that a tick on this device just wrote. */
export interface TickedChore {
  id: string
  task_id: string | null
  member_id: string
  completed_at: string
}

/** The household day that a completion belongs to. */
export function completionDay(completion: Pick<TickedChore, 'completed_at'>, tz: string): string {
  const at = new Date(completion.completed_at)
  return householdDateKey(at, usableZone(at, tz))
}

/**
 * Whether the tick was the one after which the person has no chore left for that day. `tasks` are read after the
 * completion was written. The ticked chore has to be one of the person's counted chores: ticking a chore of anyone, or
 * of a day it is not due on, ends nobody's day.
 */
export function finishedAllChores<T extends ProgressTask>(
  tasks: readonly T[],
  members: readonly ProgressMember[],
  tz: string,
  completion: TickedChore,
): boolean {
  const column = choreColumns(tasks, members, tz, completionDay(completion, tz), new Date(completion.completed_at)).find(
    (c) => c.memberId === completion.member_id,
  )
  if (!column || column.done !== column.total) return false
  return column.items.some((i) => i.task.id === completion.task_id && i.done && !i.skipped && i.board?.day.dueToday === true)
}

export type CelebrationKind = 'small' | 'large'

/** What a finished chore gets. `shownToday`: this person had today's large one already. */
export function celebrationKind(level: CelebrationLevel, finishedAll: boolean, shownToday: boolean): CelebrationKind | null {
  if (level === 'off') return null
  return level === 'all' && finishedAll && !shownToday ? 'large' : 'small'
}

export interface Celebration {
  /** The completion's id: each one is drawn and spoken once. */
  id: string
  kind: CelebrationKind
  memberId: string
  /** The household day it is for. */
  day: string
  /** The tick it is for: one that waits is decided again when its turn comes. */
  tick: TickedChore
}

/** What the decision reads. */
export interface CelebrationFacts<T extends ProgressTask> {
  level: () => Promise<CelebrationLevel>
  /** Whether the completion is still there: it may have been undone meanwhile. */
  exists: (completionId: string) => Promise<boolean>
  shownDays: () => Promise<ShownDays>
  /** The household's chores with their completions from `sinceIso` on. */
  tasks: (sinceIso: string) => Promise<readonly T[]>
  members: readonly ProgressMember[]
  timezone: string
}

/** What a tick gets now, or nothing. The chores are read only when a large one can still come. */
export async function decideCelebration<T extends ProgressTask>(tick: TickedChore, facts: CelebrationFacts<T>): Promise<Celebration | null> {
  const level = await facts.level()
  if (level === 'off' || !(await facts.exists(tick.id))) return null
  const day = completionDay(tick, facts.timezone)
  const shown = level === 'all' && (await facts.shownDays())[tick.member_id] === day
  let finished = false
  if (level === 'all' && !shown) {
    // Read after the write, with today's completions: all that a count of today needs.
    const tasks = await facts.tasks(householdDayWindow(facts.timezone, new Date(tick.completed_at)).startIso)
    finished = finishedAllChores(tasks, facts.members, facts.timezone, tick)
  }
  const kind = celebrationKind(level, finished, shown)
  return kind ? { id: tick.id, kind, memberId: tick.member_id, day, tick } : null
}

export interface CelebrationStage {
  current: Celebration | null
  /** Large ones of other people, after the current one. */
  waiting: readonly Celebration[]
}

export const EMPTY_STAGE: CelebrationStage = { current: null, waiting: [] }

/**
 * One celebration at a time, and a tick never waits for one:
 * - a small one replaces a small one, and is dropped while a large one shows;
 * - a large one replaces a small one;
 * - a large one during another person's large one comes after it;
 * - a person's second is dropped while their first shows; while it waits, the second takes its place (the first tick
 *   may be undone by then).
 */
export function addCelebration(stage: CelebrationStage, next: Celebration): CelebrationStage {
  const { current, waiting } = stage
  if (current?.kind !== 'large') return { current: next, waiting }
  if (next.kind === 'small') return stage
  const same = (c: Celebration) => c.memberId === next.memberId && c.day === next.day
  if (same(current)) return stage
  return { current, waiting: waiting.some(same) ? waiting.map((c) => (same(c) ? next : c)) : [...waiting, next] }
}

/** `endedId` is over: the next one that waits comes, leaving out those in `dropped`. Stale calls change nothing. */
export function nextCelebration(stage: CelebrationStage, endedId: string, dropped: ReadonlySet<string> = new Set()): CelebrationStage {
  if (stage.current?.id !== endedId) return stage
  const waiting = stage.waiting.filter((c) => !dropped.has(c.id))
  return waiting.length === 0 ? EMPTY_STAGE : { current: waiting[0]!, waiting: waiting.slice(1) }
}

/** How long each one is on screen, moving or still. */
export const CELEBRATION_DURATION_MS: Readonly<Record<CelebrationKind, number>> = { small: 1100, large: 2400 }

/** What VoiceOver says, once. */
export function choreCelebrationAnnouncement(kind: CelebrationKind, name: string): string {
  const who = name.trim() || 'Someone'
  return kind === 'large' ? `${who} finished all chores for today` : `Well done, ${who}`
}

/** The arc of the stars, in degrees on the screen (270 is straight up): over the picture, clear of the words below it. */
const STARS_FROM = 160
const STARS_TO = 380

/** Where the stars end up around the picture: deterministic, so renders are stable. */
export function starOffsets(count: number, radius: number): { x: number; y: number }[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = ((STARS_FROM + (i * (STARS_TO - STARS_FROM)) / Math.max(1, count - 1)) * Math.PI) / 180
    // + 0: no -0 straight up.
    return { x: Math.round(Math.cos(angle) * radius) + 0, y: Math.round(Math.sin(angle) * radius) + 0 }
  })
}
