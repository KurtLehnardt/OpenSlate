/**
 * The native side of the commands for tests (modules/openslate-commands/ios/{CommandBridge,CommandQueue}.swift): the same
 * rules for files, runs and claims, in memory. The Swift files have tests of their own, which run on a Mac
 * (modules/openslate-commands/bridge.test.ts).
 */
import type { QueueNative, QueueQuestion } from '../bridge'
import type { HeldFile } from '../held'

interface Stored {
  id: string
  place: 'waiting' | HeldFile['place']
  text?: string
}

export interface FakeQueue extends QueueNative {
  files: Stored[]
  /** What Siri heard, or null when nobody waited any more. */
  said: { run: string; sentence: string | null }[]
  /** What Siri had to ask, for each entry of `said`. */
  asked: (QueueQuestion | null)[]
  /** Whether the command was done, for each entry of `said`. */
  done: boolean[]
  /** Work in the background that has begun and not ended. */
  working: Set<number>
  /** An intent hands over a command. It is saved first when it adds something. */
  intent(id: string, text: string, opts?: { saved?: boolean }): string
  /** A person answered a question, or said yes: the same command again, with a new text in the same file (SpokenEvent.swift). */
  again(id: string, text: string, opts: { yes: boolean }): string
  /** The time limit of Swift is over. */
  giveUp(run: string): void
  put(id: string, text: string | undefined, place?: Stored['place']): void
  /** What is left when the app ends: the files, and no run. */
  endApp(): void
}

export function fakeQueue(): FakeQueue {
  const runs = new Map<string, { command: string; claimed: boolean; over: boolean; awaited: boolean }>()
  /** The commands whose file their own `delete` took away together with a question (`dropped` in CommandBridge.swift). */
  const dropped = new Set<string>()
  let next = 1
  const find = (id: string) => q.files.find((f) => f.id === id)
  const drop = (id: string) => void (q.files = q.files.filter((f) => f.id !== id))
  const q: FakeQueue = {
    files: [],
    said: [],
    asked: [],
    done: [],
    working: new Set(),
    put: (id, text, place = 'waiting') => void q.files.push({ id, place, text }),
    intent(id, text, { saved = true } = {}) {
      if (saved) q.put(id, text)
      const run = `run-${next++}`
      runs.set(run, { command: id, claimed: false, over: false, awaited: true })
      return run
    },
    again(id, text, { yes }) {
      if (!yes && dropped.delete(id)) q.put(id, text)
      const file = find(id)
      if (file) Object.assign(file, { text, place: yes ? 'waiting' : 'ask' })
      const run = `run-${next++}`
      // A file that is gone was taken away by somebody: then nothing may be written.
      runs.set(run, { command: id, claimed: false, over: !file, awaited: true })
      return run
    },
    giveUp(run) {
      const r = runs.get(run)!
      r.awaited = false
      r.over = !r.claimed
    },
    endApp: () => runs.clear(),

    claim(run) {
      const r = runs.get(run)
      if (!r || r.over || r.claimed || [...runs.values()].some((o) => o.command === r.command && o.claimed)) return false
      return (r.claimed = true)
    },
    finish(run, advice, sentence, lost, question, done) {
      const r = runs.get(run)
      runs.delete(run)
      if (!r) return false
      const file = find(r.command)
      if (advice === 'delete' && question && file) dropped.add(r.command)
      if (advice === 'delete') drop(r.command)
      else if (file && advice !== 'keep') file.place = advice
      q.said.push({ run, sentence: !r.awaited ? null : advice === 'keep' && !file ? lost : sentence })
      q.asked.push(question)
      q.done.push(done)
      return r.awaited
    },
    waiting: () => q.files.filter((f) => f.place === 'waiting').map((f) => f.id),
    take(id) {
      const file = find(id)
      if (!file || file.place === 'aside' || [...runs.values()].some((r) => r.command === id && !r.over)) return null
      if (file.text === undefined) {
        file.place = 'aside'
        return null
      }
      const run = `run-${next++}`
      runs.set(run, { command: id, claimed: false, over: false, awaited: false })
      return { run, text: file.text }
    },
    held: () => (['ask', 'aside'] as const).flatMap((place) => q.files.filter((f) => f.place === place).map((f) => ({ id: f.id, place, text: f.text }))),
    discard: (id) => drop(id),
    undone: () => (['waiting', 'ask'] as const).flatMap((place) => q.files.filter((f) => f.place === place).map((f) => f.id)),
    clear(ids) {
      ids.forEach(drop)
      return true
    },
    beginWork() {
      q.working.add(next)
      return next++
    },
    endWork: (id) => void q.working.delete(id),
  }
  return q
}
